package tw.pinuyumayan.sync

import org.junit.Assert.*
import org.junit.Test

class SyncCoreTest {
    private fun op(id: String, seq: Long, kind: String = "learning.progress") =
        SyncOp(id, kind, seq, 1_700_000_000_000L + seq, "{}")

    @Test fun journalPushDedupesAndPreservesUnacknowledgedAtCapacity() {
        val j = SyncJournal(capacity = 3)
        assertTrue(j.push(op("a", 1)))
        assertFalse(j.push(op("a", 1)))
        assertTrue(j.push(op("b", 2)))
        assertTrue(j.push(op("c", 3)))
        try { j.push(op("d", 4)); fail("unacknowledged operation silently evicted") } catch (e: IllegalStateException) {}
        assertEquals(listOf("a", "b", "c"), j.replay().map { it.opId })
        assertEquals(3L, j.lastSeq())
        assertEquals(1, j.ack(listOf("a")))
        assertTrue(j.push(op("d", 4)))
        assertEquals(listOf("b", "c", "d"), j.replay().map { it.opId })
        assertEquals(4L, j.lastSeq())
        try { j.push(op("e", 5, kind = "bogus")); fail("unknown kind accepted") } catch (e: IllegalArgumentException) {}
    }

    @Test(expected = IllegalArgumentException::class)
    fun journalRejectsZeroCapacity() { SyncJournal(0) }

    @Test(expected = IllegalArgumentException::class)
    fun journalRejectsBlankId() { SyncJournal().push(op(" ", 1)) }

    @Test fun journalReplayAckRoundTrip() {
        val j = SyncJournal()
        j.push(op("a", 2)); j.push(op("b", 1)); j.push(op("c", 3))
        val replay = j.replay()
        assertEquals(listOf(1L, 2L, 3L), replay.map { it.seq })
        assertEquals(2, j.ack(listOf("b", "c", "missing")))
        assertEquals(listOf(2L), j.replay().map { it.seq })
        assertEquals(1, j.size())
    }

    @Test fun learningDeltasAndBatch() {
        val local = listOf(
            LearningSyncPolicy.Progress("m1", 100, false, 1_100),
            LearningSyncPolicy.Progress("m2", 200, true, 1_200),
            LearningSyncPolicy.Progress("m3", 0, false, 1_000))
        assertEquals(2, LearningSyncPolicy.deltas(local, 1_000).size)
        assertEquals(1, LearningSyncPolicy.deltas(local, 1_150).size)
        assertEquals(emptyList<LearningSyncPolicy.Progress>(), LearningSyncPolicy.deltas(local, 1_999))
        val many = (1..150).map { LearningSyncPolicy.Progress("m$it", it.toLong(), false, 2_000L + it) }
        assertEquals(100, LearningSyncPolicy.deltas(many, 0).size)
    }

    @Test fun learningMergeServerWinsByTime() {
        val local = listOf(LearningSyncPolicy.Progress("m1", 500, true, 2_000))
        val server = listOf(LearningSyncPolicy.Progress("m1", 100, false, 3_000))
        assertEquals(100L, LearningSyncPolicy.merge(local, server).first().positionMs)
        val tie = LearningSyncPolicy.merge(
            listOf(LearningSyncPolicy.Progress("m1", 900, true, 2_000)),
            listOf(LearningSyncPolicy.Progress("m1", 100, false, 2_000)))
        assertEquals(900L, tie.first().positionMs)
        assertTrue(tie.first().completed)
        assertEquals(2, LearningSyncPolicy.merge(local, listOf(LearningSyncPolicy.Progress("m9", 1, false, 1_000))).size)
        try { LearningSyncPolicy.merge(emptyList(), listOf(LearningSyncPolicy.Progress("", 1, false, 1_000))); fail("empty id accepted") } catch (e: IllegalArgumentException) {}
    }

    @Test fun notificationPullIncremental() {
        val events = (1L..10L).map { NotificationSyncPolicy.RemoteEvent(it.toString(), it * 1_000) }
        val (page, cursor) = NotificationSyncPolicy.pull(events, 5, 3)
        assertEquals(listOf(6L, 7L, 8L), page.map { it.id.toLong() })
        assertEquals(8L, cursor)
        val (all, c2) = NotificationSyncPolicy.pull(events, 0, 200)
        assertEquals(10, all.size); assertEquals(10L, c2)
        val (none, c3) = NotificationSyncPolicy.pull(emptyList(), 7)
        assertTrue(none.isEmpty()); assertEquals(7L, c3)
        try { NotificationSyncPolicy.pull(events, 0, 0); fail("zero limit accepted") } catch (e: IllegalArgumentException) {}
    }

    @Test fun dmSendPlanOrderingAndRetries() {
        val outbox = listOf(
            DirectMessageSyncPolicy.OutboxMessage("m2", "conv1", 6, "hi", 0),
            DirectMessageSyncPolicy.OutboxMessage("m1", "conv1", 5, "hello", 0),
            DirectMessageSyncPolicy.OutboxMessage("m3", "conv2", 1, "there", 0),
            DirectMessageSyncPolicy.OutboxMessage("m4", "conv1", 6, "dup", 0),
            DirectMessageSyncPolicy.OutboxMessage("m5", "conv1", 9, "later", 5))
        val plan = DirectMessageSyncPolicy.planSend(outbox, mapOf("conv1" to 5L))
        assertEquals(listOf("m2", "m3"), plan.messages.map { it.messageId })
        assertEquals(listOf("m5"), plan.dropped)
        val fresh = DirectMessageSyncPolicy.planSend(outbox, emptyMap())
        assertEquals(listOf("m1", "m2", "m3"), fresh.messages.map { it.messageId })
        val retry = DirectMessageSyncPolicy.planSend(listOf(outbox[0].copy(attempts = 4)), emptyMap())
        assertEquals(1, retry.messages.size)
        try { DirectMessageSyncPolicy.planSend(listOf(DirectMessageSyncPolicy.OutboxMessage("x", "c", 1, "", 0)), emptyMap()); fail("empty body accepted") } catch (e: IllegalArgumentException) {}
    }
}
