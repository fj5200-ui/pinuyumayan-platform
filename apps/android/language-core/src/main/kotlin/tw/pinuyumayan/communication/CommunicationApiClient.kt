package tw.pinuyumayan.communication

import com.google.gson.JsonObject
import tw.pinuyumayan.identity.HttpTransport
import tw.pinuyumayan.network.PublicApiOrigins
import java.net.URI
import java.net.URLEncoder
import java.io.IOException

/** Uses the existing member communication route and standard certificate validation. */
class CommunicationApiClient(
    origin: String = "https://api.pinuyumayan.tw",
    private val transport: HttpTransport = CommunicationHttpsTransport(),
) {
    private val base = PublicApiOrigins.release(URI(origin)).toString().trimEnd('/') + CommunicationContract.PATH
    private fun query(values: Map<String,String?>) = values.filterValues { it != null }.entries.joinToString("&") {
        URLEncoder.encode(it.key,"UTF-8") + "=" + URLEncoder.encode(it.value!!,"UTF-8")
    }
    private fun execute(method: String, token: String, path: String = "", body: JsonObject? = null): String {
        require(token.isNotBlank() && '\r' !in token && '\n' !in token)
        val headers = mutableMapOf("accept" to "application/json", "cache-control" to "no-store",
            "authorization" to "Bearer $token", "x-pinu-generation" to CommunicationContract.GENERATION)
        if (body != null) headers["content-type"] = "application/json"
        val reply = try { transport.execute(method,base + path,body?.toString(),headers) }
        catch (_: IOException) { throw CommunicationFailure("NETWORK_UNAVAILABLE") }
        when (reply.status) {
            200 -> return reply.body ?: throw CommunicationFailure("INVALID_RESPONSE")
            401 -> throw CommunicationFailure("AUTH_REQUIRED",401)
            403 -> throw CommunicationFailure("FORBIDDEN",403)
            404 -> throw CommunicationFailure("COMMUNICATION_UNAVAILABLE",404)
            409 -> {
                val sessionChanged = runCatching {
                    com.google.gson.JsonParser.parseString(reply.body ?: "").asJsonObject["code"]?.asString == "SESSION_CHANGED"
                }.getOrDefault(false)
                throw CommunicationFailure(if (sessionChanged) "SESSION_CHANGED" else "COMMUNICATION_CONFLICT",409)
            }
            429 -> throw CommunicationFailure("TRY_LATER",429)
            else -> throw CommunicationFailure(if (reply.status >= 500) "COMMUNICATION_UNAVAILABLE" else "INVALID_INPUT",reply.status)
        }
    }
    private fun <T> parse(block: () -> T): T = try { block() }
    catch (e: CommunicationFailure) { throw e }
    catch (_: Exception) { throw CommunicationFailure("INVALID_RESPONSE") }

    fun inbox(token: String, filter: String = "all", search: String = "", cursor: String? = null, limit: Int = 20, context: String? = null): CommunicationInbox {
        require(filter in setOf("all","requests","unread") && CommunicationContract.isSearch(search) && limit in 1..30)
        require(cursor == null || CommunicationContract.isCursor(cursor))
        val json = execute("GET",token,"?" + query(linkedMapOf("view" to "inbox","filter" to filter,"limit" to limit.toString(),"cursor" to cursor,"q" to search.takeIf { it.isNotEmpty() })))
        return parse { CommunicationContract.inbox(json,filter,search,limit,cursor,context) }
    }
    fun thread(token: String, id: String, before: String? = null, limit: Int = 20, context: String? = null): CommunicationThread {
        require(CommunicationContract.isUuid(id) && limit in 1..30 && (before == null || CommunicationContract.isSeq(before)))
        val json = execute("GET",token,"?" + query(linkedMapOf("view" to "thread","id" to id,"limit" to limit.toString(),"before" to before)))
        return parse { CommunicationContract.thread(json,id,limit,before,context) }
    }
    private fun mutate(token: String, context: String, action: String, fields: Map<String,Any>): CommunicationReceipt {
        require(CommunicationContract.isContext(context))
        val obj = JsonObject().apply {
            addProperty("context",context); addProperty("action",action)
            fields.forEach { (key,value) -> when (value) {
                is String -> addProperty(key,value)
                is Boolean -> addProperty(key,value)
                else -> error("unsupported mutation field")
            } }
        }
        return parse { CommunicationContract.receipt(execute("POST",token,body=obj),context,action,fields["id"] as? String) }
    }
    fun start(token: String, context: String, handle: String): CommunicationReceipt {
        require(CommunicationContract.isHandle(handle))
        return mutate(token,context,"start",mapOf("handle" to handle))
    }
    fun decide(token: String, context: String, id: String, accept: Boolean): CommunicationReceipt {
        require(CommunicationContract.isUuid(id))
        return mutate(token,context,"decide",mapOf("id" to id,"accept" to accept))
    }
    fun send(token: String, context: String, id: String, clientId: String, text: String): CommunicationReceipt {
        require(CommunicationContract.isUuid(id) && CommunicationContract.isUuid(clientId) && CommunicationContract.isMessageText(text))
        return mutate(token,context,"send",mapOf("id" to id,"clientId" to clientId,"text" to text))
    }
    fun read(token: String, context: String, id: String, through: String): CommunicationReceipt {
        require(CommunicationContract.isUuid(id) && CommunicationContract.isSeq(through))
        return mutate(token,context,"read",mapOf("id" to id,"through" to through))
    }
    fun relationship(token: String, context: String, handle: String, operation: String): CommunicationReceipt {
        require(CommunicationContract.isHandle(handle) && operation in setOf("follow","unfollow","block","unblock"))
        return mutate(token,context,"relationship",mapOf("handle" to handle,"operation" to operation))
    }
}
