package tw.pinuyumayan.language

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import java.text.NumberFormat
import java.util.Locale
import tw.pinuyumayan.pds.LocalPds
import tw.pinuyumayan.pds.PdsBottomSheet
import tw.pinuyumayan.pds.PdsButton
import tw.pinuyumayan.pds.PdsButtonKind

@Composable
internal fun DictionaryCorpusCatalog(
    result: DictionaryResult,
    modifier: Modifier = Modifier,
    onSelect: (DictionaryCount) -> Unit
) {
    var showCatalog by rememberSaveable { mutableStateOf(false) }

    PdsButton("查看公開語料來源", { showCatalog = true }, modifier, kind = PdsButtonKind.Outline)
    PdsBottomSheet(visible = showCatalog, onDismiss = { showCatalog = false }) {
        val sources = remember(result.counts) { result.catalogSources() }
        val number = remember { NumberFormat.getIntegerInstance(Locale.TAIWAN) }
        LazyColumn(
            Modifier.fillMaxWidth(),
            contentPadding = PaddingValues(start = 16.dp, end = 16.dp, bottom = 24.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            item {
                Text("公開語料來源統計", style = MaterialTheme.typography.titleLarge)
                Text(
                    "公開語料共 ${number.format(sources.sumOf { it.count.toLong() })} 筆來源記錄",
                    color = LocalPds.current.text,
                )
                Text("此統計涵蓋全部公開語料，同一詞彙可能有多筆來源。", color = LocalPds.current.muted)
            }
            if (sources.isEmpty()) item { Text("目前沒有公開來源記錄。") }
            items(sources, key = { "${it.dialect.name}:${it.source.wire}" }) { entry ->
                val label = "${entry.dialect.label}方言 · ${entry.source.label} · ${number.format(entry.count)} 筆"
                PdsButton(label, {
                    showCatalog = false
                    onSelect(entry)
                }, kind = PdsButtonKind.Outline)
            }
            item {
                PdsButton("關閉來源統計", { showCatalog = false }, kind = PdsButtonKind.Secondary)
            }
        }
    }
}
