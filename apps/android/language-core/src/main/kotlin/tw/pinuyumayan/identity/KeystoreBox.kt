// 金鑰保管抽象（eng-29-03）：AES-256-GCM，IV 前置；JVM 測試床以記憶體金鑰環驗證語意，
// 實機替換為 AndroidKeystoreBox（另檔，AndroidKeyStore 硬體背書）。
package tw.pinuyumayan.identity
import java.security.SecureRandom
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.SecretKeySpec
interface KeyBox { fun seal(alias: String, plain: ByteArray): ByteArray; fun open(alias: String, blob: ByteArray): ByteArray; fun exists(alias: String): Boolean }
class AesGcmKeyBox(private val keyRing: MutableMap<String, SecretKey> = mutableMapOf()) : KeyBox {
 private val rng = SecureRandom()
 private fun keyFor(alias: String): SecretKey = keyRing.getOrPut(alias) {
  val g = KeyGenerator.getInstance("AES"); g.init(256); g.generateKey()
 }
 override fun seal(alias: String, plain: ByteArray): ByteArray {
  val iv = ByteArray(12); rng.nextBytes(iv)
  val c = Cipher.getInstance("AES/GCM/NoPadding")
  c.init(Cipher.ENCRYPT_MODE, keyFor(alias), GCMParameterSpec(128, iv))
  val ct = c.doFinal(plain)
  return iv + ct
 }
 override fun open(alias: String, blob: ByteArray): ByteArray {
  if (!keyRing.containsKey(alias)) throw IllegalArgumentException("unknown-alias")
  if (blob.size < 28) throw IllegalArgumentException("blob-too-short")
  val iv = blob.copyOfRange(0, 12); val ct = blob.copyOfRange(12, blob.size)
  val c = Cipher.getInstance("AES/GCM/NoPadding")
  c.init(Cipher.DECRYPT_MODE, keyRing.getValue(alias), GCMParameterSpec(128, iv))
  return c.doFinal(ct)
 }
 override fun exists(alias: String): Boolean = keyRing.containsKey(alias)
}
fun aesKeyFromBytes(raw: ByteArray): SecretKey = SecretKeySpec(raw, "AES")
