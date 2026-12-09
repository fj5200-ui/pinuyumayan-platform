package tw.pinuyumayan.communication

import com.google.gson.JsonElement
import com.google.gson.JsonObject
import com.google.gson.JsonParser
import java.time.Instant

data class Conversation(
    val id: String, val peer: String, val state: String, val direction: String,
    val updatedAt: String, val unread: Int, val canSend: Boolean, val blockedBySelf: Boolean,
)
data class DirectMessage(
    val seq: String, val clientId: String, val own: Boolean, val text: String,
    val sentAt: String, val status: String?,
)
data class CommunicationInbox(val context: String, val items: List<Conversation>, val nextCursor: String?)
data class CommunicationThread(val context: String, val conversation: Conversation, val items: List<DirectMessage>, val nextBefore: String?)
data class CommunicationReceipt(val changed: Boolean, val conversationId: String?, val messageSeq: String?)

/** Mirrors the existing communication.ts contract; no second messaging protocol or database. */
object CommunicationContract {
    const val PATH = "/api/v1/native/member/communication"
    const val GENERATION = "rebuild-20261206-1820"
    private val UUID = Regex("^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$", RegexOption.IGNORE_CASE)
    private val CONTEXT = Regex("^[a-f0-9]{64}$")
    private val ISO = Regex("^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}\\.\\d{3}Z$")
    private val SEQ = Regex("^[1-9]\\d{0,18}$")
    private val RESERVED = setOf("admin","administrator","root","system","support","platform","official","pinuyumayan","member","login","account","cms","api","null","undefined")
    fun isUuid(value: String) = UUID.matches(value)
    fun isHandle(value: String) = Regex("^[a-z][a-z0-9-]{1,30}[a-z0-9]$").matches(value) && "--" !in value && value !in RESERVED
    fun isSearch(value: String) = value.isEmpty() || Regex("^[a-z0-9-]{1,32}$").matches(value)
    fun isSeq(value: String) = SEQ.matches(value) && value.toLongOrNull() != null
    fun isContext(value: String) = CONTEXT.matches(value)
    fun isMessageText(value: String) = value.length in 1..2000 && value == value.trim() &&
        value.none { it.code in 0..9 || it.code in 11..31 || it.code == 127 || it.code in 0x202a..0x202e || it.code in 0x2066..0x2069 }
    fun isIso(value: String): Boolean = ISO.matches(value) && runCatching {
        java.time.format.DateTimeFormatterBuilder().appendInstant(3).toFormatter().format(Instant.parse(value)) == value
    }.getOrDefault(false)
    fun isCursor(value: String) = value.length == 61 && value.split('~').let { it.size == 2 && isIso(it[0]) && isUuid(it[1]) }

