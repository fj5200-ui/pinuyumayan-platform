package tw.pinuyumayan.communication

import com.google.gson.Gson
import com.google.gson.JsonParser
import org.junit.Assert.*
import org.junit.Test
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.async
import kotlinx.coroutines.Dispatchers
import tw.pinuyumayan.identity.HttpTransport
import tw.pinuyumayan.identity.TransportResponse
import java.io.IOException
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

class CommunicationClientTest {
    private val ctx = "a".repeat(64)
    private val id = "11111111-1111-4111-8111-111111111111"
    private val second = "22222222-2222-4222-8222-222222222222"
    private val messageId = "33333333-3333-4333-8333-333333333333"
    private val gson = com.google.gson.GsonBuilder().serializeNulls().create()
    private fun conversation(cid: String = id) = mapOf("id" to cid,"peer" to "test-peer","state" to "active","direction" to "outgoing","updatedAt" to "2026-12-09T01:00:00.000Z","unread" to 1,"canSend" to true,"blockedBySelf" to false)
    private fun message(seq: Long, mid: String = java.util.UUID.randomUUID().toString()) = mapOf("seq" to seq.toString(),"clientId" to mid,"own" to false,"text" to "訊息 $seq","sentAt" to "2026-12-09T01:00:00.000Z","status" to null)
    private fun envelope(view: String, data: Any, context: String = ctx) = gson.toJson(mapOf("schemaVersion" to "1.0.0","generation" to CommunicationContract.GENERATION,"scope" to "self","context" to context,"view" to view,"data" to data))
    private fun inbox() = envelope("inbox",mapOf("items" to listOf(conversation()),"nextCursor" to null))
    private fun thread(cid: String = id, items: List<Any> = listOf(message(1,messageId)), before: String? = null) =
        envelope("thread",mapOf("conversation" to conversation(cid),"items" to items,"nextBefore" to before))
    private fun receipt(action: String = "send", cid: String? = id, seq: String? = "2") = gson.toJson(mapOf(
        "schemaVersion" to "1.0.0","generation" to CommunicationContract.GENERATION,"scope" to "self","context" to ctx,"action" to action,
        "changed" to true,"conversationId" to cid,"messageSeq" to seq))
    private fun client(call: (String,String,String?,Map<String,String>) -> TransportResponse) =
        CommunicationApiClient("https://beta-api.pinuyumayan.tw",object: HttpTransport {
            override fun execute(method: String,url: String,body: String?,headers: Map<String,String>) = call(method,url,body,headers)
        })
    private fun fails(code: String = "INVALID_RESPONSE", block: () -> Unit) {
        try { block(); fail("expected failure") } catch(e: CommunicationFailure) { assertEquals(code,e.code) }
    }

