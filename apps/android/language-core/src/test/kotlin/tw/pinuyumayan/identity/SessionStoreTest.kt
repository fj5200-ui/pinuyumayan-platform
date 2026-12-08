package tw.pinuyumayan.identity
import org.junit.Assert.*;import org.junit.Test
class SessionStoreTest {
 private val receipt = """{"schemaVersion":"1.0.0","generation":"g","level":"passkey","token":"${"a".repeat(43)}","expiresIn":28800}"""
 @Test fun adoptAndValidToken() {
  val s = InMemorySessionStore(); val m = SessionManager(s)
  m.adopt(receipt, 1000L)
  assertEquals("a".repeat(43), m.validToken(2000L))
  assertNull(m.validToken(1000L + 28800L)); assertNotNull(m.validToken(0L)); assertNull(m.validToken(1000L + 28801L))
 }
 @Test fun invalidTokenRejected() {
  val m = SessionManager(InMemorySessionStore())
  try { m.adopt("""{"token":"short"}""", 0L); fail("應拒絕短權杖") } catch (e: IllegalArgumentException) { assertEquals("invalid-token", e.message) }
 }
 @Test fun signOutClears() {
  val m = SessionManager(InMemorySessionStore()); m.adopt(receipt, 0L); m.signOut()
  assertNull(m.validToken(1L))
 }
 @Test fun levelPreserved() {
  val s = InMemorySessionStore(); val m = SessionManager(s); m.adopt(receipt, 0L)
  assertEquals("passkey", s.current()!!.level)
 }
}
