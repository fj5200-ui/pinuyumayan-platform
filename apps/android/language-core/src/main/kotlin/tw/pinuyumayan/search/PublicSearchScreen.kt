package tw.pinuyumayan.search

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.CancellationException
import tw.pinuyumayan.pds.*

/** Product feature: host owns navigation to the validated target, never opens a guessed URL. */
@Composable
fun PublicSearchScreen(client:PublicSearchClient,onOpen:(SearchTarget)->Unit,modifier:Modifier=Modifier){
 var text by rememberSaveable{mutableStateOf("")}
 var kind by rememberSaveable{mutableStateOf("")}
 var dialect by rememberSaveable{mutableStateOf("")}
 var sort by rememberSaveable{mutableStateOf("relevance")}
 var query by remember{mutableStateOf<SearchQuery?>(null)}
 var result by remember{mutableStateOf<PublicSearchResult?>(null)}
 var state by remember{mutableStateOf("idle")}
 var revision by remember{mutableIntStateOf(0)}
 fun apply(page:Int=1){try{
  val k=SearchKind.entries.find{it.name==kind}
  val d=SearchDialect.entries.find{it.name==dialect}
  query=SearchQuery(text,k,d,SearchSort.entries.single{it.wire==sort},page);result=null;state="loading";revision++
 }catch(e:IllegalArgumentException){query=null;result=null;state="invalid"}}
 LaunchedEffect(client,query,revision){val q=query?:return@LaunchedEffect;result=null;state="loading";try{result=client.search(q);state="ready"}catch(e:CancellationException){throw e}catch(e:Exception){state="error"}}
 Column(modifier.fillMaxSize().padding(16.dp),verticalArrangement=Arrangement.spacedBy(8.dp)){
  Text("全站搜尋",style=MaterialTheme.typography.headlineMedium)
  PdsSearchField(text,{if(it.length<=100)text=it},"搜尋文化、部落、族語")
  Row(horizontalArrangement=Arrangement.spacedBy(8.dp)){PdsButton("搜尋",{apply()},Modifier.weight(1f));PdsButton("清除",{text="";kind="";dialect="";sort="relevance";query=null;result=null;state="idle";revision++},Modifier.weight(1f),kind=PdsButtonKind.Secondary)}
  PdsTabs(listOf("全部")+SearchKind.entries.map{it.label},SearchKind.entries.indexOfFirst{it.name==kind}+1,{i->kind=SearchKind.entries.getOrNull(i-1)?.name?:"";if(kind!=""&&kind!="language")dialect="";apply()})
  if(kind==""||kind=="language")PdsTabs(listOf("所有方言")+SearchDialect.entries.map{it.label},SearchDialect.entries.indexOfFirst{it.name==dialect}+1,{i->dialect=SearchDialect.entries.getOrNull(i-1)?.name?:"";apply()})
  PdsTabs(SearchSort.entries.map{it.label},SearchSort.entries.single{it.wire==sort}.ordinal,{i->sort=SearchSort.entries[i].wire;apply()})
  when(state){
   "idle"->PdsStatus("搜尋已發布內容","支援五種公開資料來源；使用完整詞組或多個關鍵字。")
   "invalid"->PdsStatus("搜尋條件無效","確認引號成對、每個詞組長度及關鍵字數量。")
   "loading"->PdsSkeleton(loadingLabel="查詢公開內容")
   "error"->PdsStatus("搜尋服務暫時無法使用","未取得有效結果，不使用待核定或其他資料替代。",actionLabel="重試",onAction={apply(query?.page?:1)})
   else->result?.let{r->
    Text(r.total.toString()+" 筆已發布結果 · 第 "+r.page+" 頁",color=LocalPds.current.muted)
    if(r.items.isEmpty())PdsStatus(if(r.total==0L)"沒有符合條件的已發布內容" else "此頁沒有資料","可調整關鍵字或篩選。")
    else LazyColumn(Modifier.weight(1f),verticalArrangement=Arrangement.spacedBy(8.dp)){items(r.items,key={it.target.kind.name+":"+it.target.id}){h->PdsCard{Text(h.target.kind.label+(h.dialect?.let{" · "+it.label}?: ""),color=LocalPds.current.muted);Text(h.title,style=MaterialTheme.typography.titleLarge);if(h.excerpt.isNotEmpty())Text(h.excerpt);PdsButton("開啟內容",{onOpen(h.target)},kind=PdsButtonKind.Secondary)}}}
    if(r.page>1||r.page.toLong()*r.limit<r.total)Row(horizontalArrangement=Arrangement.spacedBy(8.dp)){PdsButton("上一頁",{val old=query?:return@PdsButton;query=old.copy(page=old.page-1);result=null;state="loading";revision++},Modifier.weight(1f),kind=PdsButtonKind.Secondary,enabled=r.page>1);PdsButton("下一頁",{val old=query?:return@PdsButton;query=old.copy(page=old.page+1);result=null;state="loading";revision++},Modifier.weight(1f),kind=PdsButtonKind.Secondary,enabled=r.page<2000&&r.page.toLong()*r.limit<r.total)}
   }
  }
 }
}
