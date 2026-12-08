package tw.pinuyumayan.sync

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** eng-29-07 社群同步邊界：逐板游標、批次上限、伺服器權威合併、墓牌撤除與去重。 */
class CommunitySyncPolicyTest {
    private fun post(id: String, board: String, seq: Long, at: Long = seq, deleted: Boolean = false) =
        CommunitySyncPolicy.Post(id, board, seq, at, deleted)

    @Test
    fun pullKeepsOnlyFreshAndUpdatesPerBoardCursors() {
        val pull = CommunitySyncPolicy.pull(
            listOf(post("a", "culture", 3), post("b", "culture", 5), post("c", "news", 3), post("d", "news", 1)),
            mapOf("culture" to 3L, "news" to 2L)
        )
        assertEquals(listOf("b", "c"), pull.posts.map { it.postId })
        assertEquals(5L, pull.nextCursorByBoard["culture"])
        assertEquals(3L, pull.nextCursorByBoard["news"])
    }

    @Test
    fun pullRejectsInvalidSeqAndDeduplicates() {
        val pull = CommunitySyncPolicy.pull(
            listOf(post("x", "b", 0), post("y", "b", 4), post("y", "b", 4), post("", "b", 6)),
            emptyMap()
        )
        assertEquals(listOf("y"), pull.posts.map { it.postId })
        assertEquals(4L, pull.nextCursorByBoard["b"])
    }

    @Test(expected = IllegalArgumentException::class)
    fun pullRejectsOutOfRangeBatchLimit() {
        CommunitySyncPolicy.pull(emptyList(), emptyMap(), batchLimit = 0)
    }

    @Test
    fun pullRespectsBatchLimitAndKeepsCursorAtLastTaken() {
        val events = (1L..300L).map { post("p$it", "b", it) }
        val pull = CommunitySyncPolicy.pull(events, emptyMap(), batchLimit = 100)
        assertEquals(100, pull.posts.size)
        assertEquals(100L, pull.nextCursorByBoard["b"])
    }

    @Test
    fun mergeIsServerAuthoritativeOnSameId() {
        val merged = CommunitySyncPolicy.merge(
            listOf(post("a", "b", 1, at = 10), post("local-new", "b", 2, at = 20)),
            listOf(post("a", "b", 2, at = 15))
        )
        assertEquals(15L, merged.first { it.postId == "a" }.updatedAtMs)
        assertEquals(2, merged.size)
    }

    @Test
    fun mergeTombstoneRemovesLocalCopyAndIgnoresLaterLocal() {
        val merged = CommunitySyncPolicy.merge(
            listOf(post("gone", "b", 1, at = 5)),
            listOf(post("gone", "b", 2, at = 9, deleted = true))
        )
        assertTrue(merged.none { it.postId == "gone" })
    }

    @Test
    fun mergeKeepsNewerLocalWhenServerOlder() {
        val merged = CommunitySyncPolicy.merge(
            listOf(post("a", "b", 1, at = 100)),
            listOf(post("a", "b", 1, at = 50))
        )
        assertEquals(100L, merged.first { it.postId == "a" }.updatedAtMs)
    }

    @Test
    fun tombstonesListOnlyExistingLiveCopies() {
        val local = listOf(post("a", "b", 1), post("b", "b", 2), post("c", "b", 3, deleted = true))
        val server = listOf(
            post("a", "b", 4, deleted = true),
            post("c", "b", 5, deleted = true),
            post("d", "b", 6, deleted = true)
        )
        assertEquals(listOf("a"), CommunitySyncPolicy.tombstones(local, server))
    }

    @Test(expected = IllegalArgumentException::class)
    fun mergeRejectsEmptyPostId() {
        CommunitySyncPolicy.merge(listOf(post("", "b", 1)), emptyList())
    }
    @Test
    fun duplicateUpdatesDoNotSkipNewerDeletion() {
        val result = CommunitySyncPolicy.pull(listOf(
            post("a", "b", 1), post("a", "b", 2, deleted = true), post("other", "b", 3)
        ), emptyMap())
        assertTrue(result.posts.any { it.postId == "a" && it.deleted })
        assertEquals(3L, result.nextCursorByBoard["b"])
    }

    @Test
    fun batchCursorDoesNotJumpAcrossUnconsumedEvents() {
        val events = listOf(post("a", "b", 3, deleted = true), post("a", "b", 1), post("other", "b", 2))
        val first = CommunitySyncPolicy.pull(events, emptyMap(), 2)
        assertEquals(2L, first.nextCursorByBoard["b"])
        val second = CommunitySyncPolicy.pull(events, first.nextCursorByBoard, 2)
        assertEquals(listOf(post("a", "b", 3, deleted = true)), second.posts)
    }

    @Test
    fun higherServerSequenceWinsDespiteClockSkew() {
        val merged = CommunitySyncPolicy.merge(listOf(post("a", "b", 1, at = 10000)), listOf(post("a", "b", 2, at = 1)))
        assertEquals(2L, merged.single().seq)
    }

    @Test
    fun newestTombstoneWinsEvenWhenEventsArriveOutOfOrder() {
        val merged = CommunitySyncPolicy.merge(listOf(post("a", "b", 1)),
            listOf(post("a", "b", 3, deleted = true), post("a", "b", 2)))
        assertTrue(merged.isEmpty())
    }

    @Test(expected = IllegalArgumentException::class)
    fun conflictingSequenceIsRejectedBeforeAdvancingCursor() {
        CommunitySyncPolicy.pull(listOf(post("a", "b", 1), post("other", "b", 1)), emptyMap())
    }

    @Test
    fun sameIdOnDistinctBoardsDoesNotLoseAnEvent() {
        val result = CommunitySyncPolicy.pull(listOf(post("a", "one", 1), post("a", "two", 1)), emptyMap())
        assertEquals(2, result.posts.size)
        assertEquals(mapOf("one" to 1L, "two" to 1L), result.nextCursorByBoard)
    }
}
