package tw.pinuyumayan.identity
import org.junit.Assert.*;import org.junit.Test
class SessionStoreTest {
 private val receipt = """{"token":"${"a".repeat(43)}","identity":{"level":"passkey","expiresAt":"1970-01-01T08:00:00Z","validationOnly":true}}"""
 @Test fun adoptAndValidToken() {
  val s = InMemorySessionStore(); val m = SessionManager(s)
  m.adopt(receipt, 1000L)
  assertEquals("a".repeat(43), m.validToken(2000L))
  assertNull(m.validToken(28800L)); assertNull(m.validToken(0L)); assertNull(m.validToken(28801L))
 }
 @Test fun invalidTokenRejected() {
  val m = SessionManager(InMemorySessionStore())
  try { m.adopt("""{"token":"short"}""", 0L); fail("應拒絕短權杖") } catch (e: IllegalArgumentException) { assertEquals("invalid-token", e.message) }
 }
 @Test fun rejectsMissingOrExpiredIdentity() {
  val m = SessionManager(InMemorySessionStore())
  try { m.adopt("""{"token":"${"a".repeat(43)}"}""", 1000L); fail("missing identity") } catch (_: IllegalArgumentException) {}
  try { m.adopt(receipt, 28800L); fail("expired") } catch (_: IllegalArgumentException) {}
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
