package tw.pinuyumayan.network

import com.google.gson.JsonArray
import com.google.gson.JsonObject
import com.google.gson.JsonParser
import java.io.File
import java.net.URI
import kotlinx.coroutines.runBlocking
import org.junit.Assert.*
import org.junit.Assume.assumeTrue
import org.junit.Test
import tw.pinuyumayan.language.DictionaryQuery
import tw.pinuyumayan.language.PublicDictionaryParser
import tw.pinuyumayan.search.*

/** Explicit network diagnostic; skipped by ordinary unit runs. This JVM run is not an Android device test. */
class LivePublicApiProbeTest {
    @Test fun observeConfiguredRealEndpoints() = runBlocking {
        assumeTrue(System.getenv("PINU_NATIVE_LIVE_PROBE") == "1")
        val expectReady = System.getenv("PINU_NATIVE_LIVE_EXPECT_READY") == "1"
        val file = requireNotNull(System.getenv("PINU_NATIVE_LIVE_REPORT"))
        val observations = JsonArray()
        suspend fun search(label: String, origin: String, transport: SearchTransport, query: SearchQuery, strict: Boolean) {
            val item = JsonObject().apply { addProperty("target", label); addProperty("origin", origin); addProperty("path", query.path()) }
            try {
                val response = transport.get(query.path())
                item.addProperty("httpStatus", response.status); item.addProperty("contentType", response.mime)
                if (response.status == 200) {
                    val parsed = PublicSearchParser.parse(response.body, query)
                    item.addProperty("contractAccepted", true); item.addProperty("schemaVersion", parsed.schemaVersion)
                    item.addProperty("scope", "public"); item.addProperty("total", parsed.total); item.addProperty("facetCount", parsed.facets.size)
                    if (strict) assertEquals("1.1.0", parsed.schemaVersion)
                } else {
                    item.addProperty("contractAccepted", false)
                    runCatching { JsonParser.parseString(response.body).asJsonObject }.getOrNull()?.let { body ->
                        for (key in listOf("code", "error_code", "error_name", "cloudflare_error"))
                            body[key]?.takeIf { it.isJsonPrimitive }?.let { item.add(key, it) }
                    }
                    if (strict) fail("Validation search does not expose the current public contract: " + response.status)
                }
            } catch (failure: Throwable) {
                item.addProperty("errorType", failure.javaClass.simpleName)
                if (strict) { observations.add(item); throw failure }
            }
            observations.add(item)
        }
        var completed = false
        try {
            search("production-api", "https://api.pinuyumayan.tw", HttpsSearchTransport(URI("https://api.pinuyumayan.tw")), SearchQuery(), false)
            search("beta-api", "https://beta-api.pinuyumayan.tw", HttpsSearchTransport(URI("https://beta-api.pinuyumayan.tw")), SearchQuery(), false)
            val privateOrigin = URI("http://10.77.64.12:4281")
            search("wireguard-validation-all", privateOrigin.toString(), PrivateValidationApi.search(privateOrigin), SearchQuery(), expectReady)
            search("wireguard-validation-knowledge", privateOrigin.toString(), PrivateValidationApi.search(privateOrigin), SearchQuery(kind = SearchKind.knowledge), expectReady)
            val dictionary = PrivateValidationApi.dictionary(privateOrigin)
            val query = DictionaryQuery()
            val response = dictionary.get(query.path())
            val item = JsonObject().apply {
                addProperty("target", "wireguard-validation-dictionary"); addProperty("httpStatus", response.status); addProperty("contentType", response.mime)
            }
            if (response.status == 200) {
                val result = PublicDictionaryParser.result(response.body, query)
                item.addProperty("contractAccepted", true); item.addProperty("total", result.total)
            } else item.addProperty("contractAccepted", false)
            observations.add(item)
            if (expectReady) assertEquals(200, response.status)
            completed = true
        } finally {
            File(file).writeText(JsonObject().apply {
                addProperty("runtime", "Kotlin JVM on Android VPS; NOT Android Emulator")
                addProperty("probeCompleted", completed); addProperty("requiresCurrentValidationContract", expectReady)
                addProperty("httpAgent", System.getProperty("http.agent", "platform default"))
                addProperty("userAgentOverridden", false); addProperty("tlsVerificationDisabled", false)
                addProperty("automaticPrivateFallback", false); add("observations", observations)
            }.toString())
            println(if (expectReady) "LIVE_VALIDATION_CONTRACT_CHECK" else "LIVE_TRANSPORT_DIAGNOSTIC_ONLY")
        }
    }
}
