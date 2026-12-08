package tw.pinuyumayan.identity
import org.junit.Assert.*;import org.junit.Test
class RecordingTransport : HttpTransport {
 val calls = mutableListOf<Triple<String, String, Map<String, String>>>(); var body: String? = null; var nextBody: String? = null
 var status = 200; var respondBody: String? = "{}"
 override fun execute(method: String, url: String, body: String?, headers: Map<String, String>): TransportResponse {
  calls.add(Triple(method, url, headers)); this.body = body; return TransportResponse(status, respondBody)
 }
}
class IdentityApiClientTest {
 private fun client(t: RecordingTransport) = IdentityApiClient("https://api.pinuyumayan.tw/", t, generation = "g1")
 @Test fun registerPayloadAndPath() {
  val t = RecordingTransport(); val c = client(t)
  val r = c.register(RegisterInput("user@pinuyumayan.tw", "示範", "correct-horse-battery", true))
  assertEquals(200, r.status); val (_, url, h) = t.calls[0]
  assertEquals("https://api.pinuyumayan.tw/register", url); assertEquals("POST", t.calls[0].first)
  assertEquals("application/json", h["content-type"]); assertEquals("g1", h["x-pinu-generation"])
  assertTrue(t.body!!.contains("\"identifier\":\"user@pinuyumayan.tw\"")); assertTrue(t.body!!.contains("displayName")); assertTrue(t.body!!.contains("\"acceptTerms\":true"))
 }
 @Test fun otpAndPasskeyEndpoints() {
  val t = RecordingTransport(); val c = client(t)
  c.verify(OtpVerifyInput("user@pinuyumayan.tw", "123456")); assertTrue(t.body!!.contains("\"identifier\":")); assertFalse(t.body!!.contains("pendingId")); c.passkeyLoginOptions("user@pinuyumayan.tw")
  assertTrue(t.calls[0].second.endsWith("/register/verify")); assertTrue(t.calls[1].second.endsWith("/login/passkey/options"))
  assertTrue(t.calls[1].third["content-type"] != null)
 }
 @Test fun authHeaderOnMemberCalls() {
  val t = RecordingTransport(); val c = client(t)
  c.devices("a".repeat(43)); c.requestDevice("a".repeat(43), DeviceRequestInput("手機"))
  c.approveDevice("a".repeat(43), "req-1", DeviceActionInput("b".repeat(43)))
  assertTrue(t.calls[0].second.endsWith("/member/devices"))
  assertEquals("Bearer " + "a".repeat(43), t.calls[0].third["authorization"])
  assertTrue(t.calls[2].second.endsWith("/member/devices/req-1/approve"))
  assertTrue(t.body!!.contains("stepUpToken"))
 }
 @Test fun baseUrlTrailingSlashNormalized() {
  val t = RecordingTransport(); client(t).devices("a".repeat(43))
  assertFalse(t.calls[0].second.contains("//member"))
 }
}
