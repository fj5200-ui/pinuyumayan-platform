package tw.pinuyumayan.validation.communication

import android.app.Activity
import android.app.Instrumentation
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.Color
import android.graphics.Rect
import android.os.Bundle
import android.os.SystemClock
import android.view.MotionEvent
import android.view.InputDevice
import android.view.WindowInsets
import android.view.accessibility.AccessibilityNodeInfo
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.runtime.mutableStateOf
import androidx.lifecycle.lifecycleScope
import com.google.gson.GsonBuilder
import com.google.gson.JsonParser
import java.io.File
import java.net.URI
import java.util.concurrent.atomic.AtomicInteger
import kotlinx.coroutines.launch
import org.json.JSONObject
import tw.pinuyumayan.communication.AndroidCommunicationOutbox
import tw.pinuyumayan.communication.CommunicationApiClient
import tw.pinuyumayan.communication.CommunicationContract
import tw.pinuyumayan.communication.MemberCommunicationHost
import tw.pinuyumayan.identity.HttpTransport
import tw.pinuyumayan.identity.TransportResponse
import tw.pinuyumayan.pds.PdsTheme

/** Explicit in-memory visual fixture: no network, real account, or remote API evidence. */
class VisualMemoryTransport:HttpTransport {
    val sent=AtomicInteger()
    private val gson=GsonBuilder().serializeNulls().create()
    private val context="d".repeat(64)
    private val id="66666666-6666-4666-8666-666666666666"
    private val timestamp="2026-12-09T02:00:00.000Z"
    private val conversation=mapOf("id" to id,"peer" to "visual-fixture-peer","state" to "active",
        "direction" to "outgoing","updatedAt" to timestamp,"unread" to 1,"canSend" to true,"blockedBySelf" to false)
    private val rows=mutableListOf<Map<String,Any?>>(mapOf("seq" to "1",
        "clientId" to "88888888-8888-4888-8888-888888888888","own" to false,
        "text" to "原生深淺色視覺驗證","sentAt" to timestamp,"status" to null))
    private fun envelope(view:String,data:Any)=gson.toJson(mapOf("schemaVersion" to "1.0.0",
        "generation" to CommunicationContract.GENERATION,"scope" to "self","context" to context,
        "view" to view,"data" to data))
    @Synchronized override fun execute(method:String,url:String,body:String?,headers:Map<String,String>):TransportResponse {
        require(URI(url).rawPath==CommunicationContract.PATH)
        require(headers["x-pinu-generation"]==CommunicationContract.GENERATION)
        if(method=="GET") return TransportResponse(200,
            if(url.contains("view=inbox"))envelope("inbox",mapOf("items" to listOf(conversation),"nextCursor" to null))
            else envelope("thread",mapOf("conversation" to conversation,"items" to rows.toList(),"nextBefore" to null)))
        val request=JsonParser.parseString(body).asJsonObject
        require(request["action"].asString=="send" && request["context"].asString==context && request["conversationId"].asString==id)
        sent.incrementAndGet()
        rows.add(mapOf("seq" to "2","clientId" to request["clientId"].asString,"own" to true,
            "text" to request["text"].asString,"sentAt" to timestamp,"status" to "saved"))
        return TransportResponse(200,gson.toJson(mapOf("schemaVersion" to "1.0.0",
            "generation" to CommunicationContract.GENERATION,"scope" to "self","context" to context,
            "action" to "send","changed" to true,"conversationId" to id,"messageSeq" to "2")))
    }
}

class CommunicationVisualActivity:ComponentActivity() {
    val transport=VisualMemoryTransport()
    val client=CommunicationApiClient("https://beta-api.pinuyumayan.tw",transport)
    val dark=mutableStateOf(false)
    override fun onCreate(savedInstanceState:Bundle?) {
        super.onCreate(savedInstanceState)
        lifecycleScope.launch {
            val outbox=AndroidCommunicationOutbox.open(this@CommunicationVisualActivity,
                "https://beta-api.pinuyumayan.tw","77777777-7777-4777-8777-777777777777")
            setContent { PdsTheme(dark=dark.value,motionEnabled=false) {
                MemberCommunicationHost("synthetic-visual-only","visual-only",client,outbox,
                    onBack={finish()},onSignInRequired={})
            } }
        }
    }
}

