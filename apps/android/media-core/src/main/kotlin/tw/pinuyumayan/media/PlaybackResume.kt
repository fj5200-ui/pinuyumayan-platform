package tw.pinuyumayan.media

/** eng-29-04 續播策略：位置持久化條件與恢復判定。進度低於 5 秒不記；看畢（>=95%）視為看完不恢復。 */
object PlaybackResume {
    private const val MIN_POSITION_MS = 5_000L
    private const val COMPLETED_RATIO = 0.95
    private const val MAX_STALENESS_MS = 30L * 24 * 60 * 60 * 1000

    data class Progress(val mediaId: String, val positionMs: Long, val durationMs: Long, val updatedAtMs: Long)

    fun shouldPersist(mediaId: String, positionMs: Long, durationMs: Long): Boolean {
        require(mediaId.isNotEmpty()) { "mediaId required" }
        require(positionMs >= 0 && durationMs > 0) { "positions must be non-negative" }
        if (positionMs < MIN_POSITION_MS) return false
        if (positionMs > durationMs) return false
        if (positionMs >= durationMs * COMPLETED_RATIO) return false
        return true
    }

    fun resumePosition(progress: Progress?, nowMs: Long): Long? {
        if (progress == null) return null
        if (progress.positionMs < MIN_POSITION_MS || progress.durationMs <= 0) return null
        if (progress.positionMs >= progress.durationMs * COMPLETED_RATIO) return null
        if (nowMs < 0 || progress.updatedAtMs < 0 || progress.updatedAtMs > nowMs) return null
        if (nowMs - progress.updatedAtMs > MAX_STALENESS_MS) return null
        return progress.positionMs
    }
}
