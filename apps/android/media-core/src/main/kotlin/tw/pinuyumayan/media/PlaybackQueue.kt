package tw.pinuyumayan.media

import java.net.URI

/** Structural URI validation only; the transport must still enforce the authorized media origin. */
internal fun validMediaHttpsUri(raw: String): Boolean {
    if (raw.length > 2048 || raw.any { it.isISOControl() || it == '\\' }) return false
    val u = runCatching { URI(raw) }.getOrNull() ?: return false
    return u.scheme == "https" && !u.host.isNullOrBlank() && u.rawUserInfo == null &&
        u.rawFragment == null && (u.port == -1 || u.port == 443)
}

/** eng-29-04 播放佇列：順序、跳轉、循環模式與當前游標，純狀態機供 Media3 PlaybackService 消費。 */
enum class RepeatMode { Off, All, One }

data class QueueItem(
    val mediaId: String,
    val uri: String,
    val durationMs: Long? = null,
    val offlineCopy: Boolean = false
)

class PlaybackQueue private constructor(
    val items: List<QueueItem>,
    private val initialIndex: Int,
    val repeatMode: RepeatMode
) {
    var index: Int = initialIndex
        private set
    val current: QueueItem? get() = items.getOrNull(index)
    val size: Int get() = items.size
    val isEmpty: Boolean get() = items.isEmpty()

    companion object {
        private val ID = Regex("^[0-9a-f]{64}$")
        fun create(items: List<QueueItem>, startIndex: Int = 0, repeatMode: RepeatMode = RepeatMode.Off): PlaybackQueue {
            require(items.isNotEmpty()) { "Queue must not be empty" }
            require(items.all { ID.matches(it.mediaId) && validMediaHttpsUri(it.uri) }) { "Queue items must be https media" }
            require(items.none { it.durationMs != null && it.durationMs <= 0 }) { "Durations must be positive" }
            val start = if (startIndex in items.indices) startIndex else 0
            return PlaybackQueue(items.toList(), start, repeatMode)
        }
    }

    fun seekTo(i: Int): Boolean {
        if (i !in items.indices) return false
        index = i
        return true
    }

    fun next(): QueueItem? {
        if (repeatMode == RepeatMode.One) return current
        return if (index + 1 < items.size) items[++index]
        else when (repeatMode) {
            RepeatMode.All -> { index = 0; items.first() }
            else -> null
        }
    }

    fun previous(): QueueItem? {
        if (repeatMode == RepeatMode.One) return current
        return if (index - 1 >= 0) items[--index]
        else when (repeatMode) {
            RepeatMode.All -> { index = items.size - 1; items.last() }
            else -> null
        }
    }

    /** 撤權清理：把指定媒體從佇列移除；移除當前項時游標停於下一有效項。回傳新佇列或 null（空佇列）。 */
    fun purge(mediaId: String): PlaybackQueue? {
        if (items.none { it.mediaId == mediaId }) return this
        val newItems = items.filterNot { it.mediaId == mediaId }
        if (newItems.isEmpty()) return null
        val removedBefore = items.take(index).count { it.mediaId == mediaId }
        var newIndex = index - removedBefore
        if (newIndex >= newItems.size) newIndex = newItems.size - 1
        return PlaybackQueue(newItems, newIndex, repeatMode)
    }
}
