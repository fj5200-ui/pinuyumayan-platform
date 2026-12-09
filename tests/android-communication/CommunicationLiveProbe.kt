package tw.pinuyumayan.communication

import com.google.gson.JsonParser
import tw.pinuyumayan.identity.HttpTransport
import tw.pinuyumayan.identity.TransportResponse
import java.net.HttpURLConnection
import java.net.URI
import java.util.UUID

/** Explicit loopback-only fixture transport; never used by the product. */
private class RelayTransport:HttpTransport {
    override fun execute(method:String,url:String,body:String?,headers:Map<String,String>):TransportResponse {
        val remote=URI(url)
        require(remote.host=="beta-api.pinuyumayan.tw" && remote.rawPath==CommunicationContract.PATH)
        val conn=URI("http://127.0.0.1:19717"+remote.rawPath+(remote.rawQuery?.let{"?"+it}?:"")).toURL().openConnection() as HttpURLConnection
        try {
            conn.requestMethod=method;conn.connectTimeout=5000;conn.readTimeout=30_000;conn.instanceFollowRedirects=false
            headers.forEach{(k,v)->conn.setRequestProperty(k,v)}
            if(body!=null){conn.doOutput=true;conn.outputStream.use{it.write(body.toByteArray())}}
            val status=conn.responseCode
            val input=if(status in 200..299)conn.inputStream else conn.errorStream
            return TransportResponse(status,input?.bufferedReader()?.use{it.readText()})
        }finally{conn.disconnect()}
    }
}
fun main() {
    val fixture=JsonParser.parseString(URI("http://127.0.0.1:19717/fixture").toURL().readText()).asJsonObject
    val accounts=fixture["accounts"].asJsonArray
    val a=accounts[0].asJsonObject;val b=accounts[1].asJsonObject
    val id=fixture["conversationId"].asString
    val api=CommunicationApiClient("https://beta-api.pinuyumayan.tw",RelayTransport())
    val token=a["token"].asString;val peerToken=b["token"].asString
    val inbox=api.inbox(token)
    check(inbox.items.any{it.id==id});println("PASS native inbox typed envelope")
    val thread=api.thread(token,id,context=inbox.context)
    check(thread.conversation.canSend);println("PASS native thread and session-bound context")
    val cid=UUID.randomUUID().toString();val text="JVM 原生跨機合成驗證 "+cid.take(8)
    val sent=api.send(token,inbox.context,id,cid,text)
    val duplicate=api.send(token,inbox.context,id,cid,text)
    check(sent.messageSeq==duplicate.messageSeq && !duplicate.changed);println("PASS native idempotent send uses single stored sequence")
    val peerThread=api.thread(peerToken,id)
    check(peerThread.items.count{it.clientId==cid}==1);println("PASS other synthetic account reads one committed message")
    val read=api.read(peerToken,peerThread.context,id,sent.messageSeq!!)
    check(read.messageSeq==null);println("PASS native read receipt contract")
    try { api.thread(peerToken,"99999999-9999-4999-8999-999999999999");error("unknown thread accepted") }
    catch(e:CommunicationFailure){check(e.status==404);println("PASS unavailable conversation remains inaccessible")}
    val status=JsonParser.parseString(URI("http://127.0.0.1:19717/status").toURL().readText()).asJsonObject
    check(status["requests"].asJsonArray.all{it.asJsonObject["nativeWithoutBff"].asBoolean})
    println("PASS every proxied request used native route without BFF")
    println("NATIVE_LIVE_PROBE_PASS checks=7")
}
