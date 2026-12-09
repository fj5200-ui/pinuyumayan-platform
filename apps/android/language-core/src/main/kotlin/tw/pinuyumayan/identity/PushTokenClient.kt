package tw.pinuyumayan.identity

import com.google.gson.JsonObject
import com.google.gson.JsonParser
import com.google.gson.JsonElement
import java.time.Instant
import java.time.format.DateTimeFormatterBuilder

/** eng-29-06 推播權杖回應傳輸（JVM 測試注入假傳輸；真實裝置接 HttpsURLConnection）。 */
data class PushHttpResponse(val status: Int, val body: String, val retryAfterMs: Long? = null)

/** eng-29-06 已註冊裝置（伺服器端僅回 token 雜湊，原文不落存）。 */
data class PushDevice(val platform: String, val label: String?, val tokenHash: String, val registeredAt: String, val lastSeenAt: String?)

/** eng-29-06 推播權杖註冊/清單/撤銷客戶端（對齊 Z1 eng-17-01 契約）：
 *  POST /member/notifications/push {token,platform,label?} → {schemaVersion:"1.1.0",generation,registered}
 *  GET  /member/notifications/push → {schemaVersion,generation,devices:[{platform,label,tokenHash,registeredAt,lastSeenAt}]}
 *  DELETE /member/notifications/push {token} → {schemaVersion,generation,revoked}
 *  權杖 100..4096 字符、label 1..40 無控制字符；schemaVersion/generation 不符一律拒收（不部分採信）。
 *  401 = 權杖失效（不重試）；429 = 限速（回 Retry-After）；5xx = 指數退避至上限。 */
