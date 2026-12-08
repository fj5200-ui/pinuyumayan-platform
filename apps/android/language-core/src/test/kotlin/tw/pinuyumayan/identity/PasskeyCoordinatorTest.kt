package tw.pinuyumayan.identity
import org.junit.Assert.*;import org.junit.Test
class FakeBridge : PasskeyBridge {
 var assertion = """{"id":"${"c".repeat(48)}","rawId":"${"c".repeat(48)}","type":"public-key","response":{"clientDataJSON":"x","authenticatorData":"y","signature":"z"}}"""
 override fun create(optionsJson: String): String = """{"id":"${"k".repeat(48)}","rawId":"${"k".repeat(48)}","type":"public-key","response":{"clientDataJSON":"a","attestationObject":"b"}}"""
 override fun getAssertion(optionsJson: String): String = assertion
}
class PasskeyCoordinatorTest {
 private val good = """{"challenge":"${"d".repeat(64)}","rpId":"pinuyumayan.tw","timeout":60000}"""
 @Test fun registrationRequiresServerOptions() {
  val c = PasskeyCoordinator("pinuyumayan.tw", FakeBridge())
  try { c.register("""{"rpId":"pinuyumayan.tw"}"""); fail("missing challenge") } catch (_: IllegalArgumentException) {}
  assertTrue(c.register(good).contains("attestationObject"))
 }
 @Test fun registerReceiptValidation() {
  val c = PasskeyCoordinator("pinuyumayan.tw", FakeBridge())
  assertTrue(c.handleRegisterReceipt("""{"schemaVersion":"1.0.0","generation":"g","status":"registered","credentialId":"${"k".repeat(48)}","deviceLabel":"手機"}"""))
  assertFalse(c.handleRegisterReceipt("""{"status":"failed","credentialId":"${"k".repeat(48)}"}"""))
  assertFalse(c.handleRegisterReceipt("""{"status":"registered","credentialId":"short"}"""))
 }
 @Test fun assertionRequiresStrongChallenge() {
  val c = PasskeyCoordinator("pinuyumayan.tw", FakeBridge())
  try { c.assertFor("""{"challenge":"short","rpId":"pinuyumayan.tw"}"""); fail("弱挑戰應拒絕") } catch (e: IllegalArgumentException) { assertEquals("weak-challenge", e.message) }
 }
 @Test fun rpIdMismatchRejected() {
  val c = PasskeyCoordinator("pinuyumayan.tw", FakeBridge())
  try { c.assertFor("""{"challenge":"${"d".repeat(64)}","rpId":"evil.example"}"""); fail("rpId 不符應拒絕") } catch (e: IllegalArgumentException) { assertEquals("rp-id-mismatch", e.message) }
 }
 @Test fun loginInputBuildsContract() {
  val c = PasskeyCoordinator("pinuyumayan.tw", FakeBridge())
  val i = c.loginInput("user@pinuyumayan.tw", good)
  assertEquals("user@pinuyumayan.tw", i.identifier); assertEquals(48, (i.credential["id"] as String).length)
 }
}
