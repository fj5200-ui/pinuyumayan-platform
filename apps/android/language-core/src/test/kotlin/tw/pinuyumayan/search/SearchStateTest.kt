package tw.pinuyumayan.search

import org.junit.Assert.*
import org.junit.Test

class SearchStateTest {
    private val now = 1_800_000_000_000L

    @Test fun queryRestoresEveryExecutedField() {
        val query = SearchQuery("\"文化 歷史\" e\u0301", SearchKind.language, SearchDialect.Jianhe,
            SearchSort.NAME, page = 3, limit = 20)
        assertEquals(query, SearchQueryState.restore(SearchQueryState.save(query)))
        assertEquals(query.path(), requireNotNull(SearchQueryState.restore(SearchQueryState.save(query))).path())
    }
    @Test fun invalidSavedStateCannotCreateRequest() {
        for (state in listOf(emptyList(), listOf("draft"), listOf("x", "news", "Jianhe", "latest", "1", "20"),
            listOf("x", "", "", "unexpected", "1", "20"), listOf("x", "", "", "relevance", "-1", "20"))) {
            assertNull(SearchQueryState.restore(state))
        }
    }
    @Test fun filtersKeepAppliedKeywordAndLimitButResetPage() {
        val applied = SearchQuery("applied", SearchKind.language, SearchDialect.Jianhe,
            SearchSort.RELEVANCE, page = 3, limit = 12)

        assertEquals(
            SearchQuery("applied", SearchKind.language, SearchDialect.Zhiben, SearchSort.NAME, limit = 12),
            SearchQueryState.withFilters(applied, SearchKind.language, SearchDialect.Zhiben, SearchSort.NAME)
        )
        assertEquals(
            SearchQuery("applied", SearchKind.news, sort = SearchSort.LATEST, limit = 12),
            SearchQueryState.withFilters(applied, SearchKind.news, SearchDialect.Jianhe, SearchSort.LATEST)
        )
    }
    @Test fun firstFilterCanRunWithoutSubmittingAnyDraft() {
        assertEquals(
            SearchQuery(kind = SearchKind.language, dialect = SearchDialect.Nanwang),
            SearchQueryState.withFilters(null, SearchKind.language, SearchDialect.Nanwang, SearchSort.RELEVANCE)
        )
    }
    @Test fun removingEachFilterPreservesOtherAppliedConditions() {
        val applied = SearchQuery("已送查詢", SearchKind.language, SearchDialect.Jianhe,
            SearchSort.LATEST, page = 4, limit = 12)
        assertEquals(applied.copy(kind = null, page = 1),
            SearchQueryState.withFilters(applied, null, applied.dialect, applied.sort))
        assertEquals(applied.copy(dialect = null, page = 1),
            SearchQueryState.withFilters(applied, applied.kind, null, applied.sort))
        assertEquals(applied.copy(sort = SearchSort.RELEVANCE, page = 1),
            SearchQueryState.withFilters(applied, applied.kind, applied.dialect, SearchSort.RELEVANCE))
        assertEquals(SearchQuery("已送查詢", limit = 12),
            SearchQueryState.withFilters(applied, null, null, SearchSort.RELEVANCE))
    }
    @Test fun historyRequiresOptInAndDisablingErasesIt() {
        assertEquals(RecentSearchState(), RecentSearchPolicy.record(RecentSearchState(), "culture", now))
        val enabled = RecentSearchPolicy.setEnabled(RecentSearchState(), true)
        val recorded = RecentSearchPolicy.record(enabled, "culture", now)
        assertEquals(1, recorded.entries.size)
        assertEquals(RecentSearchState(), RecentSearchPolicy.setEnabled(recorded, false))
    }
    @Test fun restoreFilterAndPageDoNotRenewHistoryOrCreateEntries() {
        val state = RecentSearchState(true, listOf(RecentSearch("culture", now)))
        assertEquals(state, RecentSearchPolicy.recordCompleted(state, "culture", now + 1000, false))
        assertEquals(state, RecentSearchPolicy.recordCompleted(state, "different", now + 1000, false))
        assertTrue(RecentSearchPolicy.recordCompleted(state, "culture", now + RecentSearchPolicy.RETENTION_MILLIS + 1, false).entries.isEmpty())
        assertEquals(listOf(RecentSearch("culture", now + 1000)), RecentSearchPolicy.recordCompleted(state, "culture", now + 1000, true).entries)
    }
    @Test fun historyIsBoundedAndRecentFirst() {
        var state = RecentSearchState(enabled = true)
        repeat(15) { state = RecentSearchPolicy.record(state, "term$it", now + it) }
        assertEquals(10, state.entries.size)
        assertEquals("term14", state.entries.first().query)
        assertEquals("term5", state.entries.last().query)
    }
    @Test fun canonicalTermsDeduplicateWithoutChangingOriginalSpelling() {
        var state = RecentSearchPolicy.record(RecentSearchState(true), " e\u0301 ", now)
        state = RecentSearchPolicy.record(state, "É", now + 1)
        assertEquals(listOf(RecentSearch("É", now + 1)), state.entries)
        assertEquals(0, RecentSearchPolicy.remove(state, "e\u0301").entries.size)
    }
    @Test fun expiredAndFutureRecordsAreRemoved() {
        val state = RecentSearchState(true, listOf(
            RecentSearch("old", now - RecentSearchPolicy.RETENTION_MILLIS - 1),
            RecentSearch("future", now + 1), RecentSearch("valid", now - 100)))
        assertEquals(listOf("valid"), RecentSearchPolicy.prune(state, now).entries.map { it.query })
    }
    @Test fun emptySearchAndInvalidQueriesDoNotEnterHistory() {
        assertTrue(RecentSearchPolicy.record(RecentSearchState(true), "   ", now).entries.isEmpty())
        assertThrows(IllegalArgumentException::class.java) {
            RecentSearchPolicy.record(RecentSearchState(true), "\"unterminated", now)
        }
        val decoded = RecentSearchPolicy.prune(RecentSearchState(true, listOf(RecentSearch("\u202etest", now))), now)
        assertTrue(decoded.entries.isEmpty())
    }
    @Test fun deletingOneOrAllRecordsKeepsOtherChoices() {
        val state = RecentSearchState(true, listOf(RecentSearch("one", now), RecentSearch("two", now - 1)))
        assertEquals(listOf("two"), RecentSearchPolicy.remove(state, "one").entries.map { it.query })
        assertEquals(RecentSearchState(true), RecentSearchPolicy.clear(state))
    }
    @Test fun persistenceStoresOnlyVersionOptInQueryAndTime() {
        val state = RecentSearchState(true, listOf(RecentSearch("culture", now)))
        val encoded = RecentSearchPolicy.encode(state, now)
        assertEquals(state, RecentSearchPolicy.decode(encoded, now))
        assertFalse(encoded.contains("result"))
        assertFalse(encoded.contains("account"))
        assertEquals(RecentSearchState(), RecentSearchPolicy.decode(encoded.replace("\"enabled\":true", "\"enabled\":false"), now))
    }
    @Test fun malformedOrUnexpectedPersistenceDoesNotEnableHistory() {
        val valid = RecentSearchPolicy.encode(RecentSearchState(true), now)
        for (raw in listOf("not json", valid + " null", valid.replace("\"version\":1", "\"version\":2"),
            valid.replace("\"enabled\":true", "\"enabled\":\"true\""), "x".repeat(RecentSearchPolicy.MAX_BYTES + 1),
            valid.replace("\"entries\":[]", "\"entries\":[],\"private\":true"))) {
            assertEquals(RecentSearchState(), RecentSearchPolicy.decode(raw, now))
        }
    }
}
