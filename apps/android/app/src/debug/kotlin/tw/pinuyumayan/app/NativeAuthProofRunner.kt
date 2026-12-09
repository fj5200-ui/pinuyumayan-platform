package tw.pinuyumayan.app

import android.app.Activity
import android.app.Application
import android.app.Instrumentation
import android.content.Context
import android.content.Intent
import android.graphics.Rect
import android.os.Bundle
import android.os.SystemClock
import android.view.KeyEvent
import android.view.MotionEvent
import android.view.InputDevice
import android.view.WindowManager
import android.view.accessibility.AccessibilityNodeInfo
import tw.pinuyumayan.communication.CommunicationApiClient
import tw.pinuyumayan.identity.HttpTransport
import tw.pinuyumayan.identity.TransportResponse
import tw.pinuyumayan.language.*
import tw.pinuyumayan.search.*
import java.io.File
import java.net.URI
import java.net.URL
import java.io.IOException
import java.security.KeyStore
import java.security.cert.CertificateFactory
import java.util.Collections
import javax.net.ssl.HttpsURLConnection
import javax.net.ssl.SSLContext
import javax.net.ssl.TrustManagerFactory
import org.json.JSONObject

/** Debug instrumentation only: a private, certificate-validated TLS bridge to the real isolated API.
 * No trust-all manager, hostname override, production endpoint fallback or embedded credential. */
class PrivateIdentityTlsBridge(context: Context) : HttpTransport {
    @Volatile var offline=false
    val requests = Collections.synchronizedList(mutableListOf<Map<String,Any>>())
    private val ssl = SSLContext.getInstance("TLS").apply {
        val cert=File(context.filesDir,"native-auth-ca.pem").inputStream().use {
            CertificateFactory.getInstance("X.509").generateCertificate(it)
        }
        val keys=KeyStore.getInstance(KeyStore.getDefaultType()).apply {load(null);setCertificateEntry("private-proof",cert)}
        val trust=TrustManagerFactory.getInstance(TrustManagerFactory.getDefaultAlgorithm()).apply{init(keys)}
        init(null,trust.trustManagers,null)
    }
    override fun execute(method:String,url:String,body:String?,headers:Map<String,String>):TransportResponse {
        if(offline)throw IOException("explicit offline proof")
        val source=URI(url)
        require(source.scheme=="https" && source.host=="beta-api.pinuyumayan.tw" && source.port==-1 &&
            source.rawUserInfo==null && source.rawFragment==null && source.rawPath.startsWith("/api/v1/native/"))
        require(headers.keys.none{it.lowercase() in setOf("cookie","origin","x-pinu-bff-key")})
        val target=URL("https://127.0.0.1:28443"+source.rawPath+(source.rawQuery?.let{"?"+it}?:""))
        val conn=target.openConnection() as HttpsURLConnection
        try {
            conn.sslSocketFactory=ssl.socketFactory
            // The platform hostname verifier remains unchanged; the certificate has an IP SAN.
            conn.requestMethod=method;conn.instanceFollowRedirects=false;conn.useCaches=false
            conn.connectTimeout=5_000;conn.readTimeout=10_000
            headers.forEach{(k,v)->conn.setRequestProperty(k,v)}
            if(body!=null){
                val bytes=body.toByteArray();require(bytes.size<=16_384)
                conn.doOutput=true;conn.setFixedLengthStreamingMode(bytes.size)
                conn.outputStream.use{it.write(bytes)}
            }
            val status=conn.responseCode
            val bytes=(if(status in 200..299)conn.inputStream else conn.errorStream)?.use{it.readNBytes(512_001)}?:byteArrayOf()
            require(bytes.size<=512_000)
            requests.add(mapOf("method" to method,"path" to source.rawPath,"status" to status))
            return TransportResponse(status,bytes.toString(Charsets.UTF_8))
        } finally {conn.disconnect()}
    }
}

class NativeAuthProofApplication : PlatformApplication() {
    companion object { @Volatile var active:MainActivity?=null }
    val bridge by lazy { PrivateIdentityTlsBridge(this) }
    val vault by lazy { AndroidNativeSessionVault(this) }
    val identity by lazy { NativeIdentityClient(bridge) }
    val managed by lazy { ManagedNativeSessions(identity,vault) }
    override fun createGraph()=PlatformGraph(
        PublicDictionaryClient(HttpsDictionaryTransport(HostLinks.apiOrigin)),
        PublicSearchClient(HttpsSearchTransport(HostLinks.apiOrigin)),
        CommunicationApiClient(HostLinks.apiOrigin.toString(),bridge),managed,HostPreferences(this))
    override fun onCreate(){
        super.onCreate()
        registerActivityLifecycleCallbacks(object:Application.ActivityLifecycleCallbacks{
            override fun onActivityCreated(a:Activity,state:Bundle?){if(a is MainActivity)active=a}
            override fun onActivityStarted(a:Activity){}
            override fun onActivityResumed(a:Activity){if(a is MainActivity)active=a}
            override fun onActivityPaused(a:Activity){}
            override fun onActivityStopped(a:Activity){}
            override fun onActivitySaveInstanceState(a:Activity,out:Bundle){}
            override fun onActivityDestroyed(a:Activity){if(active===a)active=null}
        })
    }
}

