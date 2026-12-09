package tw.pinuyumayan.pds
import org.junit.Test
import org.junit.Assert.*
class MediaContractJvmTest {
 @Test fun stateMatrix() {
  val expected=setOf(PdsPlaybackState.Ready,PdsPlaybackState.Playing,PdsPlaybackState.Paused)
  for(s in PdsPlaybackState.entries) {
   assertEquals(s in expected,s.canToggle())
   assertEquals(s in expected || s==PdsPlaybackState.Buffering,s.canSetSpeed())
   for(menu in listOf(false,true)) for(focus in listOf(false,true))
    assertEquals(s==PdsPlaybackState.Playing && !menu && !focus,shouldHideVideoControls(s,menu,focus))
  }
 }
 @Test fun speedOptions() { assertEquals(listOf(.5f,.75f,1f,1.25f,1.5f,2f),PdsSpeeds) }
 @Test fun waveform() { assertEquals(listOf(0f,0f,.3f,1f,1f,0f,0f),normalizedWaveform(listOf(-1f,0f,.3f,1f,2f,Float.NaN,Float.POSITIVE_INFINITY))); assertTrue(normalizedWaveform(emptyList()).isEmpty()) }
 @Test fun delay() { assertEquals(1700L,PDS_VIDEO_HIDE_DELAY_MS) }
}
