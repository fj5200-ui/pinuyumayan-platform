package tw.pinuyumayan.language

import com.google.gson.*
import com.google.gson.stream.JsonReader
import com.google.gson.stream.JsonToken
import kotlinx.coroutines.CancellationException
import java.io.StringReader
import java.net.URI
import java.net.URLEncoder
import java.text.Normalizer
import tw.pinuyumayan.navigation.verifyPublicWebOrigin
import tw.pinuyumayan.search.SearchHit
import tw.pinuyumayan.search.parseDictionaryRelations

private val bad=Regex("[\\u0000-\\u001f\\u007f\\u202a-\\u202e\\u2066-\\u2069]")
private val idPattern=Regex("[a-f0-9]{64}")
enum class Dialect(val label:String){Nanwang("南王"),Zhiben("知本"),Jianhe("建和"),Xiqun("西群")}
enum class Source(val wire:String,val label:String,val license:String){ILRDF("ilrdf","ILRDF 辭典","CC BY-NC 4.0"),EPARK("epark","族語 E 樂園","CC BY-NC-SA 4.0")}
enum class AudioFilter(val wire:String,val label:String){All("all","不限"),Referenced("referenced","有來源音訊索引"),Missing("missing","無來源音訊索引")}
data class DictionaryQuery(val text:String="",val dialect:Dialect?=null,val source:Source?=null,val audio:AudioFilter=AudioFilter.All,val page:Int=1,val limit:Int=20){
 init{require(text.length<=100&&!bad.containsMatchIn(text));require(page in 1..2000&&limit in 1..50)}
 internal fun withFacets(
  dialect: Dialect? = this.dialect,
  source: Source? = this.source,
  audio: AudioFilter = this.audio
 ): DictionaryQuery = copy(dialect = dialect, source = source, audio = audio, page = 1)

 internal fun normalizedText() = Normalizer.normalize(text.trim(), Normalizer.Form.NFC)

 fun path():String{
  fun enc(s:String)=URLEncoder.encode(s,"UTF-8")
  return "/api/v1/language/public?"+listOf("q" to normalizedText(),"dialect" to (dialect?.name?:"all"),"source" to (source?.wire?:"all"),"audio" to audio.wire,"page" to page.toString(),"limit" to limit.toString()).joinToString("&"){enc(it.first)+"="+enc(it.second)}
 }
}
data class DictionaryWord(val id:String,val dialect:Dialect,val source:Source,val sourceRecordId:String,val sourcePath:String,val sourceSha256:String,val sourceCommit:String,val original:String,val standard:String,val originalPhonetic:String?,val standardPhonetic:String?,val zh:List<String>,val en:List<String>,val citation:String,val audioReferences:Int){
 val licenseUrl:String get()=if(source==Source.ILRDF)"https://creativecommons.org/licenses/by-nc/4.0/" else "https://creativecommons.org/licenses/by-nc-sa/4.0/"

