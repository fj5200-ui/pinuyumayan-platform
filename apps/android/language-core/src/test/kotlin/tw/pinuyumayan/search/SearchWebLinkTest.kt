package tw.pinuyumayan.search

import java.net.URI
import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Test

class SearchWebLinkTest {
    private val origin = URI("https://beta.pinuyumayan.tw/")

    @Test fun shareLinkPreservesThePublicWebQueryAndEncodesSpecialCharacters() {
        val query = SearchQuery(
            q = "  \"ma\u0301+ta\" 南王&指  ",
            kind = SearchKind.language,
            dialect = SearchDialect.Nanwang,
            sort = SearchSort.LATEST,
            page = 2,
            limit = 40
        )
        val expected = "q=%22m%C3%A1%2Bta%22+%E5%8D%97%E7%8E%8B%26%E6%8C%87" +
            "&kind=language&dialect=Nanwang&sort=latest&page=2&limit=40"
        assertEquals("/api/v1/search/public?$expected", query.path())
        assertEquals("https://beta.pinuyumayan.tw/search?$expected", query.shareLink(origin).toASCIIString())
    }

    @Test fun shareLinkPreservesCategoryBrowseWithNoKeyword() {
        val link = SearchQuery(kind = SearchKind.culture).shareLink(origin)
        assertEquals("q=&kind=culture&dialect=all&sort=relevance&page=1&limit=20", link.rawQuery)
    }

    @Test fun shareLinkRejectsOriginsThatCouldLeakQueryParameters() {
        val unverified = listOf(
            "http://beta.pinuyumayan.tw",
            "https://beta.pinuyumayan.tw.example",
            "https://beta.pinuyumayan.tw:444",
            "https://beta.pinuyumayan.tw/path",
            "https://user@beta.pinuyumayan.tw",
            "https://beta.pinuyumayan.tw?extra=value",
            "https://beta.pinuyumayan.tw/#hash"
        )
        unverified.forEach { value ->
            assertThrows(IllegalArgumentException::class.java) {
                SearchQuery(q = "南王").shareLink(URI(value))
            }
        }
    }
}
