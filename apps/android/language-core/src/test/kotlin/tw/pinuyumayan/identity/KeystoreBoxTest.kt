package tw.pinuyumayan.identity
import org.junit.Assert.*;import org.junit.Test
class KeystoreBoxTest {
 @Test fun sealOpenRoundtrip() {
  val k = AesGcmKeyBox(); val plain = "會員重驗權杖種子".toByteArray()
  val blob = k.seal("stepup", plain)
  assertFalse(blob.contentEquals(plain)); assertEquals(plain.size + 12 + 16, blob.size)
  assertArrayEquals(plain, k.open("stepup", blob))
 }
 @Test fun uniqueIvPerSeal() {
  val k = AesGcmKeyBox(); val a = k.seal("x", byteArrayOf(1, 2, 3)); val b = k.seal("x", byteArrayOf(1, 2, 3))
  assertFalse(a.contentEquals(b))
 }
 @Test fun aliasIsolationAndExistence() {
  val k = AesGcmKeyBox(); val blob = k.seal("a1", byteArrayOf(9, 9))
  try { k.open("a2", blob); fail("不同 alias 不應可解") } catch (e: Exception) { assertTrue(e is javax.crypto.AEADBadTagException || e is Exception) }
  assertTrue(k.exists("a1")); assertFalse(k.exists("a2"))
 }
 @Test fun tamperRejected() {
  val k = AesGcmKeyBox(); val blob = k.seal("t", byteArrayOf(1, 1, 1, 1))
  blob[blob.size - 1] = (blob[blob.size - 1].toInt() xor 1).toByte()
  try { k.open("t", blob); fail("竄改應拒絕") } catch (e: javax.crypto.AEADBadTagException) { /* 預期 */ }
 }
}
