// 實機 Keystore（eng-29-03）：AndroidKeyStore 硬體背書金鑰，僅於 AGP 建置編譯（JVM 測試床排除本檔）。
package tw.pinuyumayan.identity
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec
class AndroidKeystoreBox(private val keystore: String = "AndroidKeyStore") : KeyBox {
 private fun keyFor(alias: String): SecretKey {
  val ks = KeyStore.getInstance(keystore).apply { load(null) }
  (ks.getEntry(alias, null) as? KeyStore.SecretKeyEntry)?.let { return it.secretKey }
  val g = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, keystore)
  g.init(KeyGenParameterSpec.Builder(alias, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
   .setBlockModes(KeyProperties.BLOCK_MODE_GCM).setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
   .setKeySize(256).build())
  return g.generateKey()
 }
 override fun seal(alias: String, plain: ByteArray): ByteArray {
  val c = Cipher.getInstance("AES/GCM/NoPadding")
  c.init(Cipher.ENCRYPT_MODE, keyFor(alias))
  val iv = c.iv
  require(iv.size == 12) { "invalid-iv" }
  return iv + c.doFinal(plain)
 }
 override fun open(alias: String, blob: ByteArray): ByteArray {
  require(blob.size >= 28) { "blob-too-short" }
  val ks = KeyStore.getInstance(keystore).apply { load(null) }
  val key = (ks.getEntry(alias, null) as? KeyStore.SecretKeyEntry)?.secretKey
   ?: throw IllegalArgumentException("unknown-alias")
  val iv = blob.copyOfRange(0, 12); val ct = blob.copyOfRange(12, blob.size)
  val c = Cipher.getInstance("AES/GCM/NoPadding")
  c.init(Cipher.DECRYPT_MODE, key, GCMParameterSpec(128, iv))
  return c.doFinal(ct)
 }
 override fun exists(alias: String): Boolean {
  val ks = KeyStore.getInstance(keystore).apply { load(null) }
  return ks.containsAlias(alias)
 }
}