    @Test fun existingPathHeadersAndSearchAreUsed() {
        val api = client { method,url,body,headers ->
            assertEquals("GET",method); assertNull(body)
            assertTrue(url.startsWith("https://beta-api.pinuyumayan.tw/api/v1/native/member/communication?"))
            assertTrue(url.contains("q=test")); assertEquals("Bearer synthetic",headers["authorization"])
            assertEquals("no-store",headers["cache-control"])
            TransportResponse(200,inbox())
        }
        assertEquals(id,api.inbox("synthetic",search="test").items.single().id)
    }
    @Test fun insecureOrUnapprovedOriginIsRejected() {
        listOf("http://api.pinuyumayan.tw","https://example.test","https://api.pinuyumayan.tw@evil.test",
            "https://api.pinuyumayan.tw/private","https://api.pinuyumayan.tw?x=1").forEach {
            assertThrows(IllegalArgumentException::class.java) { CommunicationApiClient(it) }
        }
    }
    @Test fun strictBooleansAndIntegerCountsRejectCoercion() {
        for (bad in listOf(inbox().replace("\"canSend\":true","\"canSend\":\"true\""),
            inbox().replace("\"unread\":1","\"unread\":1.5"),
            inbox().replace("\"unread\":1","\"unread\":\"1\""),
            inbox().replace("\"unread\":1","\"unread\":2147483648"))) {
            fails { client {_,_,_,_->TransportResponse(200,bad)}.inbox("synthetic") }
        }
    }
    @Test fun wrongGenerationAndUnexpectedFieldsAreRejected() {
        for(bad in listOf(inbox().replace(CommunicationContract.GENERATION,"old-generation"),
            inbox().replace("\"scope\":\"self\"","\"scope\":\"self\",\"extra\":true"))) {
            fails { client{_,_,_,_->TransportResponse(200,bad)}.inbox("synthetic") }
        }
    }
    @Test fun mismatchedThreadAndSessionAreRejected() {
        fails { client {_,_,_,_->TransportResponse(200,thread(second))}.thread("synthetic",id,context=ctx) }
        fails("SESSION_CHANGED") { client {_,_,_,_->TransportResponse(200,thread().replace(ctx,"b".repeat(64)))}.thread("synthetic",id,context=ctx) }
    }
    @Test fun sequencesStayExactThroughLongMaximum() {
        val body = thread(items=listOf(message(Long.MAX_VALUE,messageId)))
        assertEquals(Long.MAX_VALUE.toString(),client {_,_,_,_->TransportResponse(200,body)}.thread("synthetic",id).items.single().seq)
        fails { client {_,_,_,_->TransportResponse(200,body.replace("\"9223372036854775807\"","9223372036854775807"))}.thread("synthetic",id) }
    }
    @Test fun badOrderAndOutOfWindowPageAreRejected() {
        val body = thread(items=listOf(message(2),message(1)))
        fails { client {_,_,_,_->TransportResponse(200,body)}.thread("synthetic",id) }
        fails { client {_,_,_,_->TransportResponse(200,thread(items=listOf(message(9))))}.thread("synthetic",id,before="9") }
    }
    @Test fun receiptRequiresSameContextThreadAndStrictChanged() {
        for(bad in listOf(receipt(cid=second),receipt().replace("\"changed\":true","\"changed\":\"true\""),receipt(action="read"))) {
            fails { client {_,_,_,_->TransportResponse(200,bad)}.send("synthetic",ctx,id,messageId,"Hello") }
        }
    }
    @Test fun truncatedOrNullResponseCannotCrashClient() {
        for(bad in listOf("{}","null","[]","{","{\"context\":[]}")) {
            fails { client {_,_,_,_->TransportResponse(200,bad)}.inbox("synthetic") }
        }
    }
    @Test fun messageBoundariesMatchSharedContract() {
        assertTrue(CommunicationContract.isMessageText("第一行\n第二行"))
        listOf(""," trim","text\tvalue","x\u202ey","x".repeat(2001)).forEach { assertFalse(CommunicationContract.isMessageText(it)) }
        assertFalse(CommunicationContract.isHandle("system"))
        assertFalse(CommunicationContract.isHandle("test--peer"))
    }
    @Test fun failedSendPreservesIdForIdempotentRetry() = runBlocking {
        val submitted = mutableListOf<Pair<String,String>>()
        var attempts = 0
        val api=client { method,url,body,_ ->
            if(method=="POST") {
                val o=JsonParser.parseString(body).asJsonObject
                submitted.add(o["clientId"].asString to o["text"].asString)
                if(attempts++==0) throw IOException("synthetic connection loss")
                TransportResponse(200,receipt())
            } else TransportResponse(200,if(url.contains("view=inbox")) inbox() else thread())
        }
        val c=CommunicationController(api,"synthetic"); c.loadInbox(); c.open(id); c.editDraft("保留的草稿"); c.send()
        assertEquals("保留的草稿",c.state.value.draft)
        assertNotNull(c.state.value.pending)
        c.editDraft("不應替換待確認訊息")
        assertEquals("保留的草稿",c.state.value.draft)
        c.send()
        assertEquals(2,submitted.size); assertEquals(submitted[0],submitted[1])
        assertNull(c.state.value.pending); assertEquals("",c.state.value.draft)
    }
    @Test fun draftsAreScopedPerConversationAndErasedOnClose() = runBlocking {
        val api=client {_,url,_,_->TransportResponse(200,when {
            url.contains("view=inbox")->inbox(); url.contains(second)->thread(second); else->thread()
        }) }
        val c=CommunicationController(api,"synthetic")
        c.loadInbox(); c.open(id); c.editDraft("甲草稿"); c.back(); c.open(second)
        assertEquals("",c.state.value.draft)
        c.editDraft("乙草稿"); c.back(); c.open(id); assertEquals("甲草稿",c.state.value.draft)
        c.close(); assertNull(c.state.value.thread); assertTrue(c.state.value.inbox.isEmpty()); assertEquals("",c.state.value.draft)
    }
    @Test fun sessionChangedErasesPrivateState() = runBlocking {
        var changed=false
        val api=client {_,url,_,_->if(changed) TransportResponse(409,"{\"code\":\"SESSION_CHANGED\",\"requestId\":\"synthetic\"}") else TransportResponse(200,if(url.contains("view=inbox")) inbox() else thread()) }
        val c=CommunicationController(api,"synthetic"); c.loadInbox(); c.open(id); c.editDraft("敏感草稿")
        changed=true; c.refreshThread()
        assertTrue(c.state.value.sessionExpired); assertNull(c.state.value.thread); assertTrue(c.state.value.inbox.isEmpty()); assertEquals("",c.state.value.draft)
    }
    @Test fun navigationDiscardsLateResponse() = runBlocking {
        val entered=CountDownLatch(1); val release=CountDownLatch(1)
        val api=client {_,url,_,_->if(url.contains("view=inbox")) TransportResponse(200,inbox()) else {
            entered.countDown(); check(release.await(5,TimeUnit.SECONDS)); TransportResponse(200,thread())
        } }
        val c=CommunicationController(api,"synthetic"); c.loadInbox()
        val job=async(Dispatchers.Default) { c.open(id) }
        check(entered.await(5,TimeUnit.SECONDS)); c.back(); release.countDown(); job.await()
        assertNull(c.state.value.thread); assertFalse(c.state.value.busy)
    }
    @Test fun acknowledgedSendIsNotRetriedWhenRefreshFails() = runBlocking {
        var acknowledged=false
        val api=client { method,url,_,_->when {
            method=="POST" -> {acknowledged=true; TransportResponse(200,receipt())}
            acknowledged -> TransportResponse(503,"{}")
            else -> TransportResponse(200,if(url.contains("view=inbox")) inbox() else thread())
        } }
        val c=CommunicationController(api,"synthetic"); c.loadInbox(); c.open(id); c.editDraft("已送達"); c.send()
        assertNull(c.state.value.pending); assertEquals("",c.state.value.draft); assertNotNull(c.state.value.error)
    }
    @Test fun olderPagesMergeWithoutJumpingToLatest() = runBlocking {
        val api=client {_,url,_,_->TransportResponse(200,when {
            url.contains("view=inbox")->inbox()
            url.contains("before=21")->thread(items=(1L..20).map { message(it) })
            else -> thread(items=(21L..40).map { message(it) },before="21")
        }) }
        val c=CommunicationController(api,"synthetic"); c.loadInbox(); c.open(id)
        val scroll=c.state.value.scrollToLatest
        c.loadEarlier()
        assertEquals((1L..40).map{it.toString()},c.state.value.thread!!.items.map{it.seq})
        assertEquals(scroll,c.state.value.scrollToLatest); assertNull(c.state.value.thread!!.nextBefore)
    }

