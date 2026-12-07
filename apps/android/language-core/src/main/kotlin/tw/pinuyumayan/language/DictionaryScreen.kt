package tw.pinuyumayan.language

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import tw.pinuyumayan.pds.*
import kotlinx.coroutines.CancellationException

/** Host App feature, uses the existing native PDS library and real public API contract. */
@Composable
fun PublicDictionaryScreen(client:PublicDictionaryClient,modifier:Modifier=Modifier){
 var keyword by remember{mutableStateOf("")}
 var dialect by remember{mutableStateOf<Dialect?>(null)}
 var source by remember{mutableStateOf<Source?>(null)}
 var audio by remember{mutableStateOf(AudioFilter.All)}
 var query by remember{mutableStateOf(DictionaryQuery())}
 var retry by remember{mutableIntStateOf(0)}
 var result by remember{mutableStateOf<DictionaryResult?>(null)}
 var state by remember{mutableStateOf("loading")}
 var selected by remember{mutableStateOf<String?>(null)}
 var detail by remember{mutableStateOf<DictionaryWord?>(null)}
 var detailState by remember{mutableStateOf("loading")}
 var detailRetry by remember{mutableIntStateOf(0)}
 LaunchedEffect(client,query,retry){result=null;state="loading";try{result=client.search(query);state="ready"}catch(e:CancellationException){throw e}catch(e:Exception){state="error"}}
 LaunchedEffect(client,selected,detailRetry){detail=null;detailState="loading";selected?.let{id->try{detail=client.detail(id);detailState="ready"}catch(e:CancellationException){throw e}catch(e:WordUnavailable){detailState="missing"}catch(e:Exception){detailState="error"}}}
 fun submit(){try{query=DictionaryQuery(keyword,dialect,source,audio);retry++}catch(e:IllegalArgumentException){result=null;state="invalid"}}
 Column(modifier.fillMaxSize().padding(16.dp),verticalArrangement=Arrangement.spacedBy(8.dp)){
  if(selected!=null){
   PdsButton("返回辭典",{selected=null},kind=PdsButtonKind.Secondary)
   when(detailState){
    "loading"->PdsSkeleton(loadingLabel="讀取詞彙")
    "missing"->PdsStatus("詞彙已不可取得","來源可能撤下或尚未公開。")
    "error"->PdsStatus("暫時無法取得詞彙","不以其他方言或私人資料替代。",actionLabel="重試",onAction={detailRetry++})
    else->detail?.let{x->LazyColumn(verticalArrangement=Arrangement.spacedBy(16.dp)){
     item{Text(x.original,style=MaterialTheme.typography.headlineMedium);Text(x.dialect.label+"方言 · "+x.source.label,color=LocalPds.current.muted)}
     item{PdsCard{Text(x.zh.joinToString("；"),style=MaterialTheme.typography.titleLarge);if(x.standard!=x.original)Text("來源標準拼寫："+x.standard);x.originalPhonetic?.let{Text("原始音標："+it)};x.standardPhonetic?.let{Text("標準音標："+it)};if(x.en.isNotEmpty())Text(x.en.joinToString("；"));Text(if(x.audioReferences>0)"有來源音訊索引，播放對應待核對。" else "來源無音訊索引。",color=LocalPds.current.muted)}}
     item{PdsCard{Text("來源與授權",style=MaterialTheme.typography.titleMedium);Text(x.citation);Text(x.source.license);Text(x.licenseUrl,color=LocalPds.current.link);Text("來源版本："+x.sourceCommit);Text("來源記錄："+x.sourceRecordId)}}
    }}
   }
  }else{
   Text("族語辭典",style=MaterialTheme.typography.headlineMedium)
   PdsSearchField(keyword,{if(it.length<=100)keyword=it},"中文或族語")
   PdsTabs(listOf("全部")+Dialect.entries.map{it.label},dialect?.ordinal?.plus(1)?:0,{dialect=Dialect.entries.getOrNull(it-1);submit()})
   PdsTabs(listOf("全部來源")+Source.entries.map{it.label},source?.ordinal?.plus(1)?:0,{source=Source.entries.getOrNull(it-1);submit()})
   PdsTabs(AudioFilter.entries.map{it.label},audio.ordinal,{audio=AudioFilter.entries[it];submit()})
   PdsButton("查詢",{submit()},busy=state=="loading")
   when(state){
    "loading"->PdsSkeleton(loadingLabel="查詢已公開語料")
    "invalid"->PdsStatus("查詢條件無效","請調整輸入。")
    "error"->PdsStatus("語料服務暫時無法使用","未取得有效公開資料。",actionLabel="重試",onAction={submit()})
    else->result?.let{r->
     if(r.items.isEmpty()){PdsStatus(if(r.total>0)"此頁無資料" else "沒有符合條件的已公開詞彙","可調整關鍵字、方言或來源。");if(r.page>1)PdsButton("返回第一頁",{query=query.copy(page=1)})}
     else{
      Text(r.total.toString()+" 筆來源記錄 · 第 "+r.page+" 頁",color=LocalPds.current.muted)
      LazyColumn(Modifier.weight(1f),verticalArrangement=Arrangement.spacedBy(8.dp)){items(r.items,key={it.id}){x->PdsCard{Text(x.original,style=MaterialTheme.typography.titleLarge);Text(x.zh.joinToString("；"));Text(x.dialect.label+" · "+x.source.label,color=LocalPds.current.muted);PdsButton("查看詞彙",{selected=x.id},kind=PdsButtonKind.Secondary)}}}
      Row(horizontalArrangement=Arrangement.spacedBy(8.dp)){PdsButton("上一頁",{query=query.copy(page=query.page-1)},Modifier.weight(1f),kind=PdsButtonKind.Secondary,enabled=query.page>1);PdsButton("下一頁",{query=query.copy(page=query.page+1)},Modifier.weight(1f),kind=PdsButtonKind.Secondary,enabled=query.page<2000&&query.page.toLong()*query.limit<r.total)}
     }
    }
   }
  }
 }
}
