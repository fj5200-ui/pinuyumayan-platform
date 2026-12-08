package tw.pinuyumayan.search

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertThrows
import org.junit.Test
import tw.pinuyumayan.language.DictionaryQuery

class DictionarySearchHistoryTest {
    private val now = 1_800_000_000_000L
    private val scope = SearchHistoryScope.Dictionary
    private val enabled = RecentSearchState(enabled = true)

    @Test fun dictionaryLiteralsRoundTripThroughTheScopedHistoryCodec() {
        val raw = "  \"Cafe\u0301  "
        val normalized = DictionaryQuery(raw).normalizedText()
        val state = RecentSearchPolicy.recordCompleted(enabled, raw, now, true, scope)
        assertEquals(listOf(RecentSearch(normalized, now)), state.entries)
        val encoded = RecentSearchPolicy.encode(state, now, scope)
        assertEquals(state, RecentSearchPolicy.decode(encoded, now, scope))
        assertEquals(enabled, RecentSearchPolicy.decode(encoded, now))
        assertThrows(IllegalArgumentException::class.java) { RecentSearchPolicy.record(enabled, raw, now) }
        assertNotEquals(SearchHistoryScope.PublicSearch.filename, scope.filename)
    }

    @Test fun dictionaryRecordsOnlyCompletedExplicitTermsAndRejectsInvalidPersistedTerms() {
        val recorded = RecentSearchPolicy.recordCompleted(enabled, "culture", now, true, scope)
        assertEquals(recorded, RecentSearchPolicy.recordCompleted(recorded, "another word", now + 1, false, scope))
        assertEquals(RecentSearchState(), RecentSearchPolicy.recordCompleted(RecentSearchState(), "culture", now, true, scope))
        for (term in listOf(" ", "a\tb", "x".repeat(101), "\u0344".repeat(100))) {
            assertEquals(enabled, RecentSearchPolicy.record(enabled, term, now, scope))
        }
        val expired = now + RecentSearchPolicy.RETENTION_MILLIS + 1
        assertEquals(enabled, RecentSearchPolicy.prune(recorded, expired, scope))
        assertEquals(RecentSearchState(), RecentSearchPolicy.setEnabled(recorded, false))
    }
}
