package tw.pinuyumayan.search

import android.content.ActivityNotFoundException
import android.content.Intent
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.saveable.rememberSaveableStateHolder
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import java.net.URI
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.launch
import tw.pinuyumayan.language.PublicDictionaryClient
import tw.pinuyumayan.language.PublicDictionaryScreen
import tw.pinuyumayan.pds.*

/** Reuses the dictionary detail and opts into Web help and sharing with the verified Web origin. */
@Composable
fun PublicSearchWorkspace(
    client: PublicSearchClient,
    dictionaryClient: PublicDictionaryClient,
    onOpen: (SearchTarget) -> Unit,
    modifier: Modifier = Modifier,
    historyStore: RecentSearchStore? = null,
    knowledgeWebOrigin: URI? = null,
    onOpenExternal: ((URI) -> Unit)? = null
) {
    val uriHandler = LocalUriHandler.current
    var externalOpenFailed by remember { mutableStateOf(false) }
    var wordId by rememberSaveable { mutableStateOf<String?>(null) }
    val saved = rememberSaveableStateHolder()
    BackHandler(enabled = wordId != null) { wordId = null }
    if (wordId == null) {
        saved.SaveableStateProvider("public-search") {
            PublicSearchScreen(client, { target ->
                if (target.kind == SearchKind.language) wordId = target.id
                else if (target.kind == SearchKind.knowledge && knowledgeWebOrigin != null) {
                    val destination = KnowledgeWebNavigation.destination(target, knowledgeWebOrigin)
                    try { if (onOpenExternal != null) onOpenExternal(destination) else uriHandler.openUri(destination.toASCIIString()) }
                    catch (_: Exception) { externalOpenFailed = true }
                } else onOpen(target)
            }, modifier, historyStore, shareWebOrigin = knowledgeWebOrigin)
        }
    } else {
        PublicDictionaryScreen(dictionaryClient, modifier, initialWordId = wordId,
            onCloseDetail = { wordId = null })
    }
    if (externalOpenFailed) AlertDialog(onDismissRequest = { externalOpenFailed = false },
        title = { Text("無法開啟說明頁") }, text = { Text("請確認裝置有可用的瀏覽器，稍後再試。") },
        confirmButton = { PdsButton("關閉", { externalOpenFailed = false }) })
}

