// SSO（eng-29-03）：與 Web 共用登入——從 WebView Cookie 取得既有 session 權杖並納入本機 SessionStore。
package tw.pinuyumayan.identity
interface CookieJar { fun cookiesFor(domain: String): Map<String, String> }
class SsoBridge(private val jar: CookieJar, private val webDomain: String = "pinuyumayan.tw", private val sessionCookie: String = "pinu_session") {
 fun adoptWebSession(): String? {
  val v = jar.cookiesFor(webDomain)[sessionCookie] ?: return null
  if (!IdentityContract.isToken(v)) return null
  return v
 }
}
