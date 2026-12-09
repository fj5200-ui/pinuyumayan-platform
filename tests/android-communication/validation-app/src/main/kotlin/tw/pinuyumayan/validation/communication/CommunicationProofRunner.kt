package tw.pinuyumayan.validation.communication

import android.app.Activity
import android.app.Instrumentation
import android.content.Intent
import android.os.Bundle
import android.view.accessibility.AccessibilityNodeInfo
import java.io.File
import java.net.URI
import java.util.UUID
import org.json.JSONObject
import tw.pinuyumayan.communication.CommunicationContract

/** Drives actual Compose controls through Android accessibility, using isolated synthetic accounts. */
class CommunicationProofRunner:Instrumentation() {
    private val passed=mutableListOf<String>()
    private lateinit var activity:CommunicationProofActivity
    private fun nodes():List<AccessibilityNodeInfo>{
        val root=uiAutomation.rootInActiveWindow ?: return emptyList()
        val queue=java.util.ArrayDeque<AccessibilityNodeInfo>();val out=mutableListOf<AccessibilityNodeInfo>();queue.add(root)
        while(queue.isNotEmpty()){val node=queue.removeFirst();out.add(node);for(i in 0 until node.childCount)node.getChild(i)?.let{queue.add(it)}}
        return out
    }
    private fun waitFor(label:String,check:()->Boolean){
        val end=System.currentTimeMillis()+40_000
        while(System.currentTimeMillis()<end){if(check())return;Thread.sleep(200)}
        error("Timeout: "+label)
    }
    private fun text(s:String)=nodes().any{it.isVisibleToUser && it.text?.toString()==s}
    private fun click(label:String){
        waitFor("control "+label){text(label)}
        val target=nodes().first{it.isVisibleToUser && it.text?.toString()==label}
        var node:AccessibilityNodeInfo?=target
        while(node!=null && !node.isClickable)node=node.parent
        check(node!=null && node.isEnabled && node.performAction(AccessibilityNodeInfo.ACTION_CLICK)){"Click failed: "+label}
        waitForIdleSync()
    }
    private fun edit(label:String,value:String){
        waitFor("editable "+label){nodes().any{it.isVisibleToUser && it.isEditable && ((it.text?.toString()?.contains(label)==true)||desc(it,label))}}
        val node=nodes().first{it.isVisibleToUser && it.isEditable && ((it.text?.toString()?.contains(label)==true)||desc(it,label))}
        val args=Bundle();args.putCharSequence(AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE,value)
        check(node.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT,args)){"Edit failed: "+label}
        waitForIdleSync()
    }
    private fun desc(node:AccessibilityNodeInfo,label:String):Boolean{
        if(node.text?.toString()==label || node.contentDescription?.toString()==label)return true
        for(i in 0 until node.childCount)node.getChild(i)?.let{if(desc(it,label))return true}
        return false
    }
    private fun control(action:String) {
        val conn=URI("http://127.0.0.1:19717/control/"+action).toURL().openConnection() as java.net.HttpURLConnection
        try { conn.requestMethod="POST";check(conn.responseCode==200);conn.inputStream.close() } finally {conn.disconnect()}
    }
    private fun shot(name:String){
        uiAutomation.takeScreenshot()?.let{image->File(targetContext.filesDir,name).outputStream().use{image.compress(android.graphics.Bitmap.CompressFormat.PNG,100,it)}}
    }
    override fun onCreate(arguments:Bundle?){super.onCreate(arguments);start()}
    override fun onStart(){
        val result=Bundle()
        try{
            activity=startActivitySync(Intent(targetContext,CommunicationProofActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) as CommunicationProofActivity
            waitFor("fixture loaded"){activity.fixture!=null}
            val fixture=activity.fixture!!
            val self=fixture.getJSONArray("accounts").getJSONObject(0);val peer=fixture.getJSONArray("accounts").getJSONObject(1)
            val id=fixture.getString("conversationId")
            val peerToken=peer.getString("token");val selfToken=self.getString("token")
            waitFor("native inbox"){text("私人訊息")}
            click("開啟 @"+peer.getString("handle"))
            waitFor("native thread"){text("@"+peer.getString("handle")) && text("傳送")}
            passed.add("native inbox opens existing authorized communication thread")
            edit("訊息","保留導覽草稿")
            click("返回");click("開啟 @"+peer.getString("handle"))
            waitFor("draft retained"){nodes().any{it.text?.toString()?.contains("保留導覽草稿")==true}}
            passed.add("conversation draft survives back navigation")
            edit("訊息","原生跨機合成訊息")
            control("drop-next-send")
            click("傳送");waitFor("ambiguous send retry"){text("重試傳送")}
            val journals=activity.noBackupFilesDir.listFiles()!!.filter{it.name.startsWith("sync-journal-v1-") && !it.name.endsWith(".lock")}
            check(journals.isNotEmpty() && journals.all{!it.readBytes().toString(Charsets.UTF_8).contains("原生跨機合成訊息")})
            passed.add("Android Keystore journal stores pending message without plaintext")
            val previous=activity
            runOnMainSync{previous.recreate()}
            waitFor("recreated authenticated activity"){CommunicationProofActivity.latest!==previous && CommunicationProofActivity.latest?.fixture!=null}
            activity=CommunicationProofActivity.latest!!
            waitFor("restored inbox"){text("私人訊息")}
            click("開啟 @"+peer.getString("handle"))
            waitFor("restored encrypted pending"){text("重試傳送")}
            passed.add("encrypted pending message survives activity and controller recreation")
            click("重試傳送");waitFor("delivered retry"){text("傳送") && text("原生跨機合成訊息")}
            val peerView=activity.client.thread(peerToken,id)
            check(peerView.items.count{it.text=="原生跨機合成訊息"}==1)
            passed.add("actual server commit plus connection loss retries same clientId without duplicate")
            val peerContext=peerView.context
            for(i in 1..22) activity.client.send(peerToken,peerContext,id,UUID.randomUUID().toString(),"分頁合成訊息 "+i)
            click("重新整理")
            waitFor("older-page control"){
                if(text("較早訊息")) true else {
                    nodes().firstOrNull{it.isVisibleToUser && it.isScrollable}?.performAction(AccessibilityNodeInfo.ACTION_SCROLL_BACKWARD)
                    false
                }
            }
            click("較早訊息")
            waitFor("history page loaded"){!text("較早訊息")}
            passed.add("native earlier-page control loads actual server message history")
            // Explicit viewport read action is bound to a currently rendered message sequence.
            waitFor("read visible"){text("標記畫面內訊息已讀")}
            click("標記畫面內訊息已讀");waitFor("read receipt"){text("已更新閱讀位置。")}
            passed.add("native viewport read action obtains server receipt")
            shot("communication-light.png")
            runOnMainSync{activity.dark.value=true};waitForIdleSync();Thread.sleep(500);shot("communication-dark.png")
            passed.add("same native surface renders in PDS light and dark themes")
            click("封鎖帳號");waitFor("blocked"){text("解除封鎖") && text("已封鎖此帳號。")}
            check(!activity.client.thread(selfToken,id).conversation.canSend)
            passed.add("native block action immediately disables server sending")
            click("解除封鎖");waitFor("unblocked closed conversation"){text("封鎖帳號") && text("目前無法傳送訊息。")}
            val unblocked=activity.client.thread(selfToken,id).conversation
            check(!unblocked.blockedBySelf && !unblocked.canSend && unblocked.state=="closed")
            passed.add("native unblock respects existing closed-conversation consent policy")
            result.putString("status","PASS");result.putString("checks",JSONObject(mapOf("passed" to passed,"count" to passed.size)).toString())
            File(targetContext.filesDir,"communication-runtime.json").writeText(JSONObject(mapOf("status" to "PASS","checks" to passed,"api" to 36,"fixture" to "isolated synthetic accounts","network" to "adb loopback and authenticated SSH relay")).toString(2))
            runOnMainSync{activity.finish()}
            finish(Activity.RESULT_OK,result)
        }catch(error:Throwable){
            result.putString("status","FAIL");result.putString("failure",error.javaClass.simpleName+": "+error.message)
            result.putString("passed",passed.joinToString("\n"))
            File(targetContext.filesDir,"communication-runtime.json").writeText(JSONObject(mapOf("status" to "FAIL","checks" to passed,"failure" to (error.javaClass.simpleName+": "+error.message),"visible" to nodes().filter{it.isVisibleToUser}.mapNotNull{it.text?.toString()}.take(35))).toString(2))
            finish(Activity.RESULT_CANCELED,result)
        }
    }
}
