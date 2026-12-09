package tw.pinuyumayan.app

import com.google.gson.JsonObject
import com.google.gson.JsonParser
import tw.pinuyumayan.identity.HttpTransport
import tw.pinuyumayan.identity.IdentityContract
import tw.pinuyumayan.identity.TransportResponse
import java.io.ByteArrayOutputStream
import java.io.IOException
import java.net.CookieHandler
import java.net.URI
import java.nio.ByteBuffer
import java.nio.charset.CodingErrorAction
import java.time.Instant
import javax.net.ssl.HttpsURLConnection

class NativeAuthFailure(val code: String, val status: Int = 0) : Exception(code)

interface NativeIdentityService {
    fun login(identifier: String, password: String, otp: String?, now: Long): NativeSession
    fun verify(session: NativeSession, now: Long): NativeSession
    /** A 401 is already revoked/expired and is a successful local logout. */
    fun logout(session: NativeSession)
}

object NativeIdentityContract {
    const val GENERATION = "rebuild-20261206-1820"
    const val PATH = "/api/v1/native/identity"
    private val identifier = Regex("^[a-z0-9][a-z0-9._+-]{0,63}@[a-z0-9.-]+\\.[a-z]{2,}$", RegexOption.IGNORE_CASE)
    fun validLogin(id: String, password: String, otp: String?) =
        id.length <= 120 && identifier.matches(id) && password.length in 12..128 &&
            (otp == null || Regex("[0-9]{6}").matches(otp))
    fun endpoint(url: String): URI {
        val uri = URI(url)
        require(uri.scheme == "https" && uri.host == HostLinks.apiOrigin.host &&
            uri.rawAuthority == HostLinks.apiOrigin.rawAuthority &&
            uri.rawQuery == null && uri.rawFragment == null && uri.rawUserInfo == null &&
            uri.rawPath in setOf("$PATH/login", "$PATH/me", "$PATH/logout"))
        return uri
    }
}

/** Release transport uses the platform trust store and fixed origin, never browser cookies.
 * Requests and replies are bounded; redirects cannot move credentials to a different host. */
class NativeIdentityHttpsTransport : HttpTransport {
    override fun execute(method: String, url: String, body: String?, headers: Map<String,String>): TransportResponse {
        val uri = NativeIdentityContract.endpoint(url)
        require(method == if (uri.rawPath.endsWith("/me")) "GET" else "POST")
        // Do not let an SDK-installed process CookieHandler silently add Web credentials.
        if (CookieHandler.getDefault() != null) throw IOException("ambient cookie handler")
        require(headers.keys.all { it.lowercase() in
            setOf("accept","cache-control","content-type","x-pinu-generation","authorization") })
        val conn = uri.toURL().openConnection() as HttpsURLConnection
        try {
            conn.requestMethod = method
            conn.connectTimeout = 10_000; conn.readTimeout = 20_000
            conn.instanceFollowRedirects = false; conn.useCaches = false
            headers.forEach { (k,v) -> conn.setRequestProperty(k,v) }
            if (body != null) {
                val bytes = body.toByteArray(Charsets.UTF_8)
                require(method == "POST" && bytes.size <= 4096)
                conn.doOutput = true; conn.setFixedLengthStreamingMode(bytes.size)
                conn.outputStream.use { it.write(bytes) }
            }
            val status = conn.responseCode
            val limit = 16_384
            if (conn.contentLengthLong > limit) throw IOException("oversize identity response")
            if (status == 200 && conn.contentType?.substringBefore(';')?.trim()?.lowercase() != "application/json")
                throw IOException("invalid identity content type")
            val out = ByteArrayOutputStream()
            (if (status in 200..299) conn.inputStream else conn.errorStream)?.use { stream ->
                val buffer = ByteArray(4096)
                while (true) {
                    val count = stream.read(buffer)
                    if (count < 0) break
                    if (out.size() + count > limit) throw IOException("oversize identity response")
                    out.write(buffer,0,count)
                }
            }
            val text = Charsets.UTF_8.newDecoder().onMalformedInput(CodingErrorAction.REPORT)
                .onUnmappableCharacter(CodingErrorAction.REPORT)
                .decode(ByteBuffer.wrap(out.toByteArray())).toString()
            return TransportResponse(status,text)
        } finally { conn.disconnect() }
    }
}

