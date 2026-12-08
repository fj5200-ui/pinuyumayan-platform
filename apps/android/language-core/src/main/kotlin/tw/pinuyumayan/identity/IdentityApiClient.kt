// 原生 API client（eng-29-03）：以可注入 Transport 支撐單元測試；預設 HttpsURLConnection 實作（Android 相容）。
// eng-08-04 修正：原 JdkHttpTransport 使用 java.net.http（Android 無此 API），改為 HttpURLConnection，介面不變。
package tw.pinuyumayan.identity
import com.google.gson.Gson
import java.net.HttpURLConnection
import java.net.URI
import java.time.Duration
data class TransportResponse(val status: Int, val body: String?)
interface HttpTransport { fun execute(method: String, url: String, body: String?, headers: Map<String, String>): TransportResponse }
class JdkHttpTransport(private val connectTimeout: Duration = Duration.ofSeconds(10), private val readTimeout: Duration = Duration.ofSeconds(20)) : HttpTransport {
 override fun execute(method: String, url: String, body: String?, headers: Map<String, String>): TransportResponse {
  val endpoint = URI.create(url)
  require(endpoint.scheme.equals("https", ignoreCase = true) && endpoint.host != null && endpoint.userInfo == null && endpoint.fragment == null) { "HTTPS identity endpoint required" }
  val conn = (endpoint.toURL().openConnection() as HttpURLConnection).apply {
   connectTimeout = this@JdkHttpTransport.connectTimeout.toMillis().toInt()
   readTimeout = this@JdkHttpTransport.readTimeout.toMillis().toInt()
   requestMethod = method
   instanceFollowRedirects = false
   headers.forEach { (k, v) -> setRequestProperty(k, v) }
   if (body != null && method != "GET" && method != "DELETE") {
    doOutput = true
    setRequestProperty("content-length", body.toByteArray(Charsets.UTF_8).size.toString())
   }
  }
  try {
   if (body != null && method != "GET" && method != "DELETE") conn.outputStream.use { it.write(body.toByteArray(Charsets.UTF_8)) }
   val status = conn.responseCode
   val stream = if (status in 200..299) conn.inputStream else conn.errorStream
   val text = stream?.use { it.readBytes().toString(Charsets.UTF_8) }
   return TransportResponse(status, text)
  } finally {
   conn.disconnect()
  }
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
