package tw.pinuyumayan.app

import android.app.Activity
import android.app.Application
import android.app.Instrumentation
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.Rect
import android.os.Bundle
import android.os.SystemClock
import android.view.KeyEvent
import android.view.MotionEvent
import android.view.InputDevice
import android.view.WindowManager
import android.view.accessibility.AccessibilityNodeInfo
import kotlinx.coroutines.flow.MutableStateFlow
import tw.pinuyumayan.communication.CommunicationApiClient
import tw.pinuyumayan.identity.HttpTransport
import tw.pinuyumayan.identity.TransportResponse
import tw.pinuyumayan.language.PublicDictionaryClient
import tw.pinuyumayan.language.PublicDictionaryTransport
import tw.pinuyumayan.language.LanguageHttp
import tw.pinuyumayan.search.PublicSearchClient
import tw.pinuyumayan.search.SearchTransport
import tw.pinuyumayan.search.SearchHttp
import java.io.File
import java.util.concurrent.atomic.AtomicInteger
import org.json.JSONObject
import com.google.gson.GsonBuilder

/** Debug instrumentation only. This class is absent from the release APK. No network or real account. */
class HostProofSessions : NativeSessionProvider {
    override val current = MutableStateFlow<NativeSession?>(null)
    override fun clear(expected: NativeSession?) {
        if (expected == null) current.value = null else current.compareAndSet(expected, null)
    }
}

class HostProofApplication : PlatformApplication() {
    companion object {
        @Volatile var active: MainActivity? = null
    }
    @Volatile var clockOffsetSeconds = 0L
    val nativeCalls = AtomicInteger()
    val searchCalls = AtomicInteger()
    val dictionaryCalls = AtomicInteger()
    val proofSessions = HostProofSessions()
    override fun onCreate() {
        super.onCreate()
        registerActivityLifecycleCallbacks(object : Application.ActivityLifecycleCallbacks {
            override fun onActivityCreated(a: Activity, state: Bundle?) { if (a is MainActivity) active = a }
            override fun onActivityStarted(a: Activity) {}
            override fun onActivityResumed(a: Activity) { if (a is MainActivity) active = a }
            override fun onActivityPaused(a: Activity) {}
            override fun onActivityStopped(a: Activity) {}
            override fun onActivitySaveInstanceState(a: Activity, out: Bundle) {}
            override fun onActivityDestroyed(a: Activity) { if (active === a) active = null }
        })
    }
    override fun createGraph(): PlatformGraph {
        val gson = GsonBuilder().serializeNulls().create()
        val search = SearchTransport {
            searchCalls.incrementAndGet()
            SearchHttp(200, "application/json", gson.toJson(mapOf(
                "schemaVersion" to "1.1.0", "generation" to "rebuild-20261206-1820", "scope" to "public",
                "total" to 1, "page" to 1, "limit" to 20,
                "facets" to listOf("culture","places","language","events","news","knowledge").map { kind ->
                    mapOf("kind" to kind, "count" to if (kind == "culture") 1 else 0)
                },
                "items" to listOf(mapOf("kind" to "culture", "id" to "b".repeat(64), "routeKey" to "b".repeat(64),
                    "title" to "隔離宿主導航驗證", "excerpt" to "明示本機測試資料，不代表公開內容",
                    "category" to "culture", "dialect" to null, "publishedAt" to "2026-12-09T02:00:00.000Z", "score" to 100))
            )))
        }
        val dictionary = PublicDictionaryTransport {
            dictionaryCalls.incrementAndGet()
            LanguageHttp(503, "application/json", """{"code":"FIXTURE_UNAVAILABLE"}""")
        }
        val communication = object : HttpTransport {
            override fun execute(method: String, url: String, body: String?, headers: Map<String,String>): TransportResponse {
                require(method == "GET" && url.startsWith("https://beta-api.pinuyumayan.tw/api/v1/native/member/communication?"))
                nativeCalls.incrementAndGet()
                return TransportResponse(200, gson.toJson(mapOf(
                    "schemaVersion" to "1.0.0", "generation" to "rebuild-20261206-1820",
                    "scope" to "self", "context" to "d".repeat(64), "view" to "inbox",
                    "data" to mapOf("items" to emptyList<Any>(), "nextCursor" to null)
                )))
            }
        }
        return PlatformGraph(PublicDictionaryClient(dictionary), PublicSearchClient(search),
            CommunicationApiClient(HostLinks.apiOrigin.toString(), communication), proofSessions, HostPreferences(this),
            nowEpochSec = { System.currentTimeMillis()/1000 + clockOffsetSeconds })
    }
}

