package tw.pinuyumayan.network

import java.net.URI
import org.junit.Assert.*
import org.junit.Test

class PublicApiPolicyTest {
    private val production = URI("https://api.pinuyumayan.tw/")
    @Test fun acceptsOnlyExistingHttpsApiOrigins() {
        for (value in listOf("https://api.pinuyumayan.tw", "https://api.pinuyumayan.tw:443/", "https://beta-api.pinuyumayan.tw/"))
            assertEquals(URI(value), PublicApiOrigins.release(URI(value)))
        for (value in listOf("http://api.pinuyumayan.tw", "http://10.77.64.12:4281", "https://10.77.64.12:4281",
            "https://api.pinuyumayan.tw:444", "https://api.pinuyumayan.tw.example.invalid", "https://user@api.pinuyumayan.tw",
            "https://api.pinuyumayan.tw/path", "https://api.pinuyumayan.tw//", "https://api.pinuyumayan.tw/%2f",
            "https://api.pinuyumayan.tw?q=x", "https://api.pinuyumayan.tw/#fragment")) {
            assertThrows(IllegalArgumentException::class.java) { PublicApiOrigins.release(URI(value)) }
        }
    }
    @Test fun searchCannotEscapePublicSearchEndpoint() {
        assertEquals("/api/v1/search/public", PublicApiRequests.search(production, "/api/v1/search/public?q=a%26b").path)
        for (path in listOf("https://api.pinuyumayan.tw/api/v1/search/public?q=x", "//invalid.example/api/v1/search/public?q=x",
            "/api/v1/search/public/../validation?q=x", "/api/v1/search/public?x=y#fragment",
            "/api/v1/search/public", "/api/v1/search/%70ublic?q=x", "/api/v1/identity/me")) {
            assertThrows(IllegalArgumentException::class.java) { PublicApiRequests.search(production, path) }
        }
    }
    @Test fun dictionaryCannotReadValidationOrArbitraryIdentifiers() {
        val id = "a".repeat(64)
        assertEquals("/api/v1/language/public/$id", PublicApiRequests.dictionary(production, "/api/v1/language/public/$id").path)
        assertEquals("/api/v1/language/public", PublicApiRequests.dictionary(production, "/api/v1/language/public?q=word").path)
        for (path in listOf("/api/v1/language/validation?q=word", "/api/v1/language/public/../validation",
            "/api/v1/language/public/$id?scope=validation", "/api/v1/language/public/$id#fragment",
            "/api/v1/language/public/%2e%2e/validation", "/api/v1/language/public/not-an-id")) {
            assertThrows(IllegalArgumentException::class.java) { PublicApiRequests.dictionary(production, path) }
        }
    }
    @Test fun dictionaryAdmitsOnlyTheReviewedLanguageRelationRoute() {
        val id = "b".repeat(64)
        val path = "/api/v1/search/related/language/$id"
        assertEquals(production.resolve(path), PublicApiRequests.dictionary(production, path))
        for (other in listOf("$path?scope=public", "$path/", "/api/v1/search/related/news/$id")) {
            assertThrows(IllegalArgumentException::class.java) { PublicApiRequests.dictionary(production, other) }
        }
    }
}
