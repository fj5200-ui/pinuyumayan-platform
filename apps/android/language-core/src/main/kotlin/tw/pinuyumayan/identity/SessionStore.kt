// Session 管理（eng-29-03）：權杖僅存於 store，過期即視為無效；不入 DNS/日誌。
package tw.pinuyumayan.identity
import com.google.gson.Gson
interface SessionStore { fun save(t: SessionToken); fun current(): SessionToken?; fun clear() }
data class SessionToken(val value: String, val level: String, val expiresAtEpochSec: Long)
class InMemorySessionStore : SessionStore {
 @Volatile private var t: SessionToken? = null
 override fun save(t: SessionToken) { synchronized(this) { this.t = t } }
 override fun current(): SessionToken? = synchronized(this) { t }
 override fun clear() { synchronized(this) { t = null } }
}
class SessionManager(private val store: SessionStore, private val gson: Gson = Gson()) {
 fun adopt(receiptJson: String, nowEpochSec: Long): SessionToken {
  val m = gson.fromJson(receiptJson, Map::class.java) as Map<*, *>
  val token = m["token"] as? String ?: throw IllegalArgumentException("missing-token")
  if (!IdentityContract.isToken(token)) throw IllegalArgumentException("invalid-token")
  val level = (m["level"] as? String) ?: "password"
  val expiresIn = (m["expiresIn"] as? Double)?.toLong() ?: 28800L
  val t = SessionToken(token, level, nowEpochSec + expiresIn)
  store.save(t); return t
 }
 fun validToken(nowEpochSec: Long): String? {
  val t = store.current() ?: return null
  if (nowEpochSec >= t.expiresAtEpochSec) return null
  return t.value
 }
 fun signOut() { store.clear() }
}