class PushTokenClient(
    private val send: (method: String, path: String, body: String?, token: String) -> PushHttpResponse,
    private val generation: String,
    private val backoffBaseMs: Long = 500L,
    private val maxAttempts: Int = 4,
    private val sleeper: (Long) -> Unit = { Thread.sleep(it) },
) {
    init {
        require(generation.isNotBlank()) { "generation required" }
        require(backoffBaseMs > 0) { "backoff must be positive" }
        require(maxAttempts in 1..8) { "attempts out of range" }
    }

    sealed interface Outcome
    data class Registered(val registered: Int) : Outcome
    data class DeviceList(val devices: List<PushDevice>) : Outcome
    data class Revoked(val revoked: Int) : Outcome
    object TokenExpired : Outcome
    data class RateLimited(val retryAfterMs: Long) : Outcome
    data class ServerUnavailable(val attempts: Int) : Outcome
    data class Malformed(val reason: String) : Outcome

    companion object {
        const val SCHEMA_VERSION = "1.1.0"
        const val PLATFORM_ANDROID = "android"
        fun validToken(t: String) = t.length in 100..4096 && t.none { it.code in 0x00..0x1f || it.code == 0x7f }
        fun validLabel(l: String) = l.length in 1..40 && l == l.trim() && l.none { it.code in 0x00..0x1f || it.code == 0x7f || it.code in 0x202a..0x202e || it.code in 0x2066..0x2069 }
    }

    private fun exact(o: JsonObject, vararg fields: String) = o.keySet() == fields.toSet()
    private fun string(v: JsonElement?): String? =
        v?.takeIf { it.isJsonPrimitive && it.asJsonPrimitive.isString }?.asString
    private fun count(v: JsonElement?): Int? = try {
        v?.takeIf { it.isJsonPrimitive && it.asJsonPrimitive.isNumber }
            ?.asBigDecimal?.intValueExact()?.takeIf { it in 0..8 }
    } catch (_: ArithmeticException) { null } catch (_: NumberFormatException) { null }
    private fun iso(v: String?): Boolean {
        if (v == null || !Regex("^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}\\.[0-9]{3}Z$").matches(v)) return false
        return try { DateTimeFormatterBuilder().appendInstant(3).toFormatter().format(Instant.parse(v)) == v }
        catch (_: java.time.DateTimeException) { false }
    }

    fun register(token: String, label: String? = null, auth: String): Outcome {
        if (!validToken(token)) return Malformed("token length out of contract range")
        if (label != null && !validLabel(label)) return Malformed("label out of contract range")
        val body = JsonObject().apply {
            addProperty("token", token)
            addProperty("platform", PLATFORM_ANDROID)
            if (label != null) addProperty("label", label)
        }.toString()
        return exchange("POST", "/member/notifications/push", body, auth) { o ->
            if (!exact(o, "schemaVersion", "generation", "registered")) return@exchange Malformed("receipt fields")
            val registered = count(o.get("registered")) ?: return@exchange Malformed("invalid registered count")
            Registered(registered)
        }
    }

    fun list(auth: String): Outcome {
        return exchange("GET", "/member/notifications/push", null, auth) { o ->
            if (!exact(o, "schemaVersion", "generation", "devices")) return@exchange Malformed("device list fields")
            val arr = o.get("devices")?.takeIf { it.isJsonArray }?.asJsonArray ?: return@exchange Malformed("devices missing")
            if (arr.size() > 8) return@exchange Malformed("devices over active cap")
            val devices = ArrayList<PushDevice>(arr.size())
            for (e in arr) {
                if (!e.isJsonObject) return@exchange Malformed("device not object")
                val d = e.asJsonObject
                if (!exact(d, "platform", "label", "tokenHash", "registeredAt", "lastSeenAt")) return@exchange Malformed("device fields")
                val platform = string(d.get("platform")) ?: return@exchange Malformed("platform missing")
                if (platform !in setOf("android", "ios", "web")) return@exchange Malformed("unknown platform")
                val tokenHash = string(d.get("tokenHash")) ?: return@exchange Malformed("tokenHash missing")
                if (!Regex("^[a-f0-9]{16}$").matches(tokenHash)) return@exchange Malformed("tokenHash shape invalid")
                val registeredAt = string(d.get("registeredAt")) ?: return@exchange Malformed("registeredAt missing")
                if (!iso(registeredAt)) return@exchange Malformed("registeredAt invalid")
                val label = string(d.get("label"))
                if (!d.get("label").isJsonNull && (label == null || label.length !in 1..40)) return@exchange Malformed("label invalid")
                val lastSeenAt = string(d.get("lastSeenAt"))
                if (!d.get("lastSeenAt").isJsonNull && !iso(lastSeenAt)) return@exchange Malformed("lastSeenAt invalid")
                devices.add(PushDevice(platform, label, tokenHash, registeredAt, lastSeenAt))
            }
            DeviceList(devices)
        }
    }

    fun revoke(token: String, auth: String): Outcome {
        if (!validToken(token)) return Malformed("token length out of contract range")
        val body = JsonObject().apply { addProperty("token", token) }.toString()
        return exchange("DELETE", "/member/notifications/push", body, auth) { o ->
            if (!exact(o, "schemaVersion", "generation", "revoked")) return@exchange Malformed("receipt fields")
            val revoked = count(o.get("revoked")) ?: return@exchange Malformed("invalid revoked count")
            Revoked(revoked)
        }
    }

    private inline fun exchange(method: String, path: String, body: String?, auth: String, parseOk: (JsonObject) -> Outcome): Outcome {
        require(auth.isNotBlank()) { "auth token required" }
        var attempts = 0
        while (true) {
            val res = send(method, path, body, auth)
            when {
                res.status == 200 -> {
                    val o = try { JsonParser.parseString(res.body).takeIf { it.isJsonObject }?.asJsonObject } catch (_: Exception) { null }
                        ?: return Malformed("body not object")
                    if (string(o.get("schemaVersion")) != SCHEMA_VERSION) return Malformed("schemaVersion mismatch")
                    if (string(o.get("generation")) != generation) return Malformed("generation mismatch")
                    return parseOk(o)
                }
                res.status == 401 -> return TokenExpired
                res.status == 429 -> return RateLimited(res.retryAfterMs ?: backoffBaseMs)
                res.status in 500..599 -> {
                    attempts += 1
                    if (attempts >= maxAttempts) return ServerUnavailable(attempts)
                    sleeper(backoffBaseMs * (1L shl (attempts - 1)))
                }
                else -> return Malformed("unexpected status " + res.status)
            }
        }
    }
}
