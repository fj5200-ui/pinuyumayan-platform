package tw.pinuyumayan.media

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** eng-29-04 Media3 引擎整合契約與前景服務治理（JVM 級）。 */
class Media3IntegrationTest {
    private val id = "a".repeat(64)

    @Test
    fun snapshotContractAcceptsValidAndRejectsInvalid() {
        val ok = Media3EngineContract.EngineSnapshot(Media3EngineContract.EnginePlaybackState.Ready, true, 12_000, 90_000, id, 1.0f)
        assertTrue(Media3EngineContract.snapshotOk(ok))
        assertTrue(Media3EngineContract.snapshotOk(ok.copy(currentMediaId = "", state = Media3EngineContract.EnginePlaybackState.Idle)))
        assertFalse(Media3EngineContract.snapshotOk(ok.copy(positionMs = -1)))
        assertFalse(Media3EngineContract.snapshotOk(ok.copy(durationMs = 100, positionMs = 200)))
        assertFalse(Media3EngineContract.snapshotOk(ok.copy(speed = 0.2f)))
        assertFalse(Media3EngineContract.snapshotOk(ok.copy(speed = 4.1f)))
        assertFalse(Media3EngineContract.snapshotOk(ok.copy(currentMediaId = "not-hex")))
    }

    @Test
    fun progressReportOnlyWhenReadyAndPlayingWithDuration() {
        fun snap(state: Media3EngineContract.EnginePlaybackState, pwr: Boolean, dur: Long) =
            Media3EngineContract.EngineSnapshot(state, pwr, 1_000, dur, id, 1.0f)
        assertTrue(Media3EngineContract.canReportProgress(snap(Media3EngineContract.EnginePlaybackState.Ready, true, 90_000)))
        assertFalse(Media3EngineContract.canReportProgress(snap(Media3EngineContract.EnginePlaybackState.Ready, false, 90_000)))
        assertFalse(Media3EngineContract.canReportProgress(snap(Media3EngineContract.EnginePlaybackState.Buffering, true, 90_000)))
        assertFalse(Media3EngineContract.canReportProgress(snap(Media3EngineContract.EnginePlaybackState.Ready, true, 0)))
    }

    @Test
    fun transitionsAllowRebufferingAndReplayAfterEnded() {
        val states = Media3EngineContract.EnginePlaybackState.values()
        for (to in states) {
            assertTrue("Idle->$to", Media3EngineContract.transitionAllowed(Media3EngineContract.EnginePlaybackState.Idle, to))
            assertTrue("Ready->$to", Media3EngineContract.transitionAllowed(Media3EngineContract.EnginePlaybackState.Ready, to))
        }
        assertTrue(Media3EngineContract.transitionAllowed(Media3EngineContract.EnginePlaybackState.Ended, Media3EngineContract.EnginePlaybackState.Ready))
        assertTrue(Media3EngineContract.transitionAllowed(Media3EngineContract.EnginePlaybackState.Ended, Media3EngineContract.EnginePlaybackState.Buffering))
        assertTrue(Media3EngineContract.transitionAllowed(Media3EngineContract.EnginePlaybackState.Ended, Media3EngineContract.EnginePlaybackState.Idle))
        assertEquals(4, Media3EngineContract.ordered().size)
    }

    @Test
    fun queueItemAndRangeContractAlignedWithPlaybackQueue() {
        assertTrue(Media3EngineContract.queueItemAdmissible(id, "https://media.example.invalid/a.mp4"))
        assertFalse(Media3EngineContract.queueItemAdmissible("short", "https://media.example.invalid/a.mp4"))
        assertFalse(Media3EngineContract.queueItemAdmissible(id, "http://media.example.invalid/a.mp4"))
        val ready = Media3EngineContract.EngineSnapshot(Media3EngineContract.EnginePlaybackState.Ready, true, 0, 1, id, 1.0f)
        val buffering = ready.copy(state = Media3EngineContract.EnginePlaybackState.Buffering)
        val ended = ready.copy(state = Media3EngineContract.EnginePlaybackState.Ended)
        assertTrue(Media3EngineContract.rangeRequestNeeded(ready, offlineCopy = false))
        assertTrue(Media3EngineContract.rangeRequestNeeded(buffering, offlineCopy = false))
        assertFalse(Media3EngineContract.rangeRequestNeeded(ended, offlineCopy = false))
        assertFalse(Media3EngineContract.rangeRequestNeeded(ready, offlineCopy = true))
    }

    @Test
    fun foregroundServiceGovernanceFollowsBackgroundPolicy() {
        // 音訊背景續播：需前景服務（從前景播放過渡）
        assertEquals(ForegroundServiceGovernance.Decision.StartForeground,
            ForegroundServiceGovernance.serviceDecision(BackgroundPlaybackPolicy.AppPhase.Background, BackgroundPlaybackPolicy.ContentKind.Audio, playing = true, queueSize = 3))
        // 視訊退背景暫停：停止前景服務
        assertEquals(ForegroundServiceGovernance.Decision.StopForeground,
            ForegroundServiceGovernance.serviceDecision(BackgroundPlaybackPolicy.AppPhase.Background, BackgroundPlaybackPolicy.ContentKind.Video, playing = false, queueSize = 3))
        // 前景播放中：保持
        assertEquals(ForegroundServiceGovernance.Decision.KeepForeground,
            ForegroundServiceGovernance.serviceDecision(BackgroundPlaybackPolicy.AppPhase.Foreground, BackgroundPlaybackPolicy.ContentKind.Audio, playing = true, queueSize = 1))
        // 前景但無播放且無佇列：停止
        assertEquals(ForegroundServiceGovernance.Decision.StopForeground,
            ForegroundServiceGovernance.serviceDecision(BackgroundPlaybackPolicy.AppPhase.Foreground, BackgroundPlaybackPolicy.ContentKind.Audio, playing = false, queueSize = 0))
    }

