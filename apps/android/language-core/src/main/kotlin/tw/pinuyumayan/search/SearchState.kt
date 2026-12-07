package tw.pinuyumayan.search

import com.google.gson.JsonArray
import com.google.gson.JsonObject
import com.google.gson.JsonParser
import com.google.gson.Strictness
import com.google.gson.stream.JsonReader
import com.google.gson.stream.JsonToken
import java.io.StringReader
import java.text.Normalizer
import java.util.Locale

/** Only the query is saved. Public results are fetched and authorised again after restoration. */
object SearchQueryState {
    fun withFilters(
        applied: SearchQuery?, kind: SearchKind?, dialect: SearchDialect?, sort: SearchSort
    ): SearchQuery = (applied ?: SearchQuery()).copy(
        kind = kind,
        dialect = dialect.takeIf { kind == null || kind == SearchKind.language },
        sort = sort,
        page = 1
    )

    fun save(query: SearchQuery?): List<String> = query?.let {
        listOf(it.q, it.kind?.name.orEmpty(), it.dialect?.name.orEmpty(), it.sort.wire,
            it.page.toString(), it.limit.toString())
    } ?: emptyList()

    fun restore(values: List<String>): SearchQuery? = runCatching {
        require(values.size == 6)
        SearchQuery(values[0], values[1].takeIf(String::isNotEmpty)?.let(SearchKind::valueOf),
            values[2].takeIf(String::isNotEmpty)?.let(SearchDialect::valueOf),
            SearchSort.entries.single { it.wire == values[3] }, values[4].toInt(), values[5].toInt())
    }.getOrNull()
}

data class RecentSearch(val query: String, val searchedAtMillis: Long)
data class RecentSearchState(val enabled: Boolean = false, val entries: List<RecentSearch> = emptyList())

/** Opt-in, device-local history: no result bodies, identity, account or session values. */
object RecentSearchPolicy {
    const val MAX_ENTRIES = 10
    const val RETENTION_MILLIS = 30L * 24 * 60 * 60 * 1000
    const val MAX_BYTES = 16_384

    private fun clean(query: String) = Normalizer.normalize(query.trim {
        it.isWhitespace() || it == '\uFEFF' || it == '\u00a0'
    }, Normalizer.Form.NFC)
    private fun key(query: String) = clean(query).lowercase(Locale.ROOT)

    fun prune(state: RecentSearchState, now: Long): RecentSearchState {
        if (!state.enabled) return RecentSearchState()
        val entries = state.entries.filter {
            it.searchedAtMillis in maxOf(0, now - RETENTION_MILLIS)..now &&
                runCatching { parseSearchTerms(it.query).isNotEmpty() }.getOrDefault(false)
        }.sortedByDescending { it.searchedAtMillis }.distinctBy { key(it.query) }
            .take(MAX_ENTRIES).map { it.copy(query = clean(it.query)) }
        return RecentSearchState(true, entries)
    }

    // Refresh history only after explicit successful search, not restoration or paging.
    fun recordCompleted(state: RecentSearchState, query: String, now: Long, explicitSubmission: Boolean): RecentSearchState =
        if (explicitSubmission) record(state, query, now) else prune(state, now)

    fun record(state: RecentSearchState, query: String, now: Long): RecentSearchState {
        val current = prune(state, now)
        if (!current.enabled || parseSearchTerms(query).isEmpty()) return current
        val entry = RecentSearch(clean(query), now)
        return prune(current.copy(entries = listOf(entry) + current.entries.filter {
            key(it.query) != key(query)
        }), now)
    }

    fun remove(state: RecentSearchState, query: String) = state.copy(
        entries = state.entries.filter { key(it.query) != key(query) })
    fun clear(state: RecentSearchState) = state.copy(entries = emptyList())
    fun setEnabled(state: RecentSearchState, enabled: Boolean) =
        if (enabled) state.copy(enabled = true) else RecentSearchState()

    fun encode(state: RecentSearchState, now: Long): String {
        val current = prune(state, now)
        return JsonObject().apply {
            addProperty("version", 1)
            addProperty("enabled", current.enabled)
            add("entries", JsonArray().apply {
                current.entries.forEach { entry -> add(JsonObject().apply {
                    addProperty("query", entry.query)
                    addProperty("searchedAtMillis", entry.searchedAtMillis)
                }) }
            })
        }.toString().also { require(it.toByteArray(Charsets.UTF_8).size <= MAX_BYTES) }
    }

    fun decode(raw: String, now: Long): RecentSearchState = runCatching {
        require(raw.toByteArray(Charsets.UTF_8).size <= MAX_BYTES)
        val reader = JsonReader(StringReader(raw)).apply { strictness = Strictness.STRICT }
        val root = JsonParser.parseReader(reader).asJsonObject
        require(reader.peek() == JsonToken.END_DOCUMENT)
        require(root.keySet() == setOf("version", "enabled", "entries"))
        require(root["version"].asJsonPrimitive.isNumber && root["version"].asString == "1")
        require(root["enabled"].asJsonPrimitive.isBoolean)
        val array = root["entries"].asJsonArray
        require(array.size() <= MAX_ENTRIES)
        val entries = array.map {
            val item = it.asJsonObject
            require(item.keySet() == setOf("query", "searchedAtMillis"))
            require(item["query"].asJsonPrimitive.isString)
            val timestamp = item["searchedAtMillis"].asJsonPrimitive
            require(timestamp.isNumber && Regex("[0-9]{1,16}").matches(timestamp.asString))
            RecentSearch(item["query"].asString, timestamp.asLong)
        }
        prune(RecentSearchState(root["enabled"].asBoolean, entries), now)
    }.getOrDefault(RecentSearchState())
}

interface RecentSearchStore {
    fun read(): RecentSearchState
    fun write(state: RecentSearchState)
}
