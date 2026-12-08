package tw.pinuyumayan.language

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import tw.pinuyumayan.pds.LocalPds
import tw.pinuyumayan.pds.PdsBottomSheet
import tw.pinuyumayan.pds.PdsButton
import tw.pinuyumayan.pds.PdsButtonKind
import tw.pinuyumayan.search.RecentSearchPolicy
import tw.pinuyumayan.search.RecentSearchState

@Composable
internal fun DictionaryRecentSearches(
    history: RecentSearchState,
    historyError: Boolean,
    onOpen: () -> Unit,
    onEdit: (RecentSearchState) -> Unit,
    onSearch: (String) -> Unit,
    modifier: Modifier = Modifier
) {
    var expanded by rememberSaveable { mutableStateOf(false) }
    PdsButton("最近搜尋", {
        onOpen()
        expanded = true
    }, modifier, kind = PdsButtonKind.Outline)
    PdsBottomSheet(visible = expanded, onDismiss = { expanded = false }) {
        LazyColumn(
            Modifier.fillMaxWidth(),
            contentPadding = PaddingValues(start = 16.dp, end = 16.dp, bottom = 24.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            item {
                Text("最近辭典搜尋", style = MaterialTheme.typography.titleLarge)
                Text("搜尋關鍵字只儲存在此裝置，最多 10 筆，保留 30 天。", color = LocalPds.current.muted)
                PdsButton(if (history.enabled) "停用並清除" else "啟用最近搜尋", {
                    onEdit(RecentSearchPolicy.setEnabled(history, !history.enabled))
                }, kind = PdsButtonKind.Outline)
            }
            if (historyError) item {
                Text("無法更新此裝置的搜尋紀錄，請再試一次。", color = MaterialTheme.colorScheme.error)
            }
            if (history.entries.isEmpty()) item {
                Text(if (history.enabled) "尚無最近搜尋" else "最近搜尋已停用")
            }
            items(history.entries, key = { it.query }) { entry ->
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    PdsButton(entry.query, {
                        expanded = false
                        onSearch(entry.query)
                    }, Modifier.weight(1f), kind = PdsButtonKind.Outline)
                    PdsButton("刪除", {
                        onEdit(RecentSearchPolicy.remove(history, entry.query))
                    }, Modifier.semantics { contentDescription = "刪除搜尋紀錄：" + entry.query },
                        kind = PdsButtonKind.Outline)
                }
            }
            if (history.entries.isNotEmpty()) item {
                PdsButton("清除全部紀錄", { onEdit(RecentSearchPolicy.clear(history)) }, kind = PdsButtonKind.Outline)
            }
            item {
                PdsButton("關閉最近搜尋", { expanded = false }, kind = PdsButtonKind.Secondary)
            }
        }
    }
}
