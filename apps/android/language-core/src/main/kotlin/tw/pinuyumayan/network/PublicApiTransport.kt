package tw.pinuyumayan.network

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.withContext
import java.io.ByteArrayOutputStream
import java.net.HttpURLConnection
import java.net.URI
import java.nio.ByteBuffer
import java.nio.charset.CodingErrorAction

/** Release endpoints: HTTPS, existing API hosts, no path, credentials, query or fragment. */
object PublicApiOrigins {
    private val hosts = setOf("api.pinuyumayan.tw", "beta-api.pinuyumayan.tw")
    fun release(origin: URI): URI {
        require(origin.scheme == "https" && origin.host in hosts)
        require(origin.port == -1 || origin.port == 443)
        require(origin.rawUserInfo == null && origin.rawQuery == null && origin.rawFragment == null)
        require(origin.rawPath == "" || origin.rawPath == "/")
        return origin
    }
}

internal object PublicApiRequests {
    private fun relative(path: String): URI {
        require(path.length <= 2048 && '\\' !in path)
        val uri = URI(path)
        require(!uri.isAbsolute && uri.rawAuthority == null && uri.rawFragment == null)
        return uri
    }
    fun search(origin: URI, path: String): URI {
        val uri = relative(path)
        require(uri.rawPath == "/api/v1/search/public" && uri.rawQuery != null)
        return origin.resolve(uri)
    }
    fun dictionary(origin: URI, path: String): URI {
        val uri = relative(path)
        require((uri.rawPath == "/api/v1/language/public" && uri.rawQuery != null) ||
            (Regex("/api/v1/(?:language/public|search/related/language)/[a-f0-9]{64}").matches(uri.rawPath) &&
                uri.rawQuery == null))
        return origin.resolve(uri)
    }
}

internal data class PublicApiReply(val status: Int, val mime: String?, val body: String)

/** No custom browser identity, redirect, certificate override or automatic private fallback. */
internal suspend fun readPublicApi(uri: URI, successLimit: Int): PublicApiReply = withContext(Dispatchers.IO) {
    require(successLimit in 1..300_000)
    require(uri.scheme == "https" || uri.scheme == "http")
    val connection = uri.toURL().openConnection() as HttpURLConnection
    try {
        connection.requestMethod = "GET"
        connection.instanceFollowRedirects = false
        connection.connectTimeout = 5000
        connection.readTimeout = 5000
        connection.useCaches = false
        connection.setRequestProperty("Accept", "application/json")
        connection.setRequestProperty("Cache-Control", "no-store")
        val status = connection.responseCode
        val mime = connection.contentType
        currentCoroutineContext().ensureActive()
        val json = mime?.substringBefore(';')?.trim()?.lowercase() == "application/json"
        if (status != 200 && !json) return@withContext PublicApiReply(status, mime, "")
        require(json) { "Expected a JSON API response" }
        val limit = if (status == 200) successLimit else 16_384
        require(connection.contentLengthLong <= limit)
        val output = ByteArrayOutputStream()
        val input = if (status == 200) connection.inputStream else connection.errorStream
        input?.use { stream ->
            val bytes = ByteArray(8192)
            while (true) {
                currentCoroutineContext().ensureActive()
                val count = stream.read(bytes)
                if (count < 0) break
                require(output.size() + count <= limit) { "Oversize API response" }
                output.write(bytes, 0, count)
            }
        }
        val body = Charsets.UTF_8.newDecoder().onMalformedInput(CodingErrorAction.REPORT)
            .onUnmappableCharacter(CodingErrorAction.REPORT).decode(ByteBuffer.wrap(output.toByteArray())).toString()
        PublicApiReply(status, mime, body)
    } finally { connection.disconnect() }
}