    private fun obj(value: JsonElement): JsonObject { require(value.isJsonObject); return value.asJsonObject }
    private fun exact(value: JsonObject, vararg keys: String) { require(value.keySet() == keys.toSet()) }
    private fun text(value: JsonElement): String { require(value.isJsonPrimitive && value.asJsonPrimitive.isString); return value.asString }
    private fun bool(value: JsonElement): Boolean { require(value.isJsonPrimitive && value.asJsonPrimitive.isBoolean); return value.asBoolean }
    private fun int(value: JsonElement): Int {
        require(value.isJsonPrimitive && value.asJsonPrimitive.isNumber)
        val result = value.asBigDecimal.intValueExact()
        require(result >= 0)
        return result
    }
    private fun nullableText(value: JsonElement): String? = if (value.isJsonNull) null else text(value)
    private fun base(body: String, view: String, expectedContext: String?): JsonObject {
        require(body.length <= 512_000)
        val root = obj(JsonParser.parseString(body))
        exact(root, "schemaVersion", "generation", "scope", "context", "view", "data")
        require(text(root["schemaVersion"]) == "1.0.0" && text(root["generation"]) == GENERATION && text(root["scope"]) == "self")
        require(text(root["view"]) == view && isContext(text(root["context"])))
        if (expectedContext != null && text(root["context"]) != expectedContext) throw CommunicationFailure("SESSION_CHANGED", 409)
        return root
    }
    private fun conversation(value: JsonElement): Conversation {
        val o = obj(value)
        exact(o, "id", "peer", "state", "direction", "updatedAt", "unread", "canSend", "blockedBySelf")
        val c = Conversation(text(o["id"]),text(o["peer"]),text(o["state"]),text(o["direction"]),
            text(o["updatedAt"]),int(o["unread"]),bool(o["canSend"]),bool(o["blockedBySelf"]))
        require(isUuid(c.id) && isHandle(c.peer) && c.state in setOf("pending","active","declined","closed") &&
            c.direction in setOf("incoming","outgoing") && isIso(c.updatedAt) &&
            (!c.canSend || c.state == "active" && !c.blockedBySelf))
        return c
    }
    private fun message(value: JsonElement): DirectMessage {
        val o = obj(value)
        exact(o, "seq", "clientId", "own", "text", "sentAt", "status")
        val m = DirectMessage(text(o["seq"]),text(o["clientId"]),bool(o["own"]),text(o["text"]),text(o["sentAt"]),nullableText(o["status"]))
        require(isSeq(m.seq) && isUuid(m.clientId) && isMessageText(m.text) && isIso(m.sentAt) &&
            (if (m.own) m.status in setOf("saved","read") else m.status == null))
        return m
    }
    fun inbox(body: String, filter: String, query: String, limit: Int, cursor: String?, expectedContext: String?): CommunicationInbox {
        val root = base(body,"inbox",expectedContext)
        val data = obj(root["data"]); exact(data,"items","nextCursor")
        require(data["items"].isJsonArray)
        val items = data["items"].asJsonArray.map(::conversation)
        val next = nullableText(data["nextCursor"])
        require(items.size <= limit && items.map { it.id }.toSet().size == items.size)
        require(next == null || isCursor(next))
        var previous: String? = null
        for (item in items) {
            val key = item.updatedAt + "~" + item.id
            require((previous == null || previous > key) && (cursor == null || key < cursor))
            require(query.isEmpty() || item.peer.contains(query))
            require(filter != "unread" || item.unread > 0)
            require(filter != "requests" || item.state == "pending" && item.direction == "incoming")
            previous = key
        }
        require(next == null || items.size == limit && next == previous)
        return CommunicationInbox(text(root["context"]), items, next)
    }
    fun thread(body: String, id: String, limit: Int, before: String?, expectedContext: String?): CommunicationThread {
        val root = base(body,"thread",expectedContext)
        val data = obj(root["data"]); exact(data,"conversation","items","nextBefore")
        val c = conversation(data["conversation"]); require(c.id == id)
        require(data["items"].isJsonArray)
        val items = data["items"].asJsonArray.map(::message)
        val next = nullableText(data["nextBefore"])
        require(items.size <= limit && items.map { it.clientId }.toSet().size == items.size)
        require(next == null || isSeq(next))
        var previous = 0L
        for (item in items) {
            val seq = item.seq.toLong()
            require(seq > previous && (before == null || seq < before.toLong()))
            previous = seq
        }
        require(next == null || items.size == limit && next == items.first().seq)
        return CommunicationThread(text(root["context"]), c, items, next)
    }
    fun receipt(body: String, context: String, action: String, id: String?): CommunicationReceipt {
        require(body.length <= 16_384)
        val root = obj(JsonParser.parseString(body))
        exact(root,"schemaVersion","generation","scope","context","action","changed","conversationId","messageSeq")
        require(text(root["schemaVersion"]) == "1.0.0" && text(root["generation"]) == GENERATION && text(root["scope"]) == "self")
        if (text(root["context"]) != context) throw CommunicationFailure("SESSION_CHANGED",409)
        require(text(root["action"]) == action)
        val changed = bool(root["changed"])
        val cid = nullableText(root["conversationId"]); val seq = nullableText(root["messageSeq"])
        require(if (action in setOf("preferences","relationship")) cid == null else cid != null && isUuid(cid) && (id == null || cid == id))
        require(if (action == "send") seq != null && isSeq(seq) else seq == null)
        return CommunicationReceipt(changed,cid,seq)
    }
}

/** Error codes only: do not include tokens, private response bodies, message text or URLs. */
class CommunicationFailure(val code: String, val status: Int? = null) : Exception(code)
