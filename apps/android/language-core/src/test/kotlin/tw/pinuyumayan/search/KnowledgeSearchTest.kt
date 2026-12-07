package tw.pinuyumayan.search

import com.google.gson.JsonArray
import com.google.gson.JsonNull
import com.google.gson.JsonObject
import org.junit.Assert.*
import org.junit.Test

class KnowledgeSearchTest {
    private val id = "95230a41-fca8-4cd5-b59b-20a9e3ec6a32"
    private fun hit() = JsonObject().apply {
        addProperty("kind", "knowledge"); addProperty("id", id); addProperty("routeKey", "android-search-help")
        addProperty("title", "僅契約測試：Android 搜尋說明"); addProperty("excerpt", "僅契約測試")
        addProperty("category", "android"); add("dialect", JsonNull.INSTANCE)
        addProperty("publishedAt", "2026-12-07T12:00:00.000Z"); addProperty("score", 100)
    }
    private fun result(version: String = "1.1.0", item: JsonObject? = hit(), legacy: Boolean = false) = JsonObject().apply {
        addProperty("schemaVersion", version); addProperty("generation", "rebuild-20261206-1820")
        addProperty("scope", "public"); addProperty("total", if (item == null) 0 else 1)
        addProperty("page", 1); addProperty("limit", 20)
        add("facets", JsonArray().apply {
            SearchKind.entries.filter { !legacy || it != SearchKind.knowledge }.forEach { kind ->
                add(JsonObject().apply { addProperty("kind", kind.name); addProperty("count", if (item != null && kind == SearchKind.knowledge) 1 else 0) })
            }
        })
        add("items", JsonArray().apply { if (item != null) add(item) })
    }
    @Test fun newContractAcceptsKnowledgeAsSixthKind() {
        val response = PublicSearchParser.parse(result().toString(), SearchQuery())
        assertEquals("1.1.0", response.schemaVersion)
        assertEquals(6, response.facets.size)
        assertEquals(SearchTarget(SearchKind.knowledge, id, "android-search-help"), response.items.single().target)
        assertTrue(SearchQuery(kind = SearchKind.knowledge).path().contains("kind=knowledge"))
    }
    @Test fun legacyFiveFacetContractRemainsExplicitlySupported() {
        val response = PublicSearchParser.parse(result("1.0.0", null, legacy = true).toString(), SearchQuery())
        assertEquals("1.0.0", response.schemaVersion)
        assertEquals(5, response.facets.size)
        assertThrows(IllegalArgumentException::class.java) {
            PublicSearchParser.parse(result("1.0.0", null, legacy = true).toString(), SearchQuery(kind = SearchKind.knowledge))
        }
    }
    @Test fun facetSetsCannotMixContractVersions() {
        for (raw in listOf(result("1.0.0"), result("1.1.0", null, legacy = true), result("1.2.0"))) {
            assertThrows(IllegalArgumentException::class.java) { PublicSearchParser.parse(raw.toString(), SearchQuery()) }
        }
    }
    @Test fun knowledgeRequiresPublishedMetadataAndSafeIdentity() {
        val cases = listOf(
            hit().apply { addProperty("routeKey", "../private") },
            hit().apply { addProperty("id", "a".repeat(64)) },
            hit().apply { addProperty("category", "not-a-category") },
            hit().apply { addProperty("dialect", "Jianhe") },
            hit().apply { add("publishedAt", JsonNull.INSTANCE) }
        )
        for (item in cases) assertThrows(IllegalArgumentException::class.java) {
            PublicSearchParser.parse(result(item = item).toString(), SearchQuery())
        }
    }
    @Test fun wrongRequestedKindAndDialectAreRejected() {
        assertThrows(IllegalArgumentException::class.java) {
            PublicSearchParser.parse(result().toString(), SearchQuery(kind = SearchKind.news))
        }
        assertThrows(IllegalArgumentException::class.java) {
            SearchQuery(kind = SearchKind.knowledge, dialect = SearchDialect.Jianhe)
        }
    }
    @Test fun realEmptyShapeIsDistinctFromTransportFailure() {
        val response = PublicSearchParser.parse(result(item = null).toString(), SearchQuery())
        assertEquals(0L, response.total)
        assertTrue(response.items.isEmpty())
        assertEquals(6, response.facets.size)
    }
}