 internal fun shareLink(origin: URI): URI {
  require(idPattern.matches(id))
  return verifyPublicWebOrigin(origin).resolve("/learn/dictionary/$id")
 }
}
data class DictionaryCount(val dialect:Dialect,val source:Source,val count:Int)
data class DictionaryResult(val total:Int,val page:Int,val limit:Int,val items:List<DictionaryWord>,val counts:List<DictionaryCount>) {
 // The public API groups the entire public projection, independently of the query's hit count.
 internal fun catalogSources(): List<DictionaryCount> = counts
  .filter { it.count > 0 }
  .sortedWith(compareBy({ it.dialect.ordinal }, { it.source.ordinal }))
}
data class LanguageHttp(val status:Int,val mime:String?,val body:String)
class LanguageUnavailable:Exception("language unavailable")
class WordUnavailable:Exception("word unavailable")
fun interface PublicDictionaryTransport{suspend fun get(path:String):LanguageHttp}
class HttpsDictionaryTransport(origin:URI):PublicDictionaryTransport{
 private val base=tw.pinuyumayan.network.PublicApiOrigins.release(origin)
 override suspend fun get(path:String):LanguageHttp=
  tw.pinuyumayan.network.readPublicApi(tw.pinuyumayan.network.PublicApiRequests.dictionary(base,path),262144)
   .let{LanguageHttp(it.status,it.mime,it.body)}
}
private fun JsonObject.exact(vararg keys:String){require(keySet()==keys.toSet())}
private fun JsonObject.str(k:String,max:Int,min:Int=0):String{
 val x=get(k);require(x!=null&&x.isJsonPrimitive&&x.asJsonPrimitive.isString)
 return x.asString.also{require(it.length in min..max&&!bad.containsMatchIn(it))}
}
private fun JsonObject.optional(k:String,max:Int):String?{val x=get(k);require(x!=null);return if(x.isJsonNull)null else str(k,max)}
private fun JsonObject.num(k:String,min:Int,max:Int):Int{
 val x=get(k);require(x!=null&&x.isJsonPrimitive&&x.asJsonPrimitive.isNumber&&Regex("[0-9]+").matches(x.asString));return x.asString.toInt().also{require(it in min..max)}
}
private fun JsonObject.hex(k:String,n:Int)=str(k,n,n).also{require(Regex("[a-f0-9]{"+n+"}").matches(it))}
private fun JsonObject.arr(k:String,max:Int):List<JsonElement>{val a=get(k);require(a!=null&&a.isJsonArray&&a.asJsonArray.size()<=max);return a.asJsonArray.toList()}
private fun JsonObject.words(k:String,required:Boolean)=arr(k,32).map{require(it.isJsonPrimitive&&it.asJsonPrimitive.isString);it.asString.also{s->require(s.length in 1..256&&!bad.containsMatchIn(s))}}.also{require(!required||it.isNotEmpty())}
private fun src(v:String)=Source.entries.firstOrNull{it.wire==v}?:throw IllegalArgumentException()
private fun obj(body:String):JsonObject{
 require(body.toByteArray(Charsets.UTF_8).size<=262144)
 val reader=JsonReader(StringReader(body));reader.strictness=Strictness.STRICT
 val result=JsonParser.parseReader(reader);require(reader.peek()==JsonToken.END_DOCUMENT&&result.isJsonObject);return result.asJsonObject
}
private fun word(o:JsonObject):DictionaryWord{
 o.exact("id","dialect","source","sourceRecordId","sourcePath","sourceSha256","sourceCommit","original","standard","originalPhonetic","standardPhonetic","zh","en","citation","declaredLicense","sourceRights","cultureState","audioReferences")
 require(o.str("sourceRights",30)=="approved"&&o.str("cultureState",30)=="approved")
 val s=src(o.str("source",16));require(o.str("declaredLicense",40)==s.license)
 return DictionaryWord(o.hex("id",64),Dialect.valueOf(o.str("dialect",16)),s,o.str("sourceRecordId",120),o.str("sourcePath",400),o.hex("sourceSha256",64),o.hex("sourceCommit",40),o.str("original",256,1),o.str("standard",256,1),o.optional("originalPhonetic",256),o.optional("standardPhonetic",256),o.words("zh",true),o.words("en",false),o.str("citation",1500,1),o.num("audioReferences",0,100))
}
object PublicDictionaryParser{
 fun result(body:String,q:DictionaryQuery):DictionaryResult{
  val o=obj(body);o.exact("schemaVersion","generation","scope","total","page","limit","items","counts")
  require(o.str("schemaVersion",16)=="1.0.0"&&o.str("generation",40)=="rebuild-20261206-1820"&&o.str("scope",16)=="public")
  val total=o.num("total",0,10000000);val page=o.num("page",1,2000);val limit=o.num("limit",1,50);require(page==q.page&&limit==q.limit)
  val items=o.arr("items",limit).map{word(it.asJsonObject)}
  require(items.map{it.id}.distinct().size==items.size)
  require(items.size==minOf(limit,maxOf(0,total-(page-1)*limit)))
  require(items.all{(q.dialect==null||it.dialect==q.dialect)&&(q.source==null||it.source==q.source)&&(q.audio==AudioFilter.All||q.audio==AudioFilter.Referenced&&it.audioReferences>0||q.audio==AudioFilter.Missing&&it.audioReferences==0)})
  val counts=o.arr("counts",8).map{val c=it.asJsonObject;c.exact("dialect","source","count");DictionaryCount(Dialect.valueOf(c.str("dialect",16)),src(c.str("source",16)),c.num("count",0,10000000))}
  require(counts.distinctBy{it.dialect to it.source}.size==counts.size)
  require(total<=counts.filter{(q.dialect==null||it.dialect==q.dialect)&&(q.source==null||it.source==q.source)}.sumOf{it.count.toLong()})
  val bySource=counts.associate { (it.dialect to it.source) to it.count }
  require(items.groupingBy { it.dialect to it.source }.eachCount().all { (key,n)-> n <= (bySource[key] ?: 0) })
  return DictionaryResult(total,page,limit,items,counts)
 }
 fun detail(body:String,id:String):DictionaryWord{require(idPattern.matches(id));return word(obj(body)).also{require(it.id==id)}}
}
class PublicDictionaryClient(private val transport:PublicDictionaryTransport){
 private fun body(h:LanguageHttp,detail:Boolean=false):String{if(detail&&h.status==404)throw WordUnavailable();if(h.status!=200||h.mime?.substringBefore(';')?.trim()?.lowercase()!="application/json")throw LanguageUnavailable();return h.body}
 private suspend fun <T> checked(block:suspend ()->T):T=try{block()}catch(e:CancellationException){throw e}catch(e:WordUnavailable){throw e}catch(e:Exception){throw LanguageUnavailable()}
 suspend fun search(q:DictionaryQuery):DictionaryResult=checked{PublicDictionaryParser.result(body(transport.get(q.path())),q)}
 suspend fun detail(id:String):DictionaryWord=checked{require(idPattern.matches(id));PublicDictionaryParser.detail(body(transport.get("/api/v1/language/public/"+id),true),id)}
 internal suspend fun relatedWords(id: String): List<SearchHit> = checked {
  require(idPattern.matches(id))
  parseDictionaryRelations(body(transport.get("/api/v1/search/related/language/$id")), id)
 }
}
