package tw.pinuyumayan.identity
import org.junit.Test
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
class TransportBoundaryTest {
 @Test fun rejectsCleartextAndEmbeddedCredentialsBeforeNetwork() {
  val t = JdkHttpTransport()
  for (url in listOf("http://127.0.0.1:1", "https://user@127.0.0.1:1", "https://127.0.0.1:1/#fragment")) {
   try { t.execute("GET", url, null, emptyMap()); fail("unsafe endpoint accepted") }
   catch (e: IllegalArgumentException) { assertTrue(e.message.orEmpty().contains("HTTPS identity endpoint required")) }
  }
 }
}
