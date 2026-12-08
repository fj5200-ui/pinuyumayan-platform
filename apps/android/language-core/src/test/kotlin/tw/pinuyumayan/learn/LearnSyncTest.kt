package tw.pinuyumayan.learn

import org.junit.Assert.*
import org.junit.Test
import tw.pinuyumayan.sync.SyncJournal
import tw.pinuyumayan.sync.SyncResult

class LearnSyncTest {
    private val clock = FakeClock()

    private fun progress(lessonId: String = "l1", sentenceIndex: Int = 1, positionMs: Long = 30_000, completed: Boolean = false, updatedAtMs: Long = clock.nowMs) =
        LearnSync.LessonProgress(lessonId, sentenceIndex, positionMs, completed, updatedAtMs)

    private fun okTransport() = { ops: List<tw.pinuyumayan.sync.SyncOp> ->
        SyncResult(ops.map { it.opId }, emptyList(), ops.size.toLong())
    }

    @Test fun enqueueDecodeRoundTripAndIdempotentOpId() {
        val p = progress()
        assertEquals("lp:l1:" + clock.nowMs, LearnSync.opIdOf(p))
        val decoded = LearnSync.decode(LearnSync.encode(p))
        assertEquals(p, decoded)
        val j = SyncJournal()
        assertTrue(LearnSync.enqueue(j, p, seq = 1))
        assertFalse(LearnSync.enqueue(j, p, seq = 1))
        assertEquals(1, j.size())
        try { LearnSync.decode("not-json"); fail("bad json accepted") } catch (e: Exception) {}
        try { LearnSync.decode("""{"lessonId":"l1"}"""); fail("missing fields accepted") } catch (e: Exception) {}
    }

    @Test fun drainSeqAscending() {
        val j = SyncJournal()
        LearnSync.enqueue(j, progress("l3", updatedAtMs = clock.nowMs + 300), seq = 3)
        LearnSync.enqueue(j, progress("l1", updatedAtMs = clock.nowMs + 100), seq = 1)
        LearnSync.enqueue(j, progress("l2", updatedAtMs = clock.nowMs + 200), seq = 2)
        val batch = LearnSync.drain(j)
        assertEquals(listOf(1L, 2L, 3L), batch.map { it.seq })
        assertEquals(listOf("l1", "l2", "l3"), batch.map { LearnSync.decode(it.payloadJson).lessonId })
    }

    @Test fun syncOnceAcceptsAndAcksIdempotentReplay() {
        val j = SyncJournal()
        LearnSync.enqueue(j, progress("l1", updatedAtMs = clock.nowMs + 1), seq = 1)
        LearnSync.enqueue(j, progress("l2", updatedAtMs = clock.nowMs + 2), seq = 2)
        val outcome = LearnSync.syncOnce(j, okTransport())
        assertEquals(2, outcome.accepted.size)
        assertEquals(0, j.size())
        // 重放：空佇列不再送出（冪等）
        val replay = LearnSync.syncOnce(j, okTransport())
        assertTrue(replay.accepted.isEmpty())
        // 伺服器回 duplicates（同 opId 已存在）也要 ack 清除
        LearnSync.enqueue(j, progress("l3", updatedAtMs = clock.nowMs + 3), seq = 3)
        val dupOutcome = LearnSync.syncOnce(j, { ops -> SyncResult(emptyList(), ops.map { it.opId }, 0L) })
        assertTrue(dupOutcome.duplicates.isNotEmpty())
        assertEquals(0, j.size())
    }

    @Test fun offlineFailureKeepsQueueAndRetryCapDrops() {
        val j = SyncJournal()
        LearnSync.enqueue(j, progress("l1", updatedAtMs = clock.nowMs + 1), seq = 1)
        LearnSync.enqueue(j, progress("l2", updatedAtMs = clock.nowMs + 2), seq = 2)
        val failing = { ops: List<tw.pinuyumayan.sync.SyncOp> -> throw IllegalStateException("offline") }
        var state = LearnSync.RetryState()
        repeat(LearnSync.MAX_ATTEMPTS) {
            val outcome = LearnSync.syncOnce(j, failing, state)
            assertEquals(2, outcome.failed.size)
            assertEquals(2, j.size())
            state = LearnSync.planSend(LearnSync.drain(j), state).next
        }
        // 第 6 次規劃：達上限丟棄
        val plan = LearnSync.planSend(LearnSync.drain(j), state)
        assertEquals(0, plan.send.size)
        assertEquals(2, plan.dropped.size)
        assertEquals(2, j.size())
        // syncOnce：全部丟棄時不再呼叫 transport
        val notCalled = { ops: List<tw.pinuyumayan.sync.SyncOp> -> throw IllegalStateException("transport must not be called") }
        val outcome = LearnSync.syncOnce(j, notCalled, state)
        assertTrue(outcome.failed.isEmpty())
        assertTrue(outcome.dropped.isNotEmpty())
    }

