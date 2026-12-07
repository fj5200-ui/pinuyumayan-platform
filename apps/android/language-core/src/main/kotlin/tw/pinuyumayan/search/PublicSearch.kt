package tw.pinuyumayan.search

import com.google.gson.*
import com.google.gson.stream.JsonReader
import com.google.gson.stream.JsonToken
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.withContext
import java.io.ByteArrayOutputStream
import java.io.StringReader
import java.net.URI
import java.net.URLEncoder
import java.nio.ByteBuffer
import java.nio.charset.CodingErrorAction
import java.text.Normalizer
import java.time.Instant
import java.util.Locale
import javax.net.ssl.HttpsURLConnection

enum class SearchKind(val label:String){culture("文化探索"),places("部落與地點"),language("族語學習"),events("活動消息"),news("最新消息")}
enum class SearchDialect(val label:String){Nanwang("南王"),Jianhe("建和"),Zhiben("知本"),Xiqun("西群")}
enum class SearchSort(val wire:String,val label:String){RELEVANCE("relevance","相關性"),LATEST("latest","最新發布"),OLDEST("oldest","最早發布"),NAME("name","名稱")}
private val bad=Regex("[\\u0000-\\u0008\\u000b\\u000c\\u000e-\\u001f\\u007f\\u202a-\\u202e\\u2066-\\u2069]")
private val uuid=Regex("[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}",RegexOption.IGNORE_CASE)
private val hash=Regex("[a-f0-9]{64}")
private val slug=Regex("[a-z0-9]+(?:-[a-z0-9]+)*")
private fun space(c:Char)=c.isWhitespace()||c=='\uFEFF'||c=='\u00a0'
private fun normalized(s:String)=Normalizer.normalize(s.trim(::space),Normalizer.Form.NFC)
fun parseSearchTerms(raw:String):List<String>{
 require(raw.length<=100&&!bad.containsMatchIn(raw)&&'\r' !in raw&&'\n' !in raw)
 val s=normalized(raw);var p=0;val terms=mutableListOf<String>()
 while(p<s.length){
  while(p<s.length&&space(s[p]))p++
  if(p==s.length)break
  val term=if(s[p]=='"'){val end=s.indexOf('"',p+1);require(end>=0);val v=s.substring(p+1,end).trim(::space);p=end+1;require(p==s.length||space(s[p]));v}
  else{val start=p;while(p<s.length&&!space(s[p]))p++;s.substring(start,p).also{require('"' !in it)}}
  require(term.isNotEmpty()&&term.length<=80)
  val lower=Normalizer.normalize(term,Normalizer.Form.NFC).lowercase(Locale.ROOT)
  if(lower !in terms)terms.add(lower)
  require(terms.size<=8)
 }
 return terms
}
data class SearchQuery(val q:String="",val kind:SearchKind?=null,val dialect:SearchDialect?=null,val sort:SearchSort=SearchSort.RELEVANCE,val page:Int=1,val limit:Int=20){
 init{parseSearchTerms(q);require(page in 1..2000&&limit in 1..50);require(dialect==null||kind==null||kind==SearchKind.language)}
 fun path():String{
  fun e(x:String)=URLEncoder.encode(x,"UTF-8")
  return "/api/v1/search/public?"+listOf("q" to normalized(q),"kind" to (kind?.name?:"all"),"dialect" to (dialect?.name?:"all"),"sort" to sort.wire,"page" to page.toString(),"limit" to limit.toString()).joinToString("&"){e(it.first)+"="+e(it.second)}
 }
}
/** A validated native navigation target, never an arbitrary external URL or private endpoint. */
data class SearchTarget(val kind:SearchKind,val id:String,val routeKey:String){
 init{if(kind==SearchKind.news||kind==SearchKind.events){require(uuid.matches(id)&&slug.matches(routeKey)&&routeKey.length<=100)}else{require(hash.matches(id)&&routeKey==id)}}
}
data class SearchHit(val target:SearchTarget,val title:String,val excerpt:String,val category:String,val dialect:SearchDialect?,val publishedAt:String?,val score:Int)
data class SearchFacet(val kind:SearchKind,val count:Long)
data class PublicSearchResult(val total:Long,val page:Int,val limit:Int,val facets:List<SearchFacet>,val items:List<SearchHit>)
data class SearchHttp(val status:Int,val mime:String?,val body:String)
class SearchUnavailable:Exception("public search unavailable")
fun interface SearchTransport {suspend fun get(path:String):SearchHttp}
class HttpsSearchTransport(private val origin:URI):SearchTransport{
 init{require(origin.scheme=="https"&&origin.host in setOf("api.pinuyumayan.tw","beta-api.pinuyumayan.tw")&&(origin.port==-1||origin.port==443)&&origin.userInfo==null&&(origin.path==""||origin.path=="/")&&origin.query==null&&origin.fragment==null)}
 override suspend fun get(path:String):SearchHttp=withContext(Dispatchers.IO){
  require(path.startsWith("/api/v1/search/public?")&&path.length<=2048)
  val c=origin.resolve(path).toURL().openConnection() as HttpsURLConnection
  try{c.requestMethod="GET";c.instanceFollowRedirects=false;c.connectTimeout=5000;c.readTimeout=5000;c.useCaches=false;c.setRequestProperty("Accept","application/json");c.setRequestProperty("Cache-Control","no-store")
   val status=c.responseCode;val mime=c.contentType
   if(status!=200)return@withContext SearchHttp(status,mime,"")
   require(mime?.substringBefore(';')?.trim()?.lowercase()=="application/json")
   val out=ByteArrayOutputStream()
   c.inputStream.use{input->val bytes=ByteArray(8192);while(true){val n=input.read(bytes);if(n<0)break;require(out.size()+n<=300000);out.write(bytes,0,n)}}
   SearchHttp(status,mime,Charsets.UTF_8.newDecoder().onMalformedInput(CodingErrorAction.REPORT).onUnmappableCharacter(CodingErrorAction.REPORT).decode(ByteBuffer.wrap(out.toByteArray())).toString())
  }finally{c.disconnect()}
 }
}
private fun JsonObject.fields(vararg keys:String){require(keySet()==keys.toSet())}
private fun JsonObject.str(k:String,max:Int,min:Int=0):String{
 val x=get(k);require(x!=null&&x.isJsonPrimitive&&x.asJsonPrimitive.isString)
 return x.asString.also{require(it.length in min..max&&!bad.containsMatchIn(it))}
}
private fun JsonObject.n(k:String,min:Long,max:Long):Long{val x=get(k);require(x!=null&&x.isJsonPrimitive&&x.asJsonPrimitive.isNumber&&Regex("[0-9]+").matches(x.asString));return x.asString.toLong().also{require(it in min..max)}}
private fun JsonObject.array(k:String,max:Int):List<JsonElement>{val x=get(k);require(x!=null&&x.isJsonArray&&x.asJsonArray.size()<=max);return x.asJsonArray.toList()}
private fun parseHit(x:JsonObject):SearchHit{
 x.fields("kind","id","routeKey","title","excerpt","category","dialect","publishedAt","score")
 val kind=SearchKind.valueOf(x.str("kind",16));val target=SearchTarget(kind,x.str("id",64,1),x.str("routeKey",100,1))
 val d=if(x["dialect"].isJsonNull)null else SearchDialect.valueOf(x.str("dialect",16))
 require((kind==SearchKind.language)==(d!=null))
 val t=if(x["publishedAt"].isJsonNull)null else x.str("publishedAt",32,1).also{require(Regex("\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}(?:\\.\\d{3})?Z").matches(it));Instant.parse(it)}
 return SearchHit(target,x.str("title",300,1),x.str("excerpt",500),x.str("category",120,1),d,t,x.n("score",0,100000).toInt())
}
object PublicSearchParser {
 fun parse(raw:String,q:SearchQuery):PublicSearchResult{
  require(raw.toByteArray(Charsets.UTF_8).size<=300000)
  val r=JsonReader(StringReader(raw));r.strictness=Strictness.STRICT;val parsed=JsonParser.parseReader(r);require(r.peek()==JsonToken.END_DOCUMENT&&parsed.isJsonObject)
  val x=parsed.asJsonObject;x.fields("schemaVersion","generation","scope","total","page","limit","facets","items")
  require(x.str("schemaVersion",16)=="1.0.0"&&x.str("generation",40)=="rebuild-20261206-1820"&&x.str("scope",16)=="public")
  val total=x.n("total",0,9007199254740991);val page=x.n("page",1,2000).toInt();val limit=x.n("limit",1,50).toInt();require(page==q.page&&limit==q.limit)
  val facets=x.array("facets",5).map{val f=it.asJsonObject;f.fields("kind","count");SearchFacet(SearchKind.valueOf(f.str("kind",16)),f.n("count",0,9007199254740991))}
  require(facets.map{it.kind}.toSet()==SearchKind.entries.toSet()&&facets.size==5)
  val matching=facets.filter{q.kind==null||it.kind==q.kind}.sumOf{it.count};require(total==matching)
  require(q.dialect==null||facets.all{it.kind==SearchKind.language||it.count==0L})
  val items=x.array("items",limit).map{parseHit(it.asJsonObject)}
  require(items.size.toLong()==minOf(limit.toLong(),maxOf(0,total-(page-1L)*limit)))
  require(items.distinctBy{it.target.kind to it.target.id}.size==items.size&&items.all{(q.kind==null||it.target.kind==q.kind)&&(q.dialect==null||it.dialect==q.dialect)})
  return PublicSearchResult(total,page,limit,facets,items)
 }
}
class PublicSearchClient(private val transport:SearchTransport){
 suspend fun search(q:SearchQuery):PublicSearchResult=try{
  val r=transport.get(q.path());if(r.status!=200||r.mime?.substringBefore(';')?.trim()?.lowercase()!="application/json")throw SearchUnavailable()
  PublicSearchParser.parse(r.body,q)
 }catch(e:CancellationException){throw e}catch(e:Exception){throw SearchUnavailable()}
}