class CommunicationVisualRunner:Instrumentation() {
    private lateinit var activity:CommunicationVisualActivity
    private val evidence=linkedMapOf<String,Any>()
    private fun nodes():List<AccessibilityNodeInfo> {
        if(android.os.Build.VERSION.SDK_INT>=33)uiAutomation.clearCache()
        val queue=java.util.ArrayDeque<AccessibilityNodeInfo>()
        val out=mutableListOf<AccessibilityNodeInfo>()
        uiAutomation.rootInActiveWindow?.let{queue.add(it)}
        while(queue.isNotEmpty()) {
            val n=queue.removeFirst();out.add(n)
            for(i in 0 until n.childCount)n.getChild(i)?.let{queue.add(it)}
        }
        return out
    }
    private fun text(s:String)=nodes().any{it.isVisibleToUser && it.text?.toString()==s}
    private fun waitFor(label:String,check:()->Boolean) {
        val end=SystemClock.uptimeMillis()+20_000
        while(SystemClock.uptimeMillis()<end){if(check())return;Thread.sleep(150)}
        error("Timeout: "+label)
    }
    private fun control(s:String):AccessibilityNodeInfo? {
        var node=nodes().firstOrNull{it.isVisibleToUser && it.text?.toString()==s}
        while(node!=null && !node.isClickable)node=node.parent
        return node
    }
    private fun click(s:String) {
        waitFor(s){control(s)?.isEnabled==true}
        check(control(s)!!.performAction(AccessibilityNodeInfo.ACTION_CLICK))
        waitForIdleSync()
    }
    private fun bounds(node:AccessibilityNodeInfo)=Rect().also{node.getBoundsInScreen(it)}
    private fun rect(r:Rect)=listOf(r.left,r.top,r.right,r.bottom)
    private fun save(name:String,image:Bitmap) {
        File(targetContext.filesDir,name).outputStream().use{image.compress(Bitmap.CompressFormat.PNG,100,it)}
    }
    private fun themeProof(dark:Boolean):Bitmap {
        runOnMainSync{activity.dark.value=dark}
        val expected=if(dark)0x15151B else 0xF1F3F8
        var frame:Bitmap?=null
        waitFor("rendered theme background") {
            frame=uiAutomation.takeScreenshot()
            frame?.let{(it.getPixel(5,it.height/2) and 0xFFFFFF)==expected}==true
        }
        waitForIdleSync()
        val image=uiAutomation.takeScreenshot()!!
        val body=nodes().first{it.isVisibleToUser && it.text?.toString()=="原生深淺色視覺驗證"}
        val r=bounds(body)
        var foreground=0
        for(y in r.top.coerceAtLeast(0) until r.bottom.coerceAtMost(image.height))
            for(x in r.left.coerceAtLeast(0) until r.right.coerceAtMost(image.width)) {
                val p=image.getPixel(x,y)
                if(if(dark) Color.red(p)>200 && Color.green(p)>200 && Color.blue(p)>200
                    else Color.red(p)<90 && Color.green(p)<90 && Color.blue(p)<90)foreground++
            }
        check(foreground>30){"Message foreground does not contrast with actual rendered card"}
        waitFor("enabled send"){control("傳送")?.isEnabled==true}
        val send=bounds(control("傳送")!!)
        var bottomInset=0
        runOnMainSync {
            bottomInset=if(android.os.Build.VERSION.SDK_INT>=30)
                activity.window.decorView.rootWindowInsets.getInsets(WindowInsets.Type.systemBars()).bottom
                else activity.window.decorView.rootWindowInsets.systemWindowInsetBottom
        }
        check(send.bottom<=image.height-bottomInset){"Send button overlaps system navigation"}
        val key=if(dark)"dark" else "light"
        evidence[key]=mapOf("backgroundRgb" to expected.toString(16),"messageBounds" to rect(r),
            "foregroundPixels" to foreground,"sendBounds" to rect(send),
            "screenHeight" to image.height,"systemBottomInset" to bottomInset,"sendEnabled" to true)
        save("communication-visual-"+key+".png",image)
        return image
    }
    override fun onCreate(arguments:Bundle?){super.onCreate(arguments);start()}
    override fun onStart() {
        val result=Bundle()
        try {
            activity=startActivitySync(Intent(targetContext,CommunicationVisualActivity::class.java)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) as CommunicationVisualActivity
            click("開啟 @visual-fixture-peer")
            waitFor("visual message"){text("原生深淺色視覺驗證")}
            val field=nodes().first{it.isVisibleToUser && it.isEditable}
            val args=Bundle();args.putCharSequence(AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE,"深色模式座標傳送驗證")
            check(field.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT,args))
            waitFor("non-empty send"){control("傳送")?.isEnabled==true}
            themeProof(false);themeProof(true)
            val send=bounds(control("傳送")!!)
            val x=send.exactCenterX();val y=send.exactCenterY()
            val down=SystemClock.uptimeMillis()
            val press=MotionEvent.obtain(down,down,MotionEvent.ACTION_DOWN,x,y,0).apply{source=InputDevice.SOURCE_TOUCHSCREEN}
            check(uiAutomation.injectInputEvent(press,true));press.recycle()
            Thread.sleep(60)
            val release=MotionEvent.obtain(down,SystemClock.uptimeMillis(),MotionEvent.ACTION_UP,x,y,0).apply{source=InputDevice.SOURCE_TOUCHSCREEN}
            check(uiAutomation.injectInputEvent(release,true));release.recycle()
            waitFor("coordinate tap acknowledged"){activity.transport.sent.get()==1 && text("訊息已傳送。")}
            check(activity.hasWindowFocus())
            save("communication-visual-tap.png",uiAutomation.takeScreenshot()!!)
            evidence["coordinateTap"]=mapOf("inputSource" to "touchscreen","x" to x,"y" to y,"fixtureSendCount" to activity.transport.sent.get(),"receiptVisible" to true)
            evidence["status"]="PASS";evidence["fixture"]="explicit in-memory visual fixture; no network or real API"
            File(targetContext.filesDir,"communication-visual-runtime.json").writeText(JSONObject(evidence).toString(2))
            result.putString("status","PASS");result.putString("checks","light/dark actual pixels; enabled send geometry; coordinate tap acknowledged")
            runOnMainSync{activity.finish()};finish(Activity.RESULT_OK,result)
        } catch(failure:Throwable) {
            evidence["fixtureSendCount"]=if(::activity.isInitialized)activity.transport.sent.get() else -1
            evidence["status"]="FAIL";evidence["failure"]=failure.javaClass.simpleName+": "+failure.message
            uiAutomation.takeScreenshot()?.let{save("communication-visual-failure.png",it)}
            File(targetContext.filesDir,"communication-visual-runtime.json").writeText(JSONObject(evidence).toString(2))
            result.putString("status","FAIL");result.putString("failure",failure.javaClass.simpleName+": "+failure.message)
            finish(Activity.RESULT_CANCELED,result)
        }
    }
}
