package tw.pinuyumayan.media

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** eng-29-04 背景播放治理邊界：音訊背景續播、視訊退背景暫停、動作白名單、前景服務存續。 */
class BackgroundPlaybackPolicyTest {
    @Test
    fun foregroundAllowsBothKinds() {
        assertTrue(BackgroundPlaybackPolicy.continuePlayback(BackgroundPlaybackPolicy.AppPhase.Foreground, BackgroundPlaybackPolicy.ContentKind.Audio).allowed)
        assertTrue(BackgroundPlaybackPolicy.continuePlayback(BackgroundPlaybackPolicy.AppPhase.Foreground, BackgroundPlaybackPolicy.ContentKind.Video).allowed)
    }

    @Test
    fun pictureInPictureKeepsVideo() {
        val d = BackgroundPlaybackPolicy.continuePlayback(BackgroundPlaybackPolicy.AppPhase.PictureInPicture, BackgroundPlaybackPolicy.ContentKind.Video)
        assertTrue(d.allowed)
    }

    @Test
    fun backgroundAllowsAudioOnly() {
        assertTrue(
            BackgroundPlaybackPolicy.continuePlayback(BackgroundPlaybackPolicy.AppPhase.Background, BackgroundPlaybackPolicy.ContentKind.Audio).allowed
        )
        val video = BackgroundPlaybackPolicy.continuePlayback(BackgroundPlaybackPolicy.AppPhase.Background, BackgroundPlaybackPolicy.ContentKind.Video)
        assertFalse(video.allowed)
        assertTrue(video.reason.contains("pip"))
    }

    @Test
    fun foregroundActionsIncludeSeekAndRepeat() {
        val playing = BackgroundPlaybackPolicy.allowedActions(BackgroundPlaybackPolicy.AppPhase.Foreground, playing = true)
        assertEquals(
            setOf(
                BackgroundPlaybackPolicy.PlayerAction.Pause,
                BackgroundPlaybackPolicy.PlayerAction.Stop,
                BackgroundPlaybackPolicy.PlayerAction.Next,
                BackgroundPlaybackPolicy.PlayerAction.Previous,
                BackgroundPlaybackPolicy.PlayerAction.Seek,
                BackgroundPlaybackPolicy.PlayerAction.SetRepeat
            ),
            playing
        )
        val paused = BackgroundPlaybackPolicy.allowedActions(BackgroundPlaybackPolicy.AppPhase.Foreground, playing = false)
        assertTrue(BackgroundPlaybackPolicy.PlayerAction.Play in paused)
        assertTrue(BackgroundPlaybackPolicy.PlayerAction.Pause !in paused)
    }

    @Test
    fun backgroundActionsExcludeSeekAndRepeat() {
        for (playing in listOf(true, false)) {
            val actions = BackgroundPlaybackPolicy.allowedActions(BackgroundPlaybackPolicy.AppPhase.Background, playing)
            assertTrue(BackgroundPlaybackPolicy.PlayerAction.Seek !in actions)
            assertTrue(BackgroundPlaybackPolicy.PlayerAction.SetRepeat !in actions)
            assertTrue(BackgroundPlaybackPolicy.PlayerAction.Stop in actions)
        }
    }

    @Test
    fun keepForegroundServiceRules() {
        assertTrue(BackgroundPlaybackPolicy.keepForegroundService(playing = true, queueSize = 0))
        assertTrue(BackgroundPlaybackPolicy.keepForegroundService(playing = false, queueSize = 3))
        assertFalse(BackgroundPlaybackPolicy.keepForegroundService(playing = false, queueSize = 0))
    }
}
