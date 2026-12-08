package tw.pinuyumayan.language

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.saveable.listSaver
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.launch
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.unit.dp
import java.net.URI
import tw.pinuyumayan.navigation.openPublicLinkShareChooser
import tw.pinuyumayan.pds.*
import tw.pinuyumayan.search.DeviceSearchHistory
import tw.pinuyumayan.search.RecentSearchPolicy
import tw.pinuyumayan.search.RecentSearchState
import tw.pinuyumayan.search.SearchHistoryScope
import kotlinx.coroutines.CancellationException

private val DictionaryQuerySaver=listSaver<DictionaryQuery,Any>(save={listOf(it.text,it.dialect?.name?:"",it.source?.name?:"",it.audio.name,it.page,it.limit)},restore={DictionaryQuery(it[0] as String,(it[1] as String).takeIf(String::isNotEmpty)?.let(Dialect::valueOf),(it[2] as String).takeIf(String::isNotEmpty)?.let(Source::valueOf),AudioFilter.valueOf(it[3] as String),it[4] as Int,it[5] as Int)})

/** Host App feature, uses the existing native PDS library and real public API contract. */
@Composable
fun PublicDictionaryScreen(
 client:PublicDictionaryClient, modifier:Modifier=Modifier, initialWordId:String?=null,
 onCloseDetail:(()->Unit)?=null
) = PublicDictionaryScreen(client,modifier,initialWordId,shareWebOrigin=null,onCloseDetail=onCloseDetail)