    @Test fun refreshBeyondOnePageKeepsCursorForMissingHistory() = runBlocking {
        val rows=(1L..25).associateWith { message(it) }
        var refreshed=false
        val api=client{_,url,_,_->TransportResponse(200,when{
            url.contains("view=inbox")->inbox()
            url.contains("before=6")->thread(items=(1L..5).map{rows.getValue(it)})
            refreshed->thread(items=(6L..25).map{rows.getValue(it)},before="6")
            else->thread(items=(1L..3).map{rows.getValue(it)})
        })}
        val c=CommunicationController(api,"synthetic");c.loadInbox();c.open(id)
        assertNull(c.state.value.thread!!.nextBefore)
        refreshed=true;c.refreshThread()
        assertEquals("6",c.state.value.thread!!.nextBefore)
        c.loadEarlier()
        assertEquals((1L..25).map{it.toString()},c.state.value.thread!!.items.map{it.seq})
        assertNull(c.state.value.thread!!.nextBefore)
    }

    @Test fun durableOutboxReopensAndKeepsTheOriginalId() = runBlocking {
        var snapshot:tw.pinuyumayan.sync.SyncJournalSnapshot?=null
        fun journal()=tw.pinuyumayan.sync.SyncJournal(persistence=object:tw.pinuyumayan.sync.SyncJournalPersistence {
            override fun load()=snapshot
            override fun save(value:tw.pinuyumayan.sync.SyncJournalSnapshot){snapshot=value}
        })
        var failSend=true
        val ids=mutableListOf<String>()
        val api=client {method,url,body,_->
            if(method=="POST") {
                ids.add(JsonParser.parseString(body).asJsonObject["clientId"].asString)
                if(failSend)throw IOException("synthetic loss")
                TransportResponse(200,receipt())
            } else TransportResponse(200,if(url.contains("view=inbox"))inbox() else thread())
        }
        val first=CommunicationController(api,"synthetic",CommunicationOutbox(journal()))
        first.loadInbox();first.open(id);first.editDraft("需保全的待確認訊息");first.send()
        assertEquals(1,snapshot!!.pending.size);first.close()
        failSend=false
        val reopened=CommunicationController(api,"synthetic",CommunicationOutbox(journal()))
        reopened.loadInbox();reopened.open(id)
        assertEquals("需保全的待確認訊息",reopened.state.value.draft)
        assertNotNull(reopened.state.value.pending)
        reopened.send()
        assertEquals(ids[0],ids[1]);assertTrue(snapshot!!.pending.isEmpty())
    }
    @Test fun storageFailurePreventsNetworkSend() = runBlocking {
        var sends=0
        val journal=tw.pinuyumayan.sync.SyncJournal(persistence=object:tw.pinuyumayan.sync.SyncJournalPersistence {
            override fun load():tw.pinuyumayan.sync.SyncJournalSnapshot?=null
            override fun save(value:tw.pinuyumayan.sync.SyncJournalSnapshot){throw IOException("synthetic disk failure")}
        })
        val api=client{method,url,_,_->if(method=="POST"){sends++;TransportResponse(200,receipt())}else TransportResponse(200,if(url.contains("view=inbox"))inbox() else thread())}
        val c=CommunicationController(api,"synthetic",CommunicationOutbox(journal))
        c.loadInbox();c.open(id);c.editDraft("儲存失敗不傳送");c.send()
        assertEquals(0,sends);assertEquals("儲存失敗不傳送",c.state.value.draft);assertNotNull(c.state.value.error)
    }

