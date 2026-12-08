package tw.pinuyumayan.language

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.onClick
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import tw.pinuyumayan.pds.LocalPds
import tw.pinuyumayan.pds.PdsButton
import tw.pinuyumayan.pds.PdsButtonKind
import tw.pinuyumayan.search.RecentSearchPolicy
import tw.pinuyumayan.search.RecentSearchState

@Composable
internal fun DictionaryRecentSearches(
    history: RecentSearchState,
    historyError: Boolean,
    onClose: () -> Unit,
    onEdit: (RecentSearchState) -> Unit,
    onSearch: (String) -> Unit,
    modifier: Modifier = Modifier
) {
    LazyColumn(
        modifier.fillMaxSize(),
        contentPadding = PaddingValues(bottom = 24.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        item("history-heading") {
            Text("最近辭典搜尋", Modifier.semantics { heading() }, style = MaterialTheme.typography.titleLarge)
            PdsButton("關閉最近搜尋", onClose, kind = PdsButtonKind.Secondary)
            Text("搜尋關鍵字只儲存在此裝置，最多 10 筆，保留 30 天。", color = LocalPds.current.muted)
        }
        item("history-actions") {
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                PdsButton(if (history.enabled) "停用並清除" else "啟用最近搜尋", {
                    onEdit(RecentSearchPolicy.setEnabled(history, !history.enabled))
                }, Modifier.weight(1f), kind = PdsButtonKind.Outline)
                if (history.entries.isNotEmpty()) {
                    PdsButton("清除全部紀錄", { onEdit(RecentSearchPolicy.clear(history)) },
                        Modifier.weight(1f), kind = PdsButtonKind.Outline)
                }
            }
        }
        if (historyError) item("history-error") {
            Text("無法更新此裝置的搜尋紀錄，請再試一次。", color = MaterialTheme.colorScheme.error)
        }
        if (history.entries.isEmpty()) item("history-empty") {
            Text(if (history.enabled) "尚無最近搜尋" else "最近搜尋已停用")
        }
        items(history.entries, key = { "history-entry:${it.query}" }) { entry ->
            val repeatLookup = { onSearch(entry.query) }
            val deleteLookup = { onEdit(RecentSearchPolicy.remove(history, entry.query)) }
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                // PdsButton fills its available width, so both siblings need a share of the row.
                PdsButton(entry.query, repeatLookup,
                    Modifier.weight(3f).historyAction("重查：" + entry.query, repeatLookup),
                    kind = PdsButtonKind.Outline)
                PdsButton("刪除", deleteLookup,
                    Modifier.weight(1f).historyAction("刪除搜尋紀錄：" + entry.query, deleteLookup),
                    kind = PdsButtonKind.Outline)
            }
        }
    }
}

private fun Modifier.historyAction(label: String, action: () -> Unit) = clearAndSetSemantics {
    contentDescription = label
    role = Role.Button
    onClick {
        action()
        true
    }
}
