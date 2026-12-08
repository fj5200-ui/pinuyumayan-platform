package tw.pinuyumayan.language
import java.net.URI
import org.junit.Assert.*
import org.junit.Test
import kotlinx.coroutines.runBlocking

class PublicDictionaryTest{
 private val id="a".repeat(64)
 private val w="""{"id":"ID","dialect":"Jianhe","source":"epark","sourceRecordId":"fixture-only","sourcePath":"fixture.xml","sourceSha256":"SHA","sourceCommit":"COMMIT","original":"e\u0301-test","standard":"fixture","originalPhonetic":null,"standardPhonetic":null,"zh":["僅契約測試"],"en":[],"citation":"Fixture only","declaredLicense":"CC BY-NC-SA 4.0","sourceRights":"approved","cultureState":"approved","audioReferences":1}""".replace("ID",id).replace("SHA","b".repeat(64)).replace("COMMIT","c".repeat(40))
 private fun result(items:String="["+w+"]",total:Int=1,scope:String="public")="""{"schemaVersion":"1.0.0","generation":"rebuild-20261206-1820","scope":"SCOPE","total":TOTAL,"page":1,"limit":20,"items":ITEMS,"counts":[{"dialect":"Jianhe","source":"epark","count":TOTAL}]}""".replace("SCOPE",scope).replace("TOTAL",total.toString()).replace("ITEMS",items)
 @Test fun publicPathAndNfc(){val path=DictionaryQuery(" e\u0301 & ",Dialect.Jianhe,Source.EPARK,AudioFilter.Referenced).path();assertTrue(path.startsWith("/api/v1/language/public?"));assertTrue(path.contains("q=%C3%A9+%26"));assertTrue(path.contains("dialect=Jianhe"));assertFalse(path.contains("validation"))}
 @Test fun changingOneFacetKeepsAppliedTextAndOtherFacets() {
  val applied = DictionaryQuery(" e\u0301 & ", Dialect.Jianhe, Source.EPARK, AudioFilter.Referenced, 3, 10)
  val newDialect = applied.withFacets(dialect = Dialect.Nanwang)
  assertEquals(DictionaryQuery(applied.text, Dialect.Nanwang, Source.EPARK, AudioFilter.Referenced, 1, 10), newDialect)
  assertEquals(applied.copy(source = null, page = 1), applied.withFacets(source = null))
  assertEquals(applied.copy(audio = AudioFilter.Missing, page = 1), applied.withFacets(audio = AudioFilter.Missing))
  assertTrue(newDialect.path().contains("q=%C3%A9+%26"))
  assertTrue(newDialect.path().endsWith("&page=1&limit=10"))
 }
 @Test fun preservesOriginal(){val r=PublicDictionaryParser.result(result(),DictionaryQuery());assertEquals(1,r.total);assertEquals("e\u0301-test",r.items.single().original);assertEquals("https://creativecommons.org/licenses/by-nc-sa/4.0/",r.items.single().licenseUrl)}
 @Test fun shareUsesOnlyValidatedWordIdAndExplicitBetaOrigin() {
  val word = PublicDictionaryParser.detail(w, id)
  val origin = URI("https://beta.pinuyumayan.tw")
  assertEquals("https://beta.pinuyumayan.tw/learn/dictionary/$id", word.shareLink(origin).toASCIIString())
  assertThrows(IllegalArgumentException::class.java) { word.copy(id="../private").shareLink(origin) }
  assertThrows(IllegalArgumentException::class.java) { word.shareLink(URI("https://beta.pinuyumayan.tw?token=fixture")) }
  assertThrows(IllegalArgumentException::class.java) { word.shareLink(URI("https://pinuyumayan.tw")) }
 }
 @Test fun rejectsPrivateAndPending(){assertThrows(IllegalArgumentException::class.java){PublicDictionaryParser.result(result(scope="validation"),DictionaryQuery())};assertThrows(IllegalArgumentException::class.java){PublicDictionaryParser.result(result().replace("\"cultureState\":\"approved\"","\"cultureState\":\"pending\""),DictionaryQuery())};assertThrows(IllegalArgumentException::class.java){PublicDictionaryParser.detail(w.replace("\"audioReferences\":1","\"audioReferences\":1,\"privateAudio\":\"fixture\""),id)}}
 @Test fun scopeAndPage(){assertThrows(IllegalArgumentException::class.java){PublicDictionaryParser.result(result(),DictionaryQuery(dialect=Dialect.Nanwang))};assertThrows(IllegalArgumentException::class.java){PublicDictionaryParser.result(result(),DictionaryQuery(page=2))};assertThrows(IllegalArgumentException::class.java){PublicDictionaryParser.result(result("["+w+","+w+"]",2),DictionaryQuery())};assertThrows(IllegalArgumentException::class.java){PublicDictionaryParser.result(result(total=0),DictionaryQuery())};assertThrows(IllegalArgumentException::class.java){PublicDictionaryParser.detail(w,"d".repeat(64))}}
 @Test fun rejectsMissingRowsAndInconsistentCounts(){assertThrows(IllegalArgumentException::class.java){PublicDictionaryParser.result(result(items="[]"),DictionaryQuery())};assertThrows(IllegalArgumentException::class.java){PublicDictionaryParser.result(result().replace("\"count\":1","\"count\":0"),DictionaryQuery())}}
 @Test fun rejectsRowsFromUnreportedDialectSourcePair(){
  val body=result().replace("\"counts\":[{\"dialect\":\"Jianhe\"","\"counts\":[{\"dialect\":\"Nanwang\"")
  assertThrows(IllegalArgumentException::class.java){PublicDictionaryParser.result(body,DictionaryQuery())}
 }
 @Test fun noRedirectOrPrivateFallback()=runBlocking{
  var observed="";val c=PublicDictionaryClient(PublicDictionaryTransport{path->observed=path;LanguageHttp(200,"application/json",result("[]",0))});assertEquals(0,c.search(DictionaryQuery()).total);assertTrue(observed.startsWith("/api/v1/language/public?"))
  try{PublicDictionaryClient(PublicDictionaryTransport{LanguageHttp(302,"application/json","")}).search(DictionaryQuery());fail("redirect accepted")}catch(e:LanguageUnavailable){}
  try{PublicDictionaryClient(PublicDictionaryTransport{LanguageHttp(404,null,"")}).detail(id);fail("missing accepted")}catch(e:WordUnavailable){}
 }
}
