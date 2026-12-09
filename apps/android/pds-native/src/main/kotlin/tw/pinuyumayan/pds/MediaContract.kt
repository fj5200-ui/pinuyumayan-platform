package tw.pinuyumayan.pds

enum class PdsPlaybackState { NoSource, Ready, Playing, Paused, Buffering, Error }
val PdsSpeeds = listOf(.5f,.75f,1f,1.25f,1.5f,2f)
fun PdsPlaybackState.canToggle() = this in setOf(PdsPlaybackState.Ready,PdsPlaybackState.Playing,PdsPlaybackState.Paused)
fun PdsPlaybackState.canSetSpeed() = canToggle() || this == PdsPlaybackState.Buffering
fun normalizedWaveform(samples:List<Float>): List<Float> = samples.map { if(it.isFinite())it.coerceIn(0f,1f) else 0f }
const val PDS_VIDEO_HIDE_DELAY_MS = 1700L
fun shouldHideVideoControls(state:PdsPlaybackState, menuOpen:Boolean, controlFocused:Boolean) =
    state==PdsPlaybackState.Playing && !menuOpen && !controlFocused