class NativeIdentityClient(
    private val transport: HttpTransport = NativeIdentityHttpsTransport(),
    private val receiptClock: () -> Long = { System.currentTimeMillis() / 1000 },
) : NativeIdentityService {
    private fun execute(path: String, method: String, body: JsonObject? = null, token: String? = null): TransportResponse {
        val headers = linkedMapOf("accept" to "application/json", "cache-control" to "no-store",
            "x-pinu-generation" to NativeIdentityContract.GENERATION)
        if (body != null) headers["content-type"] = "application/json"
        if (token != null) {
            require(IdentityContract.isToken(token))
            headers["authorization"] = "Bearer $token"
        }
        return try { transport.execute(method,HostLinks.apiOrigin.toString() + NativeIdentityContract.PATH + path,body?.toString(),headers) }
        catch (_: IOException) { throw NativeAuthFailure("NETWORK_UNAVAILABLE") }
    }
    private fun successful(reply: TransportResponse, login: Boolean = false): String {
        if (reply.status != 200) throw NativeAuthFailure(when (reply.status) {
            400 -> "INVALID_INPUT"
            401 -> if (login) "INVALID_CREDENTIALS" else "AUTH_REQUIRED"
            403 -> "FORBIDDEN"
            409 -> "GENERATION_MISMATCH"
            429 -> "TRY_LATER"
            else -> if (reply.status >= 500 || reply.status == 404) "AUTH_UNAVAILABLE" else "INVALID_RESPONSE"
        },reply.status)
        val text = reply.body ?: throw NativeAuthFailure("INVALID_RESPONSE")
        if (text.toByteArray(Charsets.UTF_8).size > 16_384) throw NativeAuthFailure("INVALID_RESPONSE")
        return text
    }
    private fun JsonObject.string(key: String): String {
        val value = get(key)
        require(value != null && value.isJsonPrimitive && value.asJsonPrimitive.isString)
        return value.asString
    }
    private fun parse(text: String, now: Long, bearer: String? = null): NativeSession = try {
        val obj = JsonParser.parseString(text).asJsonObject
        val expected = setOf("schemaVersion","generation","identity","sessionId") + if (bearer == null) setOf("token") else emptySet()
        require(obj.keySet() == expected && obj.string("schemaVersion") == "1.0.0" &&
            obj.string("generation") == NativeIdentityContract.GENERATION)
        val identity = obj.getAsJsonObject("identity")
        require(identity.keySet() == setOf("id","displayName","level","grants","expiresAt","validationOnly"))
        val validation = identity.get("validationOnly")
        require(validation.isJsonPrimitive && validation.asJsonPrimitive.isBoolean && validation.asBoolean)
        val name = identity.string("displayName")
        require(name.length in 1..80 && name.none { it < ' ' || it == '\u007f' })
        val level = identity.string("level")
        require(level in setOf("password","totp","passkey"))
        val grants = identity.getAsJsonArray("grants")
        require(grants.size() in 1..16)
        var member = false
        for (grant in grants) {
            val g = grant.asJsonObject
            require(g.keySet() == setOf("role","scope"))
            val role = g.string("role"); val scope = g.string("scope")
            val isMember = role == "member" && scope == "self"
            member = member || isMember
            require(isMember || role in setOf("content-editor","content-reviewer","content-publisher") &&
                scope in setOf("home","news","events","knowledge") ||
                role == "content-reviewer" && scope == "social" ||
                role == "system-operator" && scope == "system" ||
                role == "support-agent" && scope == "support")
        }
        require(member)
        NativeSession(identity.string("id"), obj.string("sessionId"), bearer ?: obj.string("token"),
            Instant.parse(identity.string("expiresAt")).epochSecond, now,
            displayName = name, level = level, validationOnly = true)
    } catch (e: NativeAuthFailure) { throw e }
    catch (_: Exception) { throw NativeAuthFailure("INVALID_RESPONSE") }

    override fun login(identifier: String, password: String, otp: String?, now: Long): NativeSession {
        require(NativeIdentityContract.validLogin(identifier,password,otp))
        val body = JsonObject().apply {
            addProperty("identifier",identifier); addProperty("password",password)
            if (otp != null) addProperty("otp",otp)
        }
        val text=successful(execute("/login","POST",body),true)
        val receivedAt=receiptClock()
        if (receivedAt<now) throw NativeAuthFailure("AUTH_REQUIRED",401)
        return parse(text,receivedAt)
    }
    override fun verify(session: NativeSession, now: Long): NativeSession {
        if (!session.validAt(now)) throw NativeAuthFailure("AUTH_REQUIRED",401)
        val text=successful(execute("/me","GET",token=session.bearer))
        val receivedAt=receiptClock()
        if (receivedAt<now || !session.validAt(receivedAt)) throw NativeAuthFailure("AUTH_REQUIRED",401)
        val checked=parse(text,receivedAt,session.bearer)
        if (checked.accountId != session.accountId || checked.sessionKey != session.sessionKey ||
            checked.expiresAtEpochSec != session.expiresAtEpochSec || checked.level != session.level)
            throw NativeAuthFailure("SESSION_CHANGED",401)
        return checked
    }
    override fun logout(session: NativeSession) {
        val response = execute("/logout","POST",JsonObject(),session.bearer)
        if (response.status == 401) return
        val text = successful(response)
        try {
            val obj = JsonParser.parseString(text).asJsonObject
            require(obj.keySet() == setOf("ok") && obj["ok"].isJsonPrimitive &&
                obj["ok"].asJsonPrimitive.isBoolean && obj["ok"].asBoolean)
        } catch (_: Exception) { throw NativeAuthFailure("INVALID_RESPONSE") }
    }
}
