package tw.pinuyumayan.search

import java.net.URI
import org.junit.Assert.*
import org.junit.Test

class KnowledgeWebNavigationTest {
    private val target = SearchTarget(SearchKind.knowledge, "95230a41-fca8-4cd5-b59b-20a9e3ec6a32", "android-search-help")
    @Test fun mapsOnlyTheExplicitVerifiedHttpsOrigin() {
        assertEquals(URI("https://beta.pinuyumayan.tw/support/help/android-search-help"),
            KnowledgeWebNavigation.destination(target, URI("https://beta.pinuyumayan.tw/")))
    }
    @Test fun rejectsUnverifiedOriginsAndWrongKinds() {
        for (origin in listOf("http://beta.pinuyumayan.tw", "https://beta.pinuyumayan.tw:444", "https://beta.pinuyumayan.tw/path",
            "https://user@beta.pinuyumayan.tw", "https://beta.pinuyumayan.tw?token=x", "https://beta.pinuyumayan.tw/#hash",
            "https://pinuyumayan.tw", "https://www.pinuyumayan.tw", "https://invalid.example")) {
            assertThrows(IllegalArgumentException::class.java) { KnowledgeWebNavigation.destination(target, URI(origin)) }
        }
        assertThrows(IllegalArgumentException::class.java) {
            KnowledgeWebNavigation.destination(SearchTarget(SearchKind.language, "a".repeat(64), "a".repeat(64)), URI("https://beta.pinuyumayan.tw"))
        }
    }
}
