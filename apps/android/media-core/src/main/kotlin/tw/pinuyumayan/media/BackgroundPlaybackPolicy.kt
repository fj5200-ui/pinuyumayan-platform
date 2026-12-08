package tw.pinuyumayan.media

/** eng-29-04 背景播放治理：音訊背景續播、視訊退背景暫停（除非 Pip）、媒體會話動作白名單。 */
object BackgroundPlaybackPolicy {
    enum class AppPhase { Foreground, Background, PictureInPicture }
    enum class ContentKind { Audio, Video }
    enum class PlayerAction { Play, Pause, Next, Previous, Seek, Stop, SetRepeat }

    data class Decision(val allowed: Boolean, val reason: String)

    /** 判定進入指定 AppPhase 時播放是否允許繼續。 */
    fun continuePlayback(phase: AppPhase, kind: ContentKind): Decision = when (phase) {
        AppPhase.Foreground -> Decision(true, "foreground")
        AppPhase.PictureInPicture -> Decision(true, "pip keeps video")
        AppPhase.Background -> when (kind) {
            ContentKind.Audio -> Decision(true, "audio background allowed with foreground service")
            ContentKind.Video -> Decision(false, "video pauses on background unless pip")
        }
    }

    /** 鎖屏／通知列動作白名單：Seek 僅前景；SetRepeat 僅前景設定。 */
    fun allowedActions(phase: AppPhase, playing: Boolean): Set<PlayerAction> {
        val base = if (playing) setOf(PlayerAction.Pause, PlayerAction.Stop, PlayerAction.Next, PlayerAction.Previous)
        else setOf(PlayerAction.Play, PlayerAction.Stop, PlayerAction.Next, PlayerAction.Previous)
        return if (phase == AppPhase.Foreground) base + setOf(PlayerAction.Seek, PlayerAction.SetRepeat) else base
    }

    /** 前景服務（Media3 MediaSessionService）存續規則：僅在播放中或已排隊時允許。 */
    fun keepForegroundService(playing: Boolean, queueSize: Int): Boolean = playing || queueSize > 0
}