    @Test fun retrySucceedsBeforeCapThenAcks() {
        val j = SyncJournal()
        LearnSync.enqueue(j, progress("l1", updatedAtMs = clock.nowMs + 1), seq = 1)
        var attempts = 0
        var state = LearnSync.RetryState()
        val flaky = { ops: List<tw.pinuyumayan.sync.SyncOp> ->
            attempts += 1
            if (attempts < 3) throw IllegalStateException("offline")
            SyncResult(ops.map { it.opId }, emptyList(), 1L)
        }
        // 前兩次失敗：重試狀態以 planSend 計數（drain 相同批次）
        repeat(2) { LearnSync.syncOnce(j, flaky, state); state = LearnSync.planSend(LearnSync.drain(j), state).next }
        val outcome = LearnSync.syncOnce(j, flaky, state)
        assertEquals(1, outcome.accepted.size)
        assertEquals(0, j.size())
        assertEquals(3, attempts)
    }

    @Test fun reconcileServerTimeMergeCompletedTiebreak() {
        val local = listOf(
            progress("l1", positionMs = 500, completed = true, updatedAtMs = 2_000),
            progress("l9", positionMs = 10, completed = false, updatedAtMs = 3_000),
        )
        val server = listOf(
            progress("l1", positionMs = 100, completed = false, updatedAtMs = 3_000),
            progress("l8", positionMs = 70, completed = false, updatedAtMs = 1_000),
        )
        val r = LearnSync.reconcile(local, server, lastSyncedAtMs = 1_500)
        // 差量：僅 updatedAt > lastSynced 的本地紀錄
        assertEquals(listOf("l1", "l9"), r.toUpload.map { it.lessonId })
        // 合併：l1 伺服器較新 → position 100；l9/l8 保留本地
        val merged = r.merged.associateBy { it.lessonId }
        assertEquals(100L, merged["l1"]!!.positionMs)
        assertEquals(false, merged["l1"]!!.completed)
        assertEquals(10L, merged["l9"]!!.positionMs)
        assertEquals(70L, merged["l8"]!!.positionMs)
        // 平手 completed 勝
        val tie = LearnSync.reconcile(
            listOf(progress("l1", positionMs = 900, completed = true, updatedAtMs = 2_000)),
            listOf(progress("l1", positionMs = 100, completed = false, updatedAtMs = 2_000)),
            0,
        )
        assertTrue(tie.merged.first().completed)
        try { LearnSync.reconcile(emptyList(), emptyList(), lastSyncedAtMs = -1); fail("negative cursor accepted") } catch (e: IllegalArgumentException) {}
    }

    @Test fun cursorAdvancesMonotonic() {
        assertEquals(7L, LearnSync.advanceCursor(3, SyncResult(emptyList(), emptyList(), 7)))
        assertEquals(9L, LearnSync.advanceCursor(9, SyncResult(emptyList(), emptyList(), 7)))
    }

    @Test fun payloadRespectsJournalLimits() {
        val j = SyncJournal()
        try { LearnSync.enqueue(j, progress("l", positionMs = -1), 0); fail("negative position accepted") } catch (e: IllegalArgumentException) {}
        try { LearnSync.enqueue(j, progress(lessonId = "x".repeat(65)), 0); fail("long lessonId accepted") } catch (e: IllegalArgumentException) {}
        assertEquals(0, j.size())
    }

    @Test fun mixedJournalDoesNotStarveLearning() {
        val j = SyncJournal()
        j.push(tw.pinuyumayan.sync.SyncOp("dm1", "dm.send", 1, 1, "{}"))
        LearnSync.enqueue(j, progress("l1"), 2)
        assertEquals(listOf(LearnSync.opIdOf(progress("l1"))), LearnSync.drain(j, 1).map { it.opId })
    }

    @Test fun unexpectedAckCannotRemoveUnsentOperations() {
        val j = SyncJournal()
        j.push(tw.pinuyumayan.sync.SyncOp("dm1", "dm.send", 2, 1, "{}"))
        LearnSync.enqueue(j, progress("l1"), 1)
        val result = LearnSync.syncOnce(j, { SyncResult(listOf("dm1"), emptyList(), 1) }, limit = 1)
        assertEquals(2, j.size())
        assertTrue(result.accepted.isEmpty())
        assertEquals(1, result.failed.size)
    }

    @Test fun partialAckReportsUnconfirmedAndPreservesThem() {
        val j = SyncJournal()
        LearnSync.enqueue(j, progress("l1"), 1)
        LearnSync.enqueue(j, progress("l2"), 2)
        val result = LearnSync.syncOnce(j, { ops -> SyncResult(listOf(ops[0].opId), emptyList(), 1) })
        assertEquals(listOf(LearnSync.opIdOf(progress("l2"))), result.failed)
        assertEquals(1, j.size())
    }

    @Test fun reconcileKeepsAllFieldsFromWinningRecord() {
        val local = progress("l1", sentenceIndex = 4, positionMs = 500, completed = true, updatedAtMs = 4000)
        val remote = progress("l1", sentenceIndex = 1, positionMs = 100, completed = false, updatedAtMs = 3000)
        assertEquals(local, LearnSync.reconcile(listOf(local), listOf(remote), 0).merged.single())
    }
}