@Composable
fun PublicDictionaryScreen(
 client:PublicDictionaryClient, modifier:Modifier=Modifier, initialWordId:String?=null,
 shareWebOrigin:URI?, onCloseDetail:(()->Unit)?=null
){
 require(initialWordId==null||Regex("[a-f0-9]{64}").matches(initialWordId))
 var keyword by rememberSaveable{mutableStateOf("")}
 var query by rememberSaveable(stateSaver=DictionaryQuerySaver){mutableStateOf(DictionaryQuery())}
 var requestVersion by remember{mutableIntStateOf(0)}
 var invalidQuery by rememberSaveable{mutableStateOf(false)}
 var result by remember{mutableStateOf<DictionaryResult?>(null)}
 var state by remember{mutableStateOf("loading")}
 var selected by rememberSaveable(initialWordId){mutableStateOf<String?>(initialWordId)}
 var previousWords by rememberSaveable(initialWordId){mutableStateOf(arrayListOf<String>())}
 var loadList by rememberSaveable(initialWordId){mutableStateOf(initialWordId==null)}
 var detail by remember(selected){mutableStateOf<DictionaryWord?>(null)}
 var detailState by remember(selected){mutableStateOf("loading")}
 var detailRetry by remember(selected){mutableIntStateOf(0)}
 var showHistory by rememberSaveable(initialWordId) { mutableStateOf(false) }
 var shareFailed by remember(selected,shareWebOrigin){mutableStateOf(false)}
 val context=LocalContext.current
 val historyScope = SearchHistoryScope.Dictionary
 val historyStore = remember(context.applicationContext) { DeviceSearchHistory(context, historyScope) }
 var history by remember(historyStore) { mutableStateOf(historyStore.read()) }
 var historyError by remember { mutableStateOf(false) }
 var pendingHistory by remember { mutableStateOf(false) }
 fun persistHistory(next: RecentSearchState) {
  try {
   historyStore.write(next)
   history = next
   historyError = false
  } catch (_: Exception) {
   historyError = true
  }
 }
 val shareLink=remember(detail?.id,shareWebOrigin) {
  val word=detail
  if(word==null||shareWebOrigin==null) null
  else try { word.shareLink(shareWebOrigin) }
  catch (_:IllegalArgumentException) { null }
 }
 val requestedVersion = requestVersion
 val requestedQuery = query
 LaunchedEffect(client, requestedQuery, requestedVersion, invalidQuery, loadList) {
  if (!loadList || invalidQuery || requestedVersion != requestVersion) return@LaunchedEffect
  result = null
  state = "loading"
  try {
   val response = client.search(requestedQuery)
   coroutineContext.ensureActive()
   if (requestedVersion == requestVersion) {
    result = response
    state = "ready"
    val next = RecentSearchPolicy.recordCompleted(
     history, requestedQuery.text, System.currentTimeMillis(), pendingHistory, historyScope
    )
    pendingHistory = false
    if (next != history) persistHistory(next)
   }
  } catch (e: CancellationException) {
   throw e
  } catch (_: Exception) {
   if (requestedVersion == requestVersion) state = "error"
  }
 }
 LaunchedEffect(client, selected, detailRetry) {
  val id = selected ?: return@LaunchedEffect
  detail = null
  detailState = "loading"
  try {
   val response = client.detail(id)
   coroutineContext.ensureActive()
   detail = response
   detailState = "ready"
  } catch (e: CancellationException) {
   throw e
  } catch (_: WordUnavailable) {
   coroutineContext.ensureActive()
   detailState = "missing"
  } catch (_: Exception) {
   coroutineContext.ensureActive()
   detailState = "error"
  }
 }
 val uriHandler=LocalUriHandler.current
 val listState=rememberLazyListState()
 val coroutine=rememberCoroutineScope()
 fun changeQuery(next: DictionaryQuery, recordHistory: Boolean = false) {
  pendingHistory = recordHistory && history.enabled
  query = next
  invalidQuery = false
  result = null
  state = "loading"
  requestVersion++
  coroutine.launch { listState.scrollToItem(0) }
 }
 fun submit(text: String = keyword) {
  try {
   changeQuery(query.copy(text = text, page = 1), recordHistory = true)
  } catch (_: IllegalArgumentException) {
   pendingHistory = false
   invalidQuery = true
   result = null
   requestVersion++
  }
 }
 fun closeDetail() {
  if (previousWords.isNotEmpty()) {
   selected = previousWords.last()
   previousWords = ArrayList(previousWords.dropLast(1))
  } else if (onCloseDetail != null) onCloseDetail() else {
   selected = null
   loadList = true
   result = null
   state = "loading"
   pendingHistory = false
   requestVersion++ // Recheck the public projection after reading detail; do not retain withdrawn words.
  }
 }
 fun openRelated(id: String) {
  val from = selected ?: return
  if (id == from) return
  val earlier = previousWords.indexOf(id)
  previousWords = ArrayList(if (earlier >= 0) previousWords.take(earlier) else (previousWords + from).takeLast(20))
  selected = id
 }
 BackHandler(enabled = showHistory || selected != null && (previousWords.isNotEmpty() || onCloseDetail == null)) {
  if (showHistory) showHistory = false else closeDetail()
 }
 Column(modifier.fillMaxSize().padding(16.dp),verticalArrangement=Arrangement.spacedBy(8.dp)){
  if (showHistory) {
   DictionaryRecentSearches(
    history = history,
    historyError = historyError,
    onClose = { showHistory = false },
    onEdit = { next ->
     pendingHistory = false
     persistHistory(next)
    },
    onSearch = { term ->
     showHistory = false
     keyword = term
     submit(term)
    }
   )
  }else if(selected!=null){
   val backLabel = when {
    previousWords.isNotEmpty() -> "返回上一個詞彙"
    onCloseDetail != null -> "返回搜尋結果"
    else -> "返回辭典"
   }
   PdsButton(backLabel,{closeDetail()},kind=PdsButtonKind.Secondary)
   if(detailState=="ready"&&shareLink!=null){
    PdsButton("分享詞彙連結",{
     shareFailed = !context.openPublicLinkShareChooser(shareLink,"分享詞彙連結")
    },kind=PdsButtonKind.Outline)
   }
   when(detailState){
    "loading"->PdsSkeleton(loadingLabel="讀取詞彙")
    "missing"->PdsStatus("詞彙已不可取得","來源可能撤下或尚未公開。")
    "error"->PdsStatus("暫時無法取得詞彙","不以其他方言或私人資料替代。",actionLabel="重試",onAction={detailRetry++})
    else->detail?.let{x->LazyColumn(verticalArrangement=Arrangement.spacedBy(16.dp)){
     item{Text(x.original,style=MaterialTheme.typography.headlineMedium);Text(x.dialect.label+"方言 · "+x.source.label,color=LocalPds.current.muted)}
     item{PdsCard{Text(x.zh.joinToString("；"),style=MaterialTheme.typography.titleLarge);if(x.standard!=x.original)Text("來源標準拼寫："+x.standard);x.originalPhonetic?.let{Text("原始音標："+it)};x.standardPhonetic?.let{Text("標準音標："+it)};if(x.en.isNotEmpty())Text(x.en.joinToString("；"));Text(if(x.audioReferences>0)"有來源音訊索引，播放對應待核對。" else "來源無音訊索引。",color=LocalPds.current.muted)}}
     item("related:${x.id}"){DictionaryRelatedWords(client,x.id,::openRelated)}
     item{PdsCard{Text("來源與授權",style=MaterialTheme.typography.titleMedium);Text(x.citation);Text(x.source.license);Text(x.licenseUrl,color=LocalPds.current.link);PdsButton("開啟官方授權說明",{uriHandler.openUri(x.licenseUrl)},kind=PdsButtonKind.Secondary);Text("來源版本："+x.sourceCommit);Text("來源記錄："+x.sourceRecordId)}}
    }}
   }
  }else{
   Text("族語辭典",style=MaterialTheme.typography.headlineMedium)
   PdsSearchField(keyword,{if(it.length<=100)keyword=it},"中文或族語")
   if (keyword != query.text && !invalidQuery) {
    val previous = query.text.trim()
    Text(
     if (previous.isEmpty()) "按「查詢」送出目前輸入。" else "目前查詢「$previous」，按「查詢」送出新輸入。",
     style = MaterialTheme.typography.bodySmall,
     color = LocalPds.current.muted
    )
   }
   PdsTabs(listOf("全部")+Dialect.entries.map{it.label},query.dialect?.ordinal?.plus(1)?:0,{
    changeQuery(query.withFacets(dialect = Dialect.entries.getOrNull(it - 1)))
   })
   PdsTabs(listOf("全部來源")+Source.entries.map{it.label},query.source?.ordinal?.plus(1)?:0,{
    changeQuery(query.withFacets(source = Source.entries.getOrNull(it - 1)))
   })
   PdsTabs(AudioFilter.entries.map{it.label},query.audio.ordinal,{
    changeQuery(query.withFacets(audio = AudioFilter.entries[it]))
   })
   Row(horizontalArrangement=Arrangement.spacedBy(8.dp)){PdsButton("查詢",{submit()},Modifier.weight(1f),busy=state=="loading"&&!invalidQuery);PdsButton("清除篩選",{keyword="";changeQuery(DictionaryQuery())},Modifier.weight(1f),kind=PdsButtonKind.Secondary)}
   Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
    PdsButton("最近搜尋", {
     val next = RecentSearchPolicy.prune(history, System.currentTimeMillis(), historyScope)
     if (next != history) persistHistory(next)
     showHistory = true
    }, Modifier.weight(1f), kind = PdsButtonKind.Outline)
    if (!invalidQuery && state == "ready") result?.let { ready ->
     DictionaryCorpusCatalog(ready, modifier = Modifier.weight(1f)) { entry ->
      changeQuery(query.withFacets(dialect = entry.dialect, source = entry.source))
     }
    }
   }
   when {
    invalidQuery -> PdsStatus("查詢條件無效", "請調整輸入。")
    state == "loading" -> PdsSkeleton(loadingLabel="查詢已公開語料")
    state == "error" -> PdsStatus("語料服務暫時無法使用", "未取得有效公開資料。", actionLabel="重試", onAction={state = "loading"; requestVersion++})
    else->result?.let{r->
     if(r.items.isEmpty()){PdsStatus(if(r.total>0)"此頁無資料" else "沒有符合條件的已公開詞彙","可調整關鍵字、方言或來源。");if(r.page>1)PdsButton("返回第一頁",{changeQuery(query.copy(page=1))})}
     else{
      Text(r.total.toString()+" 筆來源記錄 · 第 "+r.page+" 頁",color=LocalPds.current.muted)
      LazyColumn(Modifier.weight(1f),state=listState,verticalArrangement=Arrangement.spacedBy(8.dp)){items(r.items,key={it.id}){x->PdsCard{Text(x.original,style=MaterialTheme.typography.titleLarge);Text(x.zh.joinToString("；"));Text(x.dialect.label+" · "+x.source.label,color=LocalPds.current.muted);PdsButton("查看詞彙",{selected=x.id},kind=PdsButtonKind.Secondary)}}}
      Row(horizontalArrangement=Arrangement.spacedBy(8.dp)){PdsButton("上一頁",{changeQuery(query.copy(page=query.page-1))},Modifier.weight(1f),kind=PdsButtonKind.Secondary,enabled=query.page>1);PdsButton("下一頁",{changeQuery(query.copy(page=query.page+1))},Modifier.weight(1f),kind=PdsButtonKind.Secondary,enabled=query.page<2000&&query.page.toLong()*query.limit<r.total)}
     }
    }
   }
  }
 }
 if(shareFailed) AlertDialog(
  onDismissRequest={shareFailed=false},
  title={Text("無法分享詞彙連結")},
  text={Text("請確認裝置支援分享連結，稍後再試。")},
  confirmButton={PdsButton("關閉",{shareFailed=false})}
 )
}