/** Draft input never replaces the executed query until the user submits it. */
@Composable
fun PublicSearchScreen(
    client: PublicSearchClient,
    onOpen: (SearchTarget) -> Unit,
    modifier: Modifier = Modifier,
    historyStore: RecentSearchStore? = null,
    shareWebOrigin: URI? = null
) {
    val context = LocalContext.current
    var shareFailed by remember { mutableStateOf(false) }
    val deviceStore = remember(context.applicationContext) { DeviceSearchHistory(context) }
    val store = historyStore ?: deviceStore
    var text by rememberSaveable { mutableStateOf("") }
    var kind by rememberSaveable { mutableStateOf("") }
    var dialect by rememberSaveable { mutableStateOf("") }
    var sort by rememberSaveable { mutableStateOf("relevance") }
    var queryValues by rememberSaveable { mutableStateOf(arrayListOf<String>()) }
    val query = SearchQueryState.restore(queryValues)
    val shareLink = remember(query, shareWebOrigin) {
        if (query == null || shareWebOrigin == null) null
        else try { query.shareLink(shareWebOrigin) }
        catch (_: IllegalArgumentException) { null }
    }
    var invalid by rememberSaveable { mutableStateOf(false) }
    var result by remember { mutableStateOf<PublicSearchResult?>(null) }
    var state by remember { mutableStateOf(if (query == null) "idle" else "loading") }
    var revision by remember { mutableIntStateOf(0) }
    var pendingHistory by remember { mutableStateOf(false) }
    var showRecent by rememberSaveable { mutableStateOf(false) }
    var history by remember(store) { mutableStateOf(store.read()) }
    val latestHistory by rememberUpdatedState(history)
    var historyError by remember { mutableStateOf(false) }
    var savedIndex by rememberSaveable { mutableIntStateOf(0) }
    var savedOffset by rememberSaveable { mutableIntStateOf(0) }
    var restoringPosition by remember { mutableStateOf(query != null) }
    val listState = rememberLazyListState()
    val coroutine = rememberCoroutineScope()

    LaunchedEffect(listState, state, restoringPosition) {
        if (state == "ready" && !restoringPosition) snapshotFlow {
            listState.firstVisibleItemIndex to listState.firstVisibleItemScrollOffset
        }.collect { (index, offset) -> savedIndex = index; savedOffset = offset }
    }
    LaunchedEffect(result) {
        if (result != null && restoringPosition) {
            listState.scrollToItem(savedIndex, savedOffset)
            restoringPosition = false
        }
    }

    fun persist(next: RecentSearchState) {
        try { store.write(next); history = next; historyError = false }
        catch (_: Exception) { historyError = true }
    }
    fun execute(next: SearchQuery, recordHistory: Boolean = false) {
        pendingHistory = recordHistory && history.enabled
        queryValues = ArrayList(SearchQueryState.save(next))
        invalid = false; result = null; state = "loading"; revision++
        savedIndex = 0; savedOffset = 0; restoringPosition = false
        coroutine.launch { listState.scrollToItem(0) }
    }
    fun selectedKind() = kind.takeIf(String::isNotEmpty)?.let(SearchKind::valueOf)
    fun selectedDialect() = dialect.takeIf(String::isNotEmpty)?.let(SearchDialect::valueOf)
    fun selectedSort() = SearchSort.entries.single { it.wire == sort }

    fun submitDraft() {
        try { execute(SearchQuery(text, selectedKind(), selectedDialect(), selectedSort()), recordHistory = true) }
        catch (_: IllegalArgumentException) {
            pendingHistory = false; invalid = true; result = null; state = "invalid"; revision++
        }
    }
    fun applyFilters(
        nextKind: SearchKind? = selectedKind(),
        nextDialect: SearchDialect? = selectedDialect(),
        nextSort: SearchSort = selectedSort()
    ) {
        val applied = SearchQueryState.restore(queryValues)
        val next = SearchQueryState.withFilters(applied, nextKind, nextDialect, nextSort)
        kind = next.kind?.name.orEmpty()
        dialect = next.dialect?.name.orEmpty()
        sort = next.sort.wire
        execute(next)
    }
    val requestedRevision = revision
    LaunchedEffect(client, store, query, requestedRevision, invalid) {
        if (invalid || requestedRevision != revision) return@LaunchedEffect
        val requested = query ?: return@LaunchedEffect
        result = null; state = "loading"
        try {
            val received = client.search(requested)
            coroutineContext.ensureActive()
            if (requestedRevision != revision) return@LaunchedEffect
            result = received; state = "ready"
            val next = RecentSearchPolicy.recordCompleted(latestHistory, requested.q, System.currentTimeMillis(), pendingHistory)
            pendingHistory = false
            if (next != latestHistory) persist(next)
        } catch (failure: CancellationException) { throw failure }
        catch (_: Exception) {
            coroutineContext.ensureActive()
            if (requestedRevision == revision) state = "error"
        }
    }

    LazyColumn(modifier.fillMaxSize().testTag("public-search-list"), state = listState,
        contentPadding = PaddingValues(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        item("heading") { Text("全站搜尋", style = MaterialTheme.typography.headlineMedium) }
        item("query") { PdsSearchField(text, { if (it.length <= 100) text = it }, "搜尋文化、部落、族語") }
        item("actions") {
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                PdsButton("搜尋", { submitDraft() }, Modifier.weight(1f))
                PdsButton("清除搜尋", {
                    text = ""; kind = ""; dialect = ""; sort = "relevance"
                    pendingHistory = false; queryValues = arrayListOf(); invalid = false; result = null; state = "idle"; revision++
                    savedIndex = 0; savedOffset = 0; restoringPosition = false
                    coroutine.launch { listState.scrollToItem(0) }
                }, Modifier.weight(1f), kind = PdsButtonKind.Outline)
            }
        }
        item("categories") {
            PdsTabs(listOf("全部") + SearchKind.entries.map { it.label },
                SearchKind.entries.indexOfFirst { it.name == kind } + 1, { index ->
                    applyFilters(nextKind = SearchKind.entries.getOrNull(index - 1))
                })
        }
        item("filters") {
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                if (kind.isEmpty() || kind == "language") {
                    SearchChoice("方言", listOf("所有方言") + SearchDialect.entries.map { it.label },
                        SearchDialect.entries.indexOfFirst { it.name == dialect } + 1, {
                            applyFilters(nextDialect = SearchDialect.entries.getOrNull(it - 1))
                        }, Modifier.weight(1f))
                }
                SearchChoice("排序", SearchSort.entries.map { it.label },
                    SearchSort.entries.indexOfFirst { it.wire == sort }.coerceAtLeast(0), {
                        applyFilters(nextSort = SearchSort.entries[it])
                    }, Modifier.weight(1f))
            }
        }
        if (query != null && (query.kind != null || query.dialect != null || query.sort != SearchSort.RELEVANCE)) {
            item("applied-filters") {
                AppliedSearchFilters(query,
                    removeKind = { applyFilters(nextKind = null) },
                    removeDialect = { applyFilters(nextDialect = null) },
                    removeSort = { applyFilters(nextSort = SearchSort.RELEVANCE) },
                    reset = { applyFilters(nextKind = null, nextDialect = null, nextSort = SearchSort.RELEVANCE) })
            }
        }
        item("history-toggle") {
            PdsButton(if (showRecent) "收起最近搜尋" else "最近搜尋", { showRecent = !showRecent },
                kind = PdsButtonKind.Outline)
        }
        if (showRecent) {
            item("history-settings") {
                Text("最近搜尋只儲存在此裝置，最多 10 筆，保留 30 天；不保存搜尋結果。", color = LocalPds.current.muted)
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    PdsButton(if (history.enabled) "停用並清除" else "啟用最近搜尋", {
                        pendingHistory = false
                        persist(RecentSearchPolicy.setEnabled(history, !history.enabled))
                    }, Modifier.weight(1f), kind = PdsButtonKind.Outline)
                    if (history.enabled) PdsButton("清除全部紀錄", { pendingHistory = false; persist(RecentSearchPolicy.clear(history)) },
                        Modifier.weight(1f), kind = PdsButtonKind.Outline, enabled = history.entries.isNotEmpty())
                }
            }
            if (history.entries.isEmpty()) item("history-empty") {
                Text(if (history.enabled) "尚無最近搜尋" else "最近搜尋已停用", color = LocalPds.current.muted)
            }
            items(history.entries, key = { "history:" + it.query }) { entry ->
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    PdsButton(entry.query, { text = entry.query; showRecent = false; submitDraft() },
                        Modifier.weight(1f), kind = PdsButtonKind.Outline)
                    PdsButton("刪除", { pendingHistory = false; persist(RecentSearchPolicy.remove(history, entry.query)) },
                        Modifier.semantics { contentDescription = "刪除搜尋紀錄：" + entry.query },
                        kind = PdsButtonKind.Outline)
                }
            }
        }
        if (historyError) item("history-error") {
            Text("無法更新此裝置的搜尋紀錄，設定尚未變更。", color = MaterialTheme.colorScheme.error)
        }
        when {
            invalid -> item("invalid") { PdsStatus("搜尋條件無效", "確認引號成對、每個詞組長度及關鍵字數量。") }
            query == null -> item("idle") { PdsStatus("搜尋已發布內容", "輸入關鍵字，或選擇內容類型。") }
            state == "loading" -> item("loading") { PdsSkeleton(loadingLabel = "查詢公開內容") }
            state == "error" -> item("error") {
                PdsStatus("搜尋服務暫時無法使用", "請稍後重試。", actionLabel = "重試", onAction = { revision++ })
            }
            else -> result?.let { current ->
                item("result-count") { Text("${current.total} 筆已發布結果 · 第 ${current.page} 頁", color = LocalPds.current.muted) }
                if (shareLink != null) item("share-search") {
                    PdsButton("分享搜尋連結", {
                        val share = Intent(Intent.ACTION_SEND).setType("text/plain")
                            .putExtra(Intent.EXTRA_TEXT, shareLink.toASCIIString())
                        try {
                            context.startActivity(Intent.createChooser(share, "分享搜尋連結"))
                        } catch (_: ActivityNotFoundException) {
                            shareFailed = true
                        } catch (_: SecurityException) {
                            shareFailed = true
                        }
                    }, kind = PdsButtonKind.Outline)
                }
                if (current.items.isEmpty()) item("empty-results") {
                    PdsStatus(if (current.total == 0L) "沒有符合條件的已發布內容" else "此頁沒有資料", "可調整關鍵字或篩選。")
                }
                items(current.items, key = { "result:${it.target.kind}:${it.target.id}" }) { hit ->
                    PdsCard {
                        Text(hit.target.kind.label + (hit.dialect?.let { " · " + it.label } ?: ""), color = LocalPds.current.muted)
                        Text(hit.title, style = MaterialTheme.typography.titleLarge)
                        if (hit.excerpt.isNotEmpty()) Text(hit.excerpt)
                        PdsButton("開啟內容", { onOpen(hit.target) },
                            Modifier.semantics { contentDescription = "開啟：" + hit.title }, kind = PdsButtonKind.Outline)
                    }
                }
                if (current.page > 1 || current.page.toLong() * current.limit < current.total) item("pagination") {
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        PdsButton("上一頁", { execute(query.copy(page = query.page - 1)) },
                            Modifier.weight(1f), kind = PdsButtonKind.Outline, enabled = current.page > 1)
                        PdsButton("下一頁", { execute(query.copy(page = query.page + 1)) },
                            Modifier.weight(1f), kind = PdsButtonKind.Outline,
                            enabled = current.page < 2000 && current.page.toLong() * current.limit < current.total)
                    }
                }
            }
        }
    }
    if (shareFailed) AlertDialog(
        onDismissRequest = { shareFailed = false },
        title = { Text("無法分享搜尋連結") },
        text = { Text("請確認裝置支援分享連結，稍後再試。") },
        confirmButton = { PdsButton("關閉", { shareFailed = false }) }
    )
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun AppliedSearchFilters(
    query: SearchQuery,
    removeKind: () -> Unit,
    removeDialect: () -> Unit,
    removeSort: () -> Unit,
    reset: () -> Unit
) {
    Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
        Text("已套用條件", style = MaterialTheme.typography.labelLarge)
        FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            query.kind?.let { PdsButton("移除分類：${it.label}", removeKind, kind = PdsButtonKind.Outline) }
            query.dialect?.let { PdsButton("移除方言：${it.label}", removeDialect, kind = PdsButtonKind.Outline) }
            if (query.sort != SearchSort.RELEVANCE)
                PdsButton("重置排序：${query.sort.label}", removeSort, kind = PdsButtonKind.Outline)
            PdsButton("重置所有篩選", reset, kind = PdsButtonKind.Outline)
        }
    }
}

@Composable
private fun SearchChoice(label: String, options: List<String>, selected: Int, onSelect: (Int) -> Unit,
    modifier: Modifier = Modifier) {
    var expanded by remember { mutableStateOf(false) }
    Box(modifier) {
        PdsButton("$label：${options[selected]}", { expanded = true }, Modifier.fillMaxWidth(), kind = PdsButtonKind.Outline)
        DropdownMenu(expanded, { expanded = false }) {
            options.forEachIndexed { index, option -> DropdownMenuItem(text = { Text(option) },
                onClick = { expanded = false; onSelect(index) }) }
        }
    }
}
