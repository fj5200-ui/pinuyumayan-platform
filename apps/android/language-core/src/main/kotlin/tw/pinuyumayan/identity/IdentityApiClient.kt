// 原生 API client（eng-29-03）：以可注入 Transport 支撐單元測試；預設 JDK HttpClient 實作。
package tw.pinuyumayan.identity
import com.google.gson.Gson
import java.net.URI
import java.net.http.HttpClient
import java.net.http.HttpRequest
import java.net.http.HttpResponse
import java.time.Duration
data class TransportResponse(val status: Int, val body: String?)
interface HttpTransport { fun execute(method: String, url: String, body: String?, headers: Map<String, String>): TransportResponse }
class JdkHttpTransport(private val client: HttpClient = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(10)).build()) : HttpTransport {
 override fun execute(method: String, url: String, body: String?, headers: Map<String, String>): TransportResponse {
  val b = HttpRequest.newBuilder().uri(URI.create(url)).timeout(Duration.ofSeconds(20))
  headers.forEach { (k, v) -> b.header(k, v) }
  when (method) { "POST" -> b.POST(HttpRequest.BodyPublishers.ofString(body ?: "")); "PUT" -> b.PUT(HttpRequest.BodyPublishers.ofString(body ?: "")); "DELETE" -> b.DELETE(); else -> b.GET() }
  val r = client.send(b.build(), HttpResponse.BodyHandlers.ofString())
  return TransportResponse(r.statusCode(), r.body())
 }
}
class IdentityApiClient(
 private val baseUrl: String,
 private val transport: HttpTransport,
 private val generation: String = "",
 private val gson: Gson = Gson()
) {
 private fun base(): String = baseUrl.trimEnd('/')
 private fun call(method: String, path: String, body: Any?, token: String?): TransportResponse {
  val h = mutableMapOf("accept" to "application/json")
  if (body != null) h["content-type"] = "application/json"
  if (generation.isNotEmpty()) h["x-pinu-generation"] = generation
  if (token != null) h["authorization"] = "Bearer $token"
  return transport.execute(method, base() + path, if (body == null) null else gson.toJson(body), h)
 }
 private fun post(path: String, body: Any?, token: String? = null) = call("POST", path, body, token)
 fun register(i: RegisterInput) = post(IdentityContract.REGISTER, i)
 fun resend(i: OtpResendInput) = post(IdentityContract.REGISTER_RESEND, i)
 fun verify(i: OtpVerifyInput) = post(IdentityContract.REGISTER_VERIFY, i)
 fun passkeyLoginOptions(identifier: String) = post(IdentityContract.LOGIN_PASSKEY_OPTIONS, mapOf("identifier" to identifier))
 fun passkeyLogin(i: PasskeyLoginInput) = post(IdentityContract.LOGIN_PASSKEY, i)
 fun stepUp(token: String, i: StepUpInput) = post(IdentityContract.STEP_UP, i, token)
 fun recoveryCodes(token: String, stepUpToken: String) = post(IdentityContract.RECOVERY_CODES, mapOf("stepUpToken" to stepUpToken), token)
 fun devices(token: String) = call("GET", IdentityContract.DEVICES, null, token)
 fun requestDevice(token: String, i: DeviceRequestInput) = post(IdentityContract.DEVICES, i, token)
 fun approveDevice(token: String, id: String, i: DeviceActionInput) = post(IdentityContract.deviceApprove(id), i, token)
 fun revokeDevice(token: String, id: String, i: DeviceActionInput) = post(IdentityContract.deviceRevoke(id), i, token)
}