    @Test fun backDuringDurableEnqueuePreservesOriginalPendingId() = runBlocking {
        var snapshot:tw.pinuyumayan.sync.SyncJournalSnapshot?=null
        val entered=CountDownLatch(1);val release=CountDownLatch(1);var firstWrite=true
        val journal=tw.pinuyumayan.sync.SyncJournal(persistence=object:tw.pinuyumayan.sync.SyncJournalPersistence{
            override fun load()=snapshot
            override fun save(value:tw.pinuyumayan.sync.SyncJournalSnapshot){
                if(firstWrite){firstWrite=false;entered.countDown();check(release.await(5,TimeUnit.SECONDS))}
                snapshot=value
            }
        })
        val sentIds=mutableListOf<String>()
        val api=client{method,url,body,_->
            if(method=="POST"){
                sentIds.add(JsonParser.parseString(body).asJsonObject["clientId"].asString)
                TransportResponse(200,receipt())
            }else TransportResponse(200,if(url.contains("view=inbox"))inbox() else thread())
        }
        val c=CommunicationController(api,"synthetic",CommunicationOutbox(journal))
        c.loadInbox();c.open(id);c.editDraft("落盤期間返回的訊息")
        val writing=async(Dispatchers.Default){c.send()}
        check(entered.await(5,TimeUnit.SECONDS));c.back()
        val reopening=async(start=kotlinx.coroutines.CoroutineStart.UNDISPATCHED){c.open(id)}
        release.countDown();writing.await();reopening.await()
        val savedId=snapshot!!.pending.single().opId
        assertEquals(savedId,c.state.value.pending!!.clientId);assertTrue(sentIds.isEmpty())
        c.send()
        assertEquals(listOf(savedId),sentIds);assertNull(c.state.value.pending);assertTrue(snapshot!!.pending.isEmpty())
    }

    @Test fun queuedNavigationCannotReopenAfterBack() = runBlocking {
        val entered=CountDownLatch(1);val release=CountDownLatch(1);var reads=0
        val api=client {_,url,_,_->if(url.contains("view=inbox"))TransportResponse(200,inbox())else{
            reads++;entered.countDown();check(release.await(5,TimeUnit.SECONDS));TransportResponse(200,thread())
        }}
        val c=CommunicationController(api,"synthetic");c.loadInbox()
        val first=async(Dispatchers.Default){c.open(id)}
        check(entered.await(5,TimeUnit.SECONDS))
        val queued=async(start=kotlinx.coroutines.CoroutineStart.UNDISPATCHED){c.open(second)}
        c.back();release.countDown();first.await();queued.await()
        assertEquals(1,reads);assertNull(c.state.value.thread)
    }

    @Test fun readIsLimitedToRenderedMessages() = runBlocking {
        var sent=""
        val api=client { method,url,body,_->if(method=="POST") {
            sent=JsonParser.parseString(body).asJsonObject["through"].asString
            TransportResponse(200,receipt("read",id,null))
        } else TransportResponse(200,if(url.contains("view=inbox")) inbox() else thread()) }
        val c=CommunicationController(api,"synthetic"); c.loadInbox(); c.open(id); c.markRead("1"); assertEquals("1",sent)
        assertThrows(IllegalArgumentException::class.java) { runBlocking { c.markRead("99") } }
        Unit
    }
}
