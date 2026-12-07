package tw.pinuyumayan.network

import java.net.URI
import tw.pinuyumayan.language.LanguageHttp
import tw.pinuyumayan.language.PublicDictionaryTransport
import tw.pinuyumayan.search.SearchHttp
import tw.pinuyumayan.search.SearchTransport

/** Debug source set only. The existing WireGuard validation listener is an explicit host choice.
 * The host must separately permit this exact cleartext peer in its DEBUG network security config.
 * This API has no production-domain fallback, authentication header or arbitrary URL support.
 */
object PrivateValidationApi {
    fun origin(candidate: URI): URI {
        require(candidate.toASCIIString() in setOf("http://10.77.64.12:4281", "http://10.77.64.12:4281/"))
        return candidate
    }
    fun search(candidate: URI): SearchTransport {
        val base = origin(candidate)
        return SearchTransport { path -> readPublicApi(PublicApiRequests.search(base, path), 300_000)
            .let { SearchHttp(it.status, it.mime, it.body) } }
    }
    fun dictionary(candidate: URI): PublicDictionaryTransport {
        val base = origin(candidate)
        return PublicDictionaryTransport { path -> readPublicApi(PublicApiRequests.dictionary(base, path), 262_144)
            .let { LanguageHttp(it.status, it.mime, it.body) } }
    }
}