    @Test
    fun invalidSnapshotsCannotReportProgressOrRequestRange() {
        val ready=Media3EngineContract.EngineSnapshot(Media3EngineContract.EnginePlaybackState.Ready,true,10,100,id,1f)
        for (bad in listOf(ready.copy(currentMediaId=""),ready.copy(positionMs=101),ready.copy(speed=Float.NaN))) {
            assertFalse(Media3EngineContract.canReportProgress(bad))
            assertFalse(Media3EngineContract.rangeRequestNeeded(bad,false))
        }
    }

    @Test
    fun mediaUrisAndBackgroundVideoFailClosed() {
        for (bad in listOf("https://","https://user@media.example.invalid/a","https://media.example.invalid:444/a","https://media.example.invalid/a#private")) {
            assertFalse(Media3EngineContract.queueItemAdmissible(id,bad))
            assertTrue(runCatching { PlaybackQueue.create(listOf(QueueItem(id,bad))) }.isFailure)
        }
        assertEquals(ForegroundServiceGovernance.Decision.StopForeground,
            ForegroundServiceGovernance.serviceDecision(BackgroundPlaybackPolicy.AppPhase.Background,BackgroundPlaybackPolicy.ContentKind.Video,true,3))
    }

    @Test
    fun notificationActionsMirrorPolicyAndRequireService() {
        val bg = ForegroundServiceGovernance.notificationActions(BackgroundPlaybackPolicy.AppPhase.Background, playing = true)
        assertTrue(bg.contains(BackgroundPlaybackPolicy.PlayerAction.Pause))
        assertFalse(bg.contains(BackgroundPlaybackPolicy.PlayerAction.Seek))
        val fg = ForegroundServiceGovernance.notificationActions(BackgroundPlaybackPolicy.AppPhase.Foreground, playing = true)
        assertTrue(fg.contains(BackgroundPlaybackPolicy.PlayerAction.Seek))
        assertTrue(ForegroundServiceGovernance.notificationRequired(ForegroundServiceGovernance.Decision.StartForeground))
        assertFalse(ForegroundServiceGovernance.notificationRequired(ForegroundServiceGovernance.Decision.StopForeground))
    }

    @Test
    fun videoDecoderReleasedOnBackgroundButNotInPip() {
        assertFalse(ForegroundServiceGovernance.decoderReleaseOnBackground(BackgroundPlaybackPolicy.AppPhase.Foreground, BackgroundPlaybackPolicy.ContentKind.Video, pip = false))
        assertFalse(ForegroundServiceGovernance.decoderReleaseOnBackground(BackgroundPlaybackPolicy.AppPhase.Background, BackgroundPlaybackPolicy.ContentKind.Video, pip = true))
        assertTrue(ForegroundServiceGovernance.decoderReleaseOnBackground(BackgroundPlaybackPolicy.AppPhase.Background, BackgroundPlaybackPolicy.ContentKind.Video, pip = false))
        assertFalse(ForegroundServiceGovernance.decoderReleaseOnBackground(BackgroundPlaybackPolicy.AppPhase.Background, BackgroundPlaybackPolicy.ContentKind.Audio, pip = false))
    }

    @Test
    fun resumeIntegratesWithProgressReporting() {
        val now = 1_000_000L
        val snap = Media3EngineContract.EngineSnapshot(Media3EngineContract.EnginePlaybackState.Ready, true, 40_000, 100_000, id, 1.0f)
        if (Media3EngineContract.canReportProgress(snap)) {
            val p = PlaybackResume.Progress(mediaId = snap.currentMediaId, positionMs = snap.positionMs, durationMs = snap.durationMs, updatedAtMs = now)
            assertTrue(PlaybackResume.shouldPersist(p.mediaId, p.positionMs, p.durationMs))
            assertEquals(40_000L, PlaybackResume.resumePosition(p, now + 60_000))
        }
        // 看畢不恢復
        val done = Media3EngineContract.EngineSnapshot(Media3EngineContract.EnginePlaybackState.Ready, true, 99_000, 100_000, id, 1.0f)
        assertFalse(PlaybackResume.shouldPersist(done.currentMediaId, done.positionMs, done.durationMs))
        assertNull(PlaybackResume.resumePosition(null, now))
    }
    @Test
    fun persistedProgressRejectsEarlyCompletedInvalidAndPausedSamples() {
        val ready=Media3EngineContract.EngineSnapshot(Media3EngineContract.EnginePlaybackState.Ready,true,40_000,100_000,id,1f)
        val progress=Media3EngineContract.resumableProgress(ready,1_000_000)
        assertEquals(40_000L,PlaybackResume.resumePosition(progress,1_001_000))
        for(bad in listOf(ready.copy(positionMs=4_999),ready.copy(positionMs=95_000),ready.copy(playWhenReady=false),ready.copy(durationMs=0),ready.copy(speed=Float.NaN)))
            assertNull(Media3EngineContract.resumableProgress(bad,1_000_000))
        assertNull(Media3EngineContract.resumableProgress(ready,-1))
    }
}
