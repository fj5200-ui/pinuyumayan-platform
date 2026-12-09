package tw.pinuyumayan.communication

import com.google.gson.JsonObject
import com.google.gson.JsonParser
import tw.pinuyumayan.sync.SyncJournal
import tw.pinuyumayan.sync.SyncOp

/**
 * Uses the existing encrypted, account-scoped journal. The Android host opens
 * AndroidSyncJournalStore on its I/O worker with a verified issuer/account scope
 * prefixed by "communication-v1:"; no bearer token is used as a storage key.
 */
class CommunicationOutbox(private val journal: SyncJournal) {
    fun pending(): Map<String,PendingDirectMessage> = storage {
        val restored=linkedMapOf<String,PendingDirectMessage>()
        journal.replay(512).forEach { op ->
            require(op.kind=="dm.send")
            val body=JsonParser.parseString(op.payloadJson).asJsonObject
            require(body.keySet()==setOf("conversationId","clientId","text"))
            fun string(key:String):String {
                val value=body[key];require(value.isJsonPrimitive && value.asJsonPrimitive.isString)
                return value.asString
            }
            val id=string("conversationId");val clientId=string("clientId");val text=string("text")
            require(CommunicationContract.isUuid(id) && CommunicationContract.isUuid(clientId) && op.opId==clientId &&
                CommunicationContract.isMessageText(text) && !restored.containsKey(id))
            restored[id]=PendingDirectMessage(clientId,text)
        }
        restored
    }
    fun enqueue(id:String,message:PendingDirectMessage) = storage {
        require(CommunicationContract.isUuid(id) && CommunicationContract.isUuid(message.clientId) &&
            CommunicationContract.isMessageText(message.text))
        val existing=pending()[id]
        if(existing!=null) {
            require(existing==message)
        } else {
            check(journal.lastSeq()<Long.MAX_VALUE)
            val payload=JsonObject().apply {
                addProperty("conversationId",id);addProperty("clientId",message.clientId);addProperty("text",message.text)
            }.toString()
            check(journal.push(SyncOp(message.clientId,"dm.send",journal.lastSeq()+1,System.currentTimeMillis(),payload)))
        }
    }
    fun acknowledge(clientId:String) = storage {
        require(CommunicationContract.isUuid(clientId))
        journal.ack(listOf(clientId))
    }
    private inline fun <T> storage(block:()->T):T = try {block()}
    catch(failure:CommunicationFailure){throw failure}
    catch(_:Exception){throw CommunicationFailure("LOCAL_STORAGE_UNAVAILABLE")}
}
