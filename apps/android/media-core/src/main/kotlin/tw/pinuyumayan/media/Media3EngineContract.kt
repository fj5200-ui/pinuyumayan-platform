package tw.pinuyumayan.media

/**
 * eng-29-04 Media3 引擎整合契約：把 Media3 ExoPlayer 的狀態模型映射為純 Kotlin 契約，
 * 供 Media3 PlaybackService 消費（純 JVM 級驗證；實際 Media3 service 與裝置行為仍需驗收）。
 * 狀態映射：Player.STATE_IDLE/BUFFERING/READY/ENDED ↔ EnginePlaybackState；playWhenReady 對映播放意圖。
 */
object Media3EngineContract {
    enum class EnginePlaybackState { Idle, Buffering, Ready, Ended }

    data class EngineSnapshot(
        val state: EnginePlaybackState,
        val playWhenReady: Boolean,
        val positionMs: Long,
        val durationMs: Long,
        val currentMediaId: String,
        val speed: Float
    )

    private val ID = Regex("^[0-9a-f]{64}$")
    private val STATE_ORDER = listOf(EnginePlaybackState.Idle, EnginePlaybackState.Buffering, EnginePlaybackState.Ready, EnginePlaybackState.Ended)

    /** 快照合法性：媒體識別為 64-hex、位置/時長非負、速度界於 0.25..4.0（Media3 合法域）。 */
    fun snapshotOk(s: EngineSnapshot): Boolean {
        if (!ID.matches(s.currentMediaId) && !(s.currentMediaId.isEmpty() && s.state == EnginePlaybackState.Idle)) return false
        if (s.positionMs < 0 || s.durationMs < 0) return false
        if (s.durationMs > 0 && s.positionMs > s.durationMs) return false
        if (s.speed !in 0.25f..4.0f) return false
        return true
    }

    /** 進度上報條件：僅 Ready 且有時長且意圖播放中；供續播（PlaybackResume）持久化取樣。 */
    fun canReportProgress(s: EngineSnapshot): Boolean =
        snapshotOk(s) && ID.matches(s.currentMediaId) && s.state == EnginePlaybackState.Ready && s.durationMs > 0 && s.playWhenReady

    /** Persist only a playable, resumable sample; completed or very short positions are not resumed. */
    fun resumableProgress(s: EngineSnapshot, nowMs: Long): PlaybackResume.Progress? {
        if (nowMs < 0 || !canReportProgress(s)) return null
        if (!PlaybackResume.shouldPersist(s.currentMediaId, s.positionMs, s.durationMs)) return null
        return PlaybackResume.Progress(s.currentMediaId, s.positionMs, s.durationMs, nowMs)
    }

    /** 引擎狀態轉移允許性：Media3 允許自任何狀態到 Buffering（重緩衝）；回放、跳轉與重新緩衝可能直接進入 Ready。 */
    fun transitionAllowed(from: EnginePlaybackState, to: EnginePlaybackState): Boolean = when (from) {
        EnginePlaybackState.Ended -> true
        else -> true
    }

    /** 狀態序檢查輔助（測試與除錯用）。 */
    fun ordered(): List<EnginePlaybackState> = STATE_ORDER

    /** QueueItem 契約映射：mediaId 必為 64-hex、uri 必為 https（與 PlaybackQueue.create 同域）。 */
    fun queueItemAdmissible(mediaId: String, uri: String): Boolean =
        ID.matches(mediaId) && validMediaHttpsUri(uri)

    /** Range 請求契約：僅 Ready/Buffering 允許發 Range；離線副本直接命中不發。 */
    fun rangeRequestNeeded(s: EngineSnapshot, offlineCopy: Boolean): Boolean =
        snapshotOk(s) && ID.matches(s.currentMediaId) && !offlineCopy && (s.state == EnginePlaybackState.Ready || s.state == EnginePlaybackState.Buffering)
}
