package tw.pinuyumayan.media

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** eng-29-04 播放佇列狀態機邊界：建立約束、游標、循環模式、撤權清理。 */
class PlaybackQueueTest {
    private val id = { n: Int -> String.format("%064x", n.toLong()) }
    private fun item(n: Int, dur: Long? = 1000L, offline: Boolean = false) =
        QueueItem(id(n), "https://media.pinuyumayan.tw/audio/$n", dur, offline)

    @Test(expected = IllegalArgumentException::class)
    fun createRejectsEmptyQueue() {
        PlaybackQueue.create(emptyList())
    }

    @Test(expected = IllegalArgumentException::class)
    fun createRejectsNonHexMediaId() {
        PlaybackQueue.create(listOf(QueueItem("not-hex", "https://media.pinuyumayan.tw/a")))
    }

    @Test(expected = IllegalArgumentException::class)
    fun createRejectsPlainHttpUri() {
        PlaybackQueue.create(listOf(QueueItem(id(1), "http://media.pinuyumayan.tw/a")))
    }

    @Test(expected = IllegalArgumentException::class)
    fun createRejectsNonPositiveDuration() {
        PlaybackQueue.create(listOf(item(1), item(2, dur = 0L)))
    }

    @Test
    fun createFallsBackToStartIndexZeroWhenOutOfRange() {
        val q = PlaybackQueue.create(listOf(item(1), item(2), item(3)), startIndex = 9)
        assertEquals(0, q.index)
        assertEquals(id(1), q.current?.mediaId)
    }

    @Test
    fun seekToValidAndInvalid() {
        val q = PlaybackQueue.create(listOf(item(1), item(2), item(3)))
        assertTrue(q.seekTo(2)); assertEquals(id(3), q.current?.mediaId)
        assertFalse(q.seekTo(3)); assertEquals(id(3), q.current?.mediaId)
        assertFalse(q.seekTo(-1))
    }

    @Test
    fun nextAdvancesThenStopsWithoutRepeat() {
        val q = PlaybackQueue.create(listOf(item(1), item(2)), repeatMode = RepeatMode.Off)
        assertEquals(id(2), q.next()?.mediaId)
        assertNull(q.next())
        assertEquals(id(2), q.current?.mediaId)
    }

    @Test
    fun nextWrapsUnderRepeatAll() {
        val q = PlaybackQueue.create(listOf(item(1), item(2)), repeatMode = RepeatMode.All)
        assertEquals(id(2), q.next()?.mediaId)
        assertEquals(id(1), q.next()?.mediaId)
        assertEquals(0, q.index)
    }

    @Test
    fun repeatOneHoldsCurrent() {
        val q = PlaybackQueue.create(listOf(item(1), item(2)), repeatMode = RepeatMode.One)
        assertEquals(id(1), q.next()?.mediaId)
        assertEquals(id(1), q.previous()?.mediaId)
        assertEquals(0, q.index)
    }

    @Test
    fun previousAtStartIsNullWithoutRepeat() {
        val q = PlaybackQueue.create(listOf(item(1), item(2)))
        assertNull(q.previous())
    }

    @Test
    fun previousWrapsToLastUnderRepeatAll() {
        val q = PlaybackQueue.create(listOf(item(1), item(2)), repeatMode = RepeatMode.All)
        assertEquals(id(2), q.previous()?.mediaId)
        assertEquals(1, q.index)
    }

    @Test
    fun purgeRemovesAndAdjustsCursorWhenBeforeCurrent() {
        val q = PlaybackQueue.create(listOf(item(1), item(2), item(3)), startIndex = 2)
        val p = q.purge(id(1))!!
        assertEquals(2, p.size)
        assertEquals(1, p.index)
        assertEquals(id(3), p.current?.mediaId)
    }

    @Test
    fun purgeCurrentLandsOnNextValidItem() {
        val q = PlaybackQueue.create(listOf(item(1), item(2), item(3)), startIndex = 1)
        val p = q.purge(id(2))!!
        assertEquals(id(3), p.current?.mediaId)
    }

    @Test
    fun purgeAllReturnsNull() {
        val q = PlaybackQueue.create(listOf(item(1)))
        assertNull(q.purge(id(1)))
    }

    @Test
    fun purgeMissingReturnsSameQueue() {
        val q = PlaybackQueue.create(listOf(item(1), item(2)))
        assertTrue(q.purge(id(9)) === q)
    }

    @Test
    fun purgePreservesRepeatMode() {
        val q = PlaybackQueue.create(listOf(item(1), item(2)), repeatMode = RepeatMode.All)
        val p = q.purge(id(1))!!
        assertEquals(RepeatMode.All, p.repeatMode)
        assertEquals(id(2), p.next()?.mediaId)
    }
}