class NativeAuthProofRunner:Instrumentation(){
    private val checks=mutableListOf<String>()
    private var phase="initial"
    private var runPhase="login"
    private val app get()=targetContext.applicationContext as NativeAuthProofApplication
    private val activity get()=checkNotNull(NativeAuthProofApplication.active)
    override fun newApplication(cl:ClassLoader,className:String,context:Context):Application =
        super.newApplication(cl,NativeAuthProofApplication::class.java.name,context)
    override fun onCreate(arguments:Bundle?){super.onCreate(arguments);runPhase=arguments?.getString("phase")?:"login";start()}
    private fun nodes():List<AccessibilityNodeInfo>{
        uiAutomation.clearCache()
        val all=mutableListOf<AccessibilityNodeInfo>();val queue=java.util.ArrayDeque<AccessibilityNodeInfo>()
        uiAutomation.rootInActiveWindow?.let{queue.add(it)}
        while(queue.isNotEmpty()){
            val node=queue.removeFirst();all.add(node)
            for(i in 0 until node.childCount)node.getChild(i)?.let{queue.add(it)}
        }
        return all
    }
    private fun visible(text:String)=nodes().any{it.isVisibleToUser && it.text?.toString()==text}
    private fun waitFor(label:String,condition:()->Boolean){
        phase=label;val deadline=SystemClock.uptimeMillis()+25_000
        while(SystemClock.uptimeMillis()<deadline){if(condition())return;Thread.sleep(100)}
        error("proof timeout")
    }
    private fun control(text:String):AccessibilityNodeInfo?{
        var node=nodes().firstOrNull{it.isVisibleToUser && it.text?.toString()==text}
        while(node!=null && !node.isClickable)node=node.parent
        return node
    }
    private fun click(text:String){
        waitFor("click $text"){control(text)?.isEnabled==true}
        val rect=Rect().also{control(text)!!.getBoundsInScreen(it)}
        val down=SystemClock.uptimeMillis()
        val press=MotionEvent.obtain(down,down,MotionEvent.ACTION_DOWN,rect.exactCenterX(),rect.exactCenterY(),0).apply{source=InputDevice.SOURCE_TOUCHSCREEN}
        check(uiAutomation.injectInputEvent(press,true));press.recycle()
        val up=MotionEvent.obtain(down,SystemClock.uptimeMillis(),MotionEvent.ACTION_UP,rect.exactCenterX(),rect.exactCenterY(),0).apply{source=InputDevice.SOURCE_TOUCHSCREEN}
        check(uiAutomation.injectInputEvent(up,true));up.recycle();waitForIdleSync()
    }
    private fun key(code:Int){
        val t=SystemClock.uptimeMillis()
        check(uiAutomation.injectInputEvent(KeyEvent(t,t,KeyEvent.ACTION_DOWN,code,0),true))
        check(uiAutomation.injectInputEvent(KeyEvent(t,SystemClock.uptimeMillis(),KeyEvent.ACTION_UP,code,0),true))
    }
    private fun secure():Boolean {
        var value=false
        runOnMainSync{value=activity.window.attributes.flags and WindowManager.LayoutParams.FLAG_SECURE!=0}
        return value
    }
    private fun launch(){
        startActivitySync(Intent(Intent.ACTION_VIEW,android.net.Uri.parse("https://beta.pinuyumayan.tw/messages"),targetContext,MainActivity::class.java)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
    }
    private fun resume(){
        key(KeyEvent.KEYCODE_HOME)
        waitFor("app backgrounded"){!activity.hasWindowFocus()}
        runOnMainSync{targetContext.startActivity(Intent(targetContext,MainActivity::class.java)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP))}
    }
    private fun credentials():JSONObject=JSONObject(File(targetContext.filesDir,"native-auth-fixture.json").readText())
    private fun login(){
        val beforeMe=app.bridge.requests.count{it["path"]=="/api/v1/native/identity/me"}
        waitFor("native sign-in form"){visible("登入卑南族文化")}
        val fixture=credentials()
        val fields=nodes().filter{it.isVisibleToUser && it.isEditable}
        check(fields.size==3)
        listOf(fixture.getString("identifier"),fixture.getString("password")).forEachIndexed{i,value->
            check(fields[i].performAction(AccessibilityNodeInfo.ACTION_SET_TEXT,Bundle().apply{
                putCharSequence(AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE,value)
            }))
        }
        click("登入")
        waitFor("real API login and member surface"){app.managed.current.value!=null && visible("驗證帳號")}
        waitFor("real member API inbox"){app.bridge.requests.any{it["path"]=="/api/v1/native/member/communication" && it["status"]==200}}
        check(app.bridge.requests.count{it["path"]=="/api/v1/native/identity/me"}-beforeMe<=3) { "revalidation feedback loop" }
    }
    private fun cipherOnly(session:NativeSession, name:String="session.sealed"){
        val bytes=File(targetContext.noBackupFilesDir,"native-identity/"+name).readBytes()
        val text=bytes.toString(Charsets.UTF_8)
        check(bytes.size>28 && !text.contains(session.bearer) && !text.contains(session.accountId) && !text.contains(session.displayName))
    }
    private fun revoked(session:NativeSession){
        try{app.identity.verify(session,System.currentTimeMillis()/1000);error("revoked token accepted")}
        catch(e:NativeAuthFailure){check(e.code=="AUTH_REQUIRED" && e.status==401)}
    }
    private fun phaseLogin(){
        check(app.managed.current.value==null && app.vault.readActive()==null)
        launch();waitFor("initial form"){visible("登入卑南族文化")}
        check(secure())
        val image=uiAutomation.takeScreenshot()
        check(image==null || image.getPixel(image.width/2,image.height/2) and 0xffffff==0)
        checks.add("real MainActivity sign-in is private and capture protected")
        login()
        val signed=checkNotNull(app.managed.current.value)
        check(signed.accountId==credentials().getString("accountId"))
        check(app.bridge.requests.count{it["path"]=="/api/v1/native/identity/login" && it["status"]==200}==1)
        checks.add("UI password login and independent me validation reach real isolated API")
        cipherOnly(signed);check(app.vault.readActive()?.sessionKey==signed.sessionKey)
        checks.add("Android Keystore ciphertext roundtrip contains no token account or name plaintext")
        val before=app.bridge.requests.count{it["path"]=="/api/v1/native/identity/me"}
        val old=activity;runOnMainSync{old.recreate()}
        waitFor("recreated activity"){NativeAuthProofApplication.active!==old && visible("驗證帳號")}
        check(app.bridge.requests.count{it["path"]=="/api/v1/native/identity/me"}>before)
        checks.add("Activity recreation revalidates existing server session")
        app.bridge.offline=true;resume()
        waitFor("offline private content hidden"){visible("尚無法確認登入") && app.managed.current.value==null}
        check(app.vault.readActive()!=null && secure())
        checks.add("foreground network failure hides private data without treating stored token as login")
        app.bridge.offline=false;click("重新確認")
        waitFor("online restored after me"){app.managed.current.value!=null && visible("驗證帳號")}
        checks.add("explicit retry restores only server-revalidated session")
        val token=checkNotNull(app.managed.current.value);app.identity.logout(token);resume()
        waitFor("server revoked session rejected"){app.managed.current.value==null && visible("登入卑南族文化")}
        check(app.vault.readActive()==null);revoked(token)
        checks.add("server-side logout is observed as 401 on foreground and clears local session")
        login();cipherOnly(checkNotNull(app.managed.current.value))
        File(targetContext.filesDir,"native-auth-first-pid.txt").writeText(android.os.Process.myPid().toString())
        checks.add("new UI login leaves encrypted session for separate process restart proof")
    }
    private fun phaseRestore(){
        val stored=checkNotNull(app.vault.readActive())
        check(app.managed.current.value==null)
        check(File(targetContext.filesDir,"native-auth-first-pid.txt").readText().trim()!=android.os.Process.myPid().toString())
        checks.add("actual fresh process starts with encrypted credential and no adopted identity")
        launch()
        waitFor("fresh process revalidated"){app.managed.current.value?.sessionKey==stored.sessionKey && visible("驗證帳號")}
        check(app.bridge.requests.any{it["path"]=="/api/v1/native/identity/me" && it["status"]==200})
        checks.add("cold start me validation restores same server session without password persistence")
        click("登出")
        waitFor("online logout completed"){app.managed.current.value==null && app.vault.readActive()==null && app.vault.readRevocations().isEmpty()}
        revoked(stored)
        checks.add("UI logout revokes real API token and clears local active and pending files")
        login();val active=checkNotNull(app.managed.current.value)
        app.bridge.offline=true;click("登出")
        waitFor("offline logout queued"){app.managed.current.value==null && app.vault.readActive()==null && app.vault.readRevocations().size==1}
        cipherOnly(active,"revocations.sealed")
        checks.add("offline UI logout removes active login and encrypts pending server revocation")
        File(targetContext.filesDir,"native-auth-second-pid.txt").writeText(android.os.Process.myPid().toString())
    }
    private fun phaseRevoke(){
        val queued=app.vault.readRevocations().single()
        check(app.vault.readActive()==null && app.managed.current.value==null)
        check(File(targetContext.filesDir,"native-auth-second-pid.txt").readText().trim()!=android.os.Process.myPid().toString())
        launch()
        waitFor("queued revoke completed"){app.vault.readRevocations().isEmpty() && visible("登入卑南族文化")}
        check(app.managed.current.value==null && app.bridge.requests.none{it["path"]=="/api/v1/native/identity/login"})
        revoked(queued)
        checks.add("next process retries encrypted revocation without re-authenticating the user")
        checks.add("formerly offline logout token returns real API 401 after reconnect")
        check(File(targetContext.noBackupFilesDir,"native-identity").listFiles()?.none{it.name.endsWith(".sealed")}==true)
        checks.add("logout completion removes both active and pending ciphertext files")
    }
    private fun phaseInterruptedIntent(){
        check(app.vault.readActive()==null)
        launch();login()
        val session=checkNotNull(app.managed.current.value)
        cipherOnly(session)
        val marker=android.util.AtomicFile(File(targetContext.noBackupFilesDir,"native-identity/logout.intent"))
        val partial=marker.startWrite()
        partial.write(byteArrayOf(1));partial.fd.sync();partial.close()
        check(File(marker.baseFile.path+".new").exists() && !marker.baseFile.exists())
        checks.add("actual AtomicFile startWrite leaves durable unfinished logout intent before process death")
        File(targetContext.filesDir,"native-auth-intent-pid.txt").writeText(android.os.Process.myPid().toString())
    }
    private fun phaseRecoverIntent(){
        val stored=checkNotNull(app.vault.readActive())
        check(File(targetContext.noBackupFilesDir,"native-identity/logout.intent.new").exists())
        check(app.vault.logoutMarked())
        check(File(targetContext.filesDir,"native-auth-intent-pid.txt").readText().trim()!=android.os.Process.myPid().toString())
        check(app.managed.current.value==null)
        launch()
        waitFor("interrupted logout recovered"){app.vault.readActive()==null && app.vault.readRevocations().isEmpty() && visible("登入卑南族文化")}
        check(app.managed.current.value==null && app.bridge.requests.none{it["path"]=="/api/v1/native/identity/me" && it["status"]==200})
        revoked(stored)
        check(!app.vault.logoutMarked())
        checks.add("fresh process treats unfinished .new as logout intent and never restores identity")
        checks.add("recovered interrupted logout revokes real API token before removing intent")
    }
    private fun cleanupOwnedFixture(){
        val owned=(app.vault.readRevocations()+listOfNotNull(app.vault.readActive())).distinctBy{it.sessionKey}
        owned.forEach{app.identity.logout(it)}
        app.vault.clearActive();app.vault.writeRevocations(emptyList());app.vault.clearLogoutMark()
    }
    override fun onStart(){
        val bundle=Bundle();val evidence=linkedMapOf<String,Any>()
        try{
            when(runPhase){"login"->phaseLogin();"restore"->phaseRestore();"revoke"->phaseRevoke();"intent"->phaseInterruptedIntent();"recover"->phaseRecoverIntent();"cleanup"->cleanupOwnedFixture();else->error("unknown phase")}
            evidence["status"]="PASS";bundle.putString("status","PASS")
        }catch(e:Throwable){
            evidence["status"]="FAIL";evidence["failureClass"]=e.javaClass.simpleName
            evidence["phase"]=phase;bundle.putString("status","FAIL");bundle.putString("phase",phase)
        }
        evidence["runPhase"]=runPhase;evidence["checks"]=checks;evidence["checkCount"]=checks.size
        evidence["pid"]=android.os.Process.myPid()
        evidence["requests"]=app.bridge.requests.toList()
        evidence["transport"]="debug-only certificate-validated loopback TLS -> SSH tunnel -> real isolated API/PG; no production account"
        File(targetContext.filesDir,"native-auth-"+runPhase+".json").writeText(JSONObject(evidence).toString(2))
        bundle.putInt("checks",checks.size)
        if(NativeAuthProofApplication.active!=null)runOnMainSync{activity.finish()}
        finish(if(evidence["status"]=="PASS")Activity.RESULT_OK else Activity.RESULT_CANCELED,bundle)
    }
}