class HostProofRunner : Instrumentation() {
    private val evidence = linkedMapOf<String,Any>()
    private val checks = mutableListOf<String>()
    private var phase = "launch"
    private val activity get() = checkNotNull(HostProofApplication.active)
    private val app get() = targetContext.applicationContext as HostProofApplication

    override fun newApplication(cl: ClassLoader, className: String, context: Context): Application =
        super.newApplication(cl, HostProofApplication::class.java.name, context)

    private fun nodes(): List<AccessibilityNodeInfo> {
        if (android.os.Build.VERSION.SDK_INT >= 33) uiAutomation.clearCache()
        val queue = java.util.ArrayDeque<AccessibilityNodeInfo>()
        val result = mutableListOf<AccessibilityNodeInfo>()
        uiAutomation.rootInActiveWindow?.let { queue.add(it) }
        while (queue.isNotEmpty()) {
            val node = queue.removeFirst()
            result.add(node)
            for (i in 0 until node.childCount) node.getChild(i)?.let { queue.add(it) }
        }
        return result
    }
    private fun visible(text: String) = nodes().any { it.isVisibleToUser && it.text?.toString() == text }
    private fun waitFor(label: String, condition: () -> Boolean) {
        val deadline = SystemClock.uptimeMillis() + 20_000
        while (SystemClock.uptimeMillis() < deadline) {
            if (condition()) return
            Thread.sleep(150)
        }
        error("Timeout: $label")
    }
    private fun control(text: String, last: Boolean = false): AccessibilityNodeInfo? {
        val matches = nodes().filter { it.isVisibleToUser && it.text?.toString() == text }
        var current = if (last) matches.lastOrNull() else matches.firstOrNull()
        while (current != null && !current.isClickable) current = current.parent
        return current
    }
    private fun click(text: String, last: Boolean = false) {
        waitFor(text) { control(text,last)?.isEnabled == true }
        val node = checkNotNull(control(text,last))
        val bounds = Rect().also { node.getBoundsInScreen(it) }
        tap(bounds.exactCenterX(), bounds.exactCenterY())
        waitForIdleSync()
    }
    private fun tap(x: Float, y: Float) {
        val down = SystemClock.uptimeMillis()
        val press = MotionEvent.obtain(down,down,MotionEvent.ACTION_DOWN,x,y,0).apply { source=InputDevice.SOURCE_TOUCHSCREEN }
        check(uiAutomation.injectInputEvent(press,true)); press.recycle()
        Thread.sleep(60)
        val up = MotionEvent.obtain(down,SystemClock.uptimeMillis(),MotionEvent.ACTION_UP,x,y,0).apply { source=InputDevice.SOURCE_TOUCHSCREEN }
        check(uiAutomation.injectInputEvent(up,true)); up.recycle()
    }
    private fun keyEvent(code: Int) {
        val now=SystemClock.uptimeMillis()
        check(uiAutomation.injectInputEvent(KeyEvent(now,now,KeyEvent.ACTION_DOWN,code,0),true)) { "System key DOWN rejected: $code" }
        check(uiAutomation.injectInputEvent(KeyEvent(now,SystemClock.uptimeMillis(),KeyEvent.ACTION_UP,code,0),true)) { "System key UP rejected: $code" }
    }
    private fun edit(text: String) {
        val field = nodes().first { it.isVisibleToUser && it.isEditable }
        check(field.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT, Bundle().apply {
            putCharSequence(AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE,text)
        }))
    }
    private fun save(name: String, image: Bitmap) {
        File(targetContext.filesDir,name).outputStream().use { image.compress(Bitmap.CompressFormat.PNG,100,it) }
    }
    private fun motionControl(): AccessibilityNodeInfo? {
        var node = nodes().firstOrNull { it.isVisibleToUser &&
            it.contentDescription?.toString() == "減少動態效果" }
        while (node != null && (!node.isClickable || !node.isCheckable)) node = node.parent
        return node
    }
    private fun settledScreenshot(): Bitmap {
        var previous: Bitmap? = null
        var same = 0
        repeat(20) {
            val next = checkNotNull(uiAutomation.takeScreenshot())
            same = if (previous?.sameAs(next) == true) same + 1 else 0
            previous?.recycle()
            if (same >= 2) return next
            previous = next
            Thread.sleep(200)
        }
        previous?.recycle()
        error("Public screenshot did not settle")
    }
    private fun actualBackground(dark: Boolean) {
        val expected = if (dark) 0x15151B else 0xF1F3F8
        waitFor("actual theme background") {
            uiAutomation.takeScreenshot()?.let { (it.getPixel(5,it.height/2) and 0xFFFFFF) == expected } == true
        }
        val image = settledScreenshot()
        val name = if (!dark) "host-light.png" else if (app.graph.preferences.current.value.reduceMotion)
            "host-dark-recreated.png" else "host-dark.png"
        save(name,image)
        var lightStatus = false
        var lightNavigation = false
        runOnMainSync {
            val appearance=activity.window.insetsController!!.systemBarsAppearance
            lightStatus = appearance and android.view.WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS != 0
            lightNavigation = appearance and android.view.WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS != 0
        }
        check(lightStatus == !dark && lightNavigation == !dark)
        evidence[if(dark) "dark" else "light"] = mapOf("backgroundRgb" to expected.toString(16),
            "lightStatusIcons" to lightStatus, "lightNavigationIcons" to lightNavigation, "stableScreenshotSamples" to 3)
    }
    private fun privateFlag(): Boolean {
        var secure = false
        runOnMainSync { secure = activity.window.attributes.flags and WindowManager.LayoutParams.FLAG_SECURE != 0 }
        return secure
    }
    private fun openIntent(uri: String, withCredentialExtras: Boolean = false) {
        val intent = Intent(Intent.ACTION_VIEW,android.net.Uri.parse(uri),targetContext,MainActivity::class.java)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
        if (withCredentialExtras) intent.putExtra("token", "a".repeat(43)).putExtra("accountId","77777777-7777-4777-8777-777777777777")
        runOnMainSync { targetContext.startActivity(intent) }
    }
    override fun onCreate(arguments: Bundle?) { super.onCreate(arguments); start() }
    override fun onStart() {
        val result = Bundle()
        try {
            startActivitySync(Intent(targetContext,MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
            waitFor("launcher search") { visible("全站搜尋") }
            check(app.proofSessions.current.value == null && app.nativeCalls.get() == 0)
            checks.add("launcher loads real product MainActivity and signed-out graph")

            edit("host navigation draft")
            click("詞典")
            waitFor("dictionary unavailable") { visible("族語辭典") && visible("語料服務暫時無法使用") }
            check(app.dictionaryCalls.get() >= 1)
            click("搜尋")
            waitFor("draft restored") { nodes().any { it.isEditable && it.text?.toString() == "host navigation draft" } }
            checks.add("public feature navigation preserves search draft and renders dictionary failure")

            click("搜尋",last=true)
            waitFor("validated fixture result") { visible("隔離宿主導航驗證") }
            check(app.searchCalls.get() >= 1)
            checks.add("existing search client parser renders explicit fixture result")

            click("設定")
            waitFor("settings") { visible("外觀設定") }
            click("淺色"); actualBackground(false)
            click("深色"); actualBackground(true)
            checks.add("theme changes actual pixels and both system bar icon modes")

            // A label can belong to a semantic child; operate its checkable ancestor.
            waitFor("labelled reduced motion control") { motionControl()?.isEnabled == true }
            val switch = checkNotNull(motionControl())
            check(!switch.isChecked && nodes().count { it.isVisibleToUser && it.isCheckable } == 1)
            evidence["motionControl"] = mapOf("className" to switch.className.toString(),
                "label" to "減少動態效果", "singleCheckableNode" to true)
            val switchBounds = Rect().also { switch.getBoundsInScreen(it) }
            tap(switchBounds.exactCenterX(), switchBounds.exactCenterY())
            waitFor("reduced motion") {
                app.graph.preferences.current.value.reduceMotion && motionControl()?.isChecked == true
            }
            val old = activity
            runOnMainSync { old.recreate() }
            waitFor("activity recreation") { HostProofApplication.active != null && HostProofApplication.active !== old && visible("外觀設定") }
            check(app.graph.preferences.current.value.theme == HostTheme.Dark && app.graph.preferences.current.value.reduceMotion)
            actualBackground(true)
            checks.add("route appearance and motion preference survive Activity recreation")

            keyEvent(KeyEvent.KEYCODE_BACK)
            waitFor("back to saved search") { visible("全站搜尋") && nodes().any { it.isEditable && it.text?.toString() == "host navigation draft" } }
            checks.add("system back restores public search state")

            click("訊息")
            waitFor("signed out") { visible("尚未登入") }
            check(privateFlag() && app.nativeCalls.get() == 0)
            val blocked = uiAutomation.takeScreenshot()
            if (blocked != null) {
                val rgb = blocked.getPixel(blocked.width/2,blocked.height/2) and 0xFFFFFF
                check(rgb == 0) { "private window visible in screenshot" }
            }
            evidence["privateScreenshot"] = if (blocked == null) "capture-denied" else "application-area-black"
            checks.add("signed-out messages make no member request and block capture")

            runOnMainSync {
                val now=System.currentTimeMillis()/1000
                app.proofSessions.current.value=NativeSession("77777777-7777-4777-8777-777777777777",
                    "88888888-8888-4888-8888-888888888888","a".repeat(43),now+300,now)
            }
            waitFor("existing native component") { visible("沒有對話") && app.nativeCalls.get() >= 1 }
            check(privateFlag())
            keyEvent(KeyEvent.KEYCODE_HOME)
            waitFor("host backgrounded") { !activity.hasWindowFocus() }
            app.clockOffsetSeconds = 600
            val resumeStart = SystemClock.uptimeMillis()
            runOnMainSync {
                targetContext.startActivity(Intent(targetContext,MainActivity::class.java)
                    .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP))
            }
            waitFor("expired session rejected on resume") {
                visible("尚未登入") && !visible("沒有對話") && app.proofSessions.current.value == null
            }
            val resumeElapsed = SystemClock.uptimeMillis() - resumeStart
            check(resumeElapsed < 10_000) { "Resume waited for periodic expiry timer" }
            evidence["backgroundExpiry"] = mapOf("fixtureClockAdvancedSeconds" to 600,
                "resumeToSignedOutMs" to resumeElapsed, "providerCleared" to true,
                "waitedForPeriodicTimer" to false)
            checks.add("background expiry clears provider on resume before the periodic timer")

            phase = "external website click"
            click("前往網站訊息")
            var externalPackage: String? = null
            waitFor("external website outcome") {
                if (visible("無法開啟網站")) true else {
                    val owner = uiAutomation.rootInActiveWindow?.packageName?.toString()
                    val external = !owner.isNullOrBlank() && owner != targetContext.packageName && !activity.hasWindowFocus()
                    if (external) externalPackage = owner
                    external
                }
            }
            evidence["externalWindowAtDecision"] = mapOf(
                "packageName" to externalPackage.orEmpty(), "hostHasFocus" to activity.hasWindowFocus())
            if (visible("無法開啟網站")) {
                evidence["externalAction"] = "no browser; actionable error displayed"
                click("關閉")
            } else {
                evidence["externalAction"] = "external browser or resolver opened"
                phase = "external return key"
                check(!externalPackage.isNullOrBlank())
                uiAutomation.waitForIdle(250, 5_000)
                keyEvent(KeyEvent.KEYCODE_BACK)
            }
            phase = "external return state"
            waitFor("return remains signed out") { visible("尚未登入") }
            check(app.proofSessions.current.value == null)
            checks.add("web sign-in action never adopts browser cookies or implies native authentication")

            phase = "reject hostile deep link"
            openIntent("https://evil.example/messages?token=" + "a".repeat(43),true)
            waitFor("hostile intent rejected") { visible("無法開啟此內容連結") }
            check(app.proofSessions.current.value == null)
            waitFor("public privacy restored") { !privateFlag() }
            checks.add("hostile URL and credential extras rejected without session adoption")

            phase = "approved dictionary deep link"
            openIntent("https://beta.pinuyumayan.tw/learn/dictionary/" + "b".repeat(64))
            waitFor("dictionary deep link") { visible("暫時無法取得詞彙") }
            keyEvent(KeyEvent.KEYCODE_BACK)
            waitFor("dictionary detail back") { visible("族語辭典") }
            keyEvent(KeyEvent.KEYCODE_BACK)
            waitFor("back home route") { visible("全站搜尋") }
            checks.add("allowlisted vocabulary deep link and nested back behavior work")

            evidence["status"]="PASS"
            evidence["checks"]=checks
            evidence["checkCount"]=checks.size
            evidence["fixture"]="explicit in-memory debug instrumentation; no live API or real identity"
            evidence["counts"]=mapOf("search" to app.searchCalls.get(),"dictionary" to app.dictionaryCalls.get(),"native" to app.nativeCalls.get())
            File(targetContext.filesDir,"host-runtime.json").writeText(JSONObject(evidence).toString(2))
            result.putString("status","PASS")
            result.putInt("checks",checks.size)
            runOnMainSync { activity.finish() }
            finish(Activity.RESULT_OK,result)
        } catch (failure: Throwable) {
            evidence["status"]="FAIL";evidence["checks"]=checks
            evidence["failure"]=failure.javaClass.simpleName + ": " + failure.message
            evidence["phase"]=phase
            evidence["stackTrace"]=failure.stackTrace.take(12).joinToString("\n")
            if (HostProofApplication.active != null && !privateFlag())
                uiAutomation.takeScreenshot()?.let { save("host-failure.png",it) }
            File(targetContext.filesDir,"host-runtime.json").writeText(JSONObject(evidence).toString(2))
            result.putString("status","FAIL");result.putString("failure",failure.javaClass.simpleName + ": " + failure.message)
            finish(Activity.RESULT_CANCELED,result)
        }
    }
}
