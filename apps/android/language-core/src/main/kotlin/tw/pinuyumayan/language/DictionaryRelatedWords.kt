package tw.pinuyumayan.language

import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.ensureActive
import tw.pinuyumayan.pds.PdsButton
import tw.pinuyumayan.pds.PdsButtonKind
import tw.pinuyumayan.pds.PdsCard
import tw.pinuyumayan.pds.PdsSkeleton
import tw.pinuyumayan.pds.PdsStatus
import tw.pinuyumayan.search.SearchHit

@Composable
internal fun DictionaryRelatedWords(
    client: PublicDictionaryClient, wordId: String, onOpen: (String) -> Unit
) {
    var expanded by rememberSaveable(wordId) { mutableStateOf(false) }
    var attempt by remember(wordId) { mutableIntStateOf(0) }
    var result by remember(client, wordId, expanded, attempt) { mutableStateOf<Result<List<SearchHit>>?>(null) }

    LaunchedEffect(client, wordId, expanded, attempt) {
        if (!expanded) return@LaunchedEffect
        try {
            val words = client.relatedWords(wordId)
            coroutineContext.ensureActive()
            result = Result.success(words)
        } catch (failure: CancellationException) {
            throw failure
        } catch (failure: Exception) {
            coroutineContext.ensureActive()
            result = Result.failure(failure)
        }
    }

    PdsCard {
        Text("相關詞彙", style = MaterialTheme.typography.titleMedium)
        PdsButton(if (expanded) "收合相關詞彙" else "查看相關詞彙", {
            expanded = !expanded
        }, kind = PdsButtonKind.Outline)

        if (expanded) {
            val current = result
            val words = current?.getOrNull()
            when {
                current == null -> PdsSkeleton(loadingLabel = "讀取相關詞彙")
                words == null -> PdsStatus(
                    "暫時無法取得相關詞彙", "可重試這筆詞彙的公開關聯。",
                    actionLabel = "重試相關詞彙", onAction = { attempt++ }
                )
                words.isEmpty() -> Text("目前沒有可顯示的相關詞彙。")
                else -> words.forEach { word ->
                    key(word.target.id) {
                        val label = "${word.title} · ${requireNotNull(word.dialect).label}方言"
                        PdsButton(label, { onOpen(word.target.id) }, kind = PdsButtonKind.Outline)
                    }
                }
            }
        }
    }
}
