package tw.pinuyumayan.media

/**
 * eng-29-04 前景服務治理：把 Media3 MediaSessionService 的存續與媒體通知列動作
 * 統一映射到 BackgroundPlaybackPolicy（音訊背景續播、視訊退背景暫停、PiP 例外）。
 */
object ForegroundServiceGovernance {
    enum class Decision { StartForeground, KeepForeground, StopForeground }

    /** 服務決策：結合 AppPhase/內容類型與 BackgroundPlaybackPolicy.keepForegroundService。 */
    fun serviceDecision(phase: BackgroundPlaybackPolicy.AppPhase, kind: BackgroundPlaybackPolicy.ContentKind, playing: Boolean, queueSize: Int): Decision {
        val playbackContinues = BackgroundPlaybackPolicy.continuePlayback(phase, kind).allowed
        // 政策暫停（視訊退背景）且意圖已停：無論佇列多長，前景服務應停止。
        if (!playbackContinues) return Decision.StopForeground
        val keep = BackgroundPlaybackPolicy.keepForegroundService(playing && playbackContinues, queueSize)
        if (!keep) return Decision.StopForeground
        if (phase == BackgroundPlaybackPolicy.AppPhase.Foreground && playing) return Decision.KeepForeground
        return Decision.StartForeground
    }

    /** 媒體通知列動作：直接代理 BackgroundPlaybackPolicy.allowedActions（鎖屏/背景僅播放/暫停/上下曲/停止）。 */
    fun notificationActions(phase: BackgroundPlaybackPolicy.AppPhase, playing: Boolean): Set<BackgroundPlaybackPolicy.PlayerAction> =
        BackgroundPlaybackPolicy.allowedActions(phase, playing)

    /** 通知可見性：前景服務存在即需常駐通知（Android 12+ 前景服務通知無法隱藏；返回 false 表示不應啟動服務）。 */
    fun notificationRequired(decision: Decision): Boolean = decision != Decision.StopForeground

    /** 視訊退背景緩衝釋放：視訊在背景暫停時應釋放解碼器（false=允許持續解碼）。 */
    fun decoderReleaseOnBackground(phase: BackgroundPlaybackPolicy.AppPhase, kind: BackgroundPlaybackPolicy.ContentKind, pip: Boolean): Boolean {
        if (phase == BackgroundPlaybackPolicy.AppPhase.Foreground) return false
        if (pip && kind == BackgroundPlaybackPolicy.ContentKind.Video) return false
        return kind == BackgroundPlaybackPolicy.ContentKind.Video
    }
}
