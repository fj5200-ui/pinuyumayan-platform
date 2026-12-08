// Passkey 協調器（eng-29-03）：平台驗證器橋接，挑戰長度與 rpId 綁定驗證；實際 Credential Manager 呼叫由 Bridge 注入。
package tw.pinuyumayan.identity
import com.google.gson.Gson
interface PasskeyBridge { fun create(optionsJson: String): String; fun getAssertion(optionsJson: String): String }
class PasskeyCoordinator(private val rpId: String, private val bridge: PasskeyBridge, private val gson: Gson = Gson()) {
 private fun validateOptions(optionsJson: String): Map<*, *> {
  val m = gson.fromJson(optionsJson, Map::class.java) as Map<*, *>
  val ch = m["challenge"] as? String ?: throw IllegalArgumentException("missing-challenge")
  if (ch.length < 32) throw IllegalArgumentException("weak-challenge")
  val rp = (m["rpId"] as? String) ?: ((m["rp"] as? Map<*, *>)?.get("id") as? String)
  if (rp != rpId) throw IllegalArgumentException("rp-id-mismatch")
  return m
 }
 fun register(optionsJson: String): String {
  validateOptions(optionsJson)
  return bridge.create(optionsJson)
 }
 fun handleRegisterReceipt(receiptJson: String): Boolean {
  val m = gson.fromJson(receiptJson, Map::class.java) as Map<*, *>
  return m["status"] == "registered" && ((m["credentialId"] as? String)?.length ?: 0) >= 32
 }
 fun assertFor(optionsJson: String): String {
  validateOptions(optionsJson)
  return bridge.getAssertion(optionsJson)
 }
 fun loginInput(identifier: String, optionsJson: String): PasskeyLoginInput {
  validateOptions(optionsJson)
  val assertion = gson.fromJson(bridge.getAssertion(optionsJson), Map::class.java) as Map<*, *>
  @Suppress("UNCHECKED_CAST")
  val cred = assertion as Map<String, Any>
  if ((cred["id"] as? String).isNullOrEmpty()) throw IllegalArgumentException("assertion-missing-id")
  return PasskeyLoginInput(identifier, cred)
 }
}
