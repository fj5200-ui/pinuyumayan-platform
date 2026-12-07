package tw.pinuyumayan.search
import org.junit.Assert.*
import org.junit.Test
import kotlinx.coroutines.runBlocking
class PublicSearchTest {
 private val id="a".repeat(64)
 private val hit="""{"kind":"language","id":"ID","routeKey":"ID","title":"e\u0301","excerpt":"Fixture only","category":"ilrdf","dialect":"Jianhe","publishedAt":"2026-12-07T03:00:00.000Z","score":100}""".replace("ID",id)
 private fun response(items:String="["+hit+"]",total:Int=1,scope:String="public",language:Int=total)= """{"schemaVersion":"1.0.0","generation":"rebuild-20261206-1820","scope":"SCOPE","total":TOTAL,"page":1,"limit":20,"facets":[{"kind":"culture","count":0},{"kind":"places","count":0},{"kind":"language","count":LANG},{"kind":"events","count":0},{"kind":"news","count":0}],"items":ITEMS}""".replace("SCOPE",scope).replace("TOTAL",total.toString()).replace("LANG",language.toString()).replace("ITEMS",items)
 @Test fun literalTermsAndPath(){assertEquals(listOf("文化 歷史","é","%_"),parseSearchTerms("\"文化 歷史\" e\u0301 %_"));assertTrue(SearchQuery(" e\u0301 ",SearchKind.language,SearchDialect.Jianhe).path().contains("q=%C3%A9"));assertTrue(SearchQuery(sort=SearchSort.NAME).path().contains("sort=name"));assertThrows(IllegalArgumentException::class.java){parseSearchTerms("\"unclosed")};assertThrows(IllegalArgumentException::class.java){SearchQuery(kind=SearchKind.news,dialect=SearchDialect.Jianhe)}}
 @Test fun preservesExactPublicResult(){val r=PublicSearchParser.parse(response(),SearchQuery());assertEquals(1L,r.total);assertEquals("e\u0301",r.items.single().title);assertEquals(id,r.items.single().target.routeKey)}
 @Test fun rejectsPrivateAndMismatch(){for(raw in listOf(response(scope="private"),response(total=2),response(language=0),response().replace("\"routeKey\":\""+id+"\"","\"routeKey\":\"https://invalid.example\""),response().replace("\"score\":100","\"score\":100,\"secret\":\"fixture\"")))assertThrows(IllegalArgumentException::class.java){PublicSearchParser.parse(raw,SearchQuery())};assertThrows(IllegalArgumentException::class.java){PublicSearchParser.parse(response(),SearchQuery(kind=SearchKind.news))};assertThrows(IllegalArgumentException::class.java){PublicSearchParser.parse(response(),SearchQuery(dialect=SearchDialect.Nanwang))}}
 @Test fun duplicateAndOutOfRange(){assertThrows(IllegalArgumentException::class.java){PublicSearchParser.parse(response("["+hit+","+hit+"]",2),SearchQuery())};val r=PublicSearchParser.parse(response("[]",1).replace("\"page\":1","\"page\":2"),SearchQuery(page=2));assertEquals(1L,r.total);assertTrue(r.items.isEmpty())}
 @Test fun transportNoRedirectOrPrivateFallback()=runBlocking{var path="";val c=PublicSearchClient(SearchTransport{path=it;SearchHttp(200,"application/json",response("[]",0))});assertEquals(0L,c.search(SearchQuery()).total);assertTrue(path.startsWith("/api/v1/search/public?"));try{PublicSearchClient(SearchTransport{SearchHttp(302,"application/json","")}).search(SearchQuery());fail("redirect accepted")}catch(e:SearchUnavailable){}}

 @Test fun rejectsCrossKindFacetMismatchInBothVersions(){
  val second=hit.replace(id,"b".repeat(64))
  val v1=response("["+hit+","+second+"]",2,language=1).replace("\"kind\":\"culture\",\"count\":0","\"kind\":\"culture\",\"count\":1")
  val v11=v1.replace("1.0.0","1.1.0").replace("{\"kind\":\"news\",\"count\":0}","{\"kind\":\"news\",\"count\":0},{\"kind\":\"knowledge\",\"count\":0}")
  for(raw in listOf(v1,v11))assertThrows(IllegalArgumentException::class.java){PublicSearchParser.parse(raw,SearchQuery())}
  assertEquals(2L,PublicSearchParser.parse(response("["+hit+","+second+"]",2),SearchQuery()).total)
 }
 @Test fun quotedControlCharactersRejected(){
  assertThrows(IllegalArgumentException::class.java){parseSearchTerms("\"a\tb\"")}
  assertEquals(listOf("a","b"),parseSearchTerms("a\tb"))
  assertEquals(listOf("a b"),parseSearchTerms("\"a b\""))
 }
}
