package tw.pinuyumayan.learn

import org.junit.Assert.*
import org.junit.Test
import tw.pinuyumayan.language.Dialect

class ReviewSchedulerTest {
    private val dayMs = 24L * 60 * 60 * 1000
    private val now = FakeClock().nowMs

    private fun card(id: String, dialect: Dialect = Dialect.Nanwang, dueAtMs: Long) =
        ReviewCard(id, dialect, dueAtMs = dueAtMs)

    @Test fun dueSortedAndCapped() {
        val cards = listOf(
            card("b", dueAtMs = now),
            card("a", dueAtMs = now),
            card("c", dueAtMs = now - 10),
            card("future", dueAtMs = now + dayMs),
        )
        val plan = ReviewScheduler.plan(cards, now, dailyCap = 2)
        assertEquals(listOf("c", "a"), plan.due.map { it.wordId })
        assertEquals(listOf("b"), plan.deferred.map { it.wordId })
        assertEquals(0, plan.remaining)
        val wide = ReviewScheduler.plan(cards, now, dailyCap = 10)
        assertEquals(3, wide.due.size)
        assertEquals(7, wide.remaining)
        try { ReviewScheduler.plan(cards, now, dailyCap = 0); fail("cap 0 accepted") } catch (e: IllegalArgumentException) {}
        try { ReviewScheduler.plan(cards, now, dailyCap = ReviewScheduler.MAX_DAILY_CAP + 1); fail("cap over max accepted") } catch (e: IllegalArgumentException) {}
        try { ReviewScheduler.plan(cards, now, studiedToday = 3, dailyCap = 2); fail("studied over cap accepted") } catch (e: IllegalArgumentException) {}
    }

    @Test fun dialectFilterAcrossFour() {
        val cards = listOf(
            card("n", Dialect.Nanwang, now),
            card("z", Dialect.Zhiben, now),
            card("j", Dialect.Jianhe, now),
            card("x", Dialect.Xiqun, now + dayMs),
        )
        val onlyNanwang = ReviewScheduler.plan(cards, now, dailyCap = 10, allowedDialects = setOf(Dialect.Nanwang))
        assertEquals(listOf("n"), onlyNanwang.due.map { it.wordId })
        val nanwangZhiben = ReviewScheduler.plan(cards, now, dailyCap = 10, allowedDialects = setOf(Dialect.Nanwang, Dialect.Zhiben))
        assertEquals(listOf("n", "z"), nanwangZhiben.due.map { it.wordId })
        val all = ReviewScheduler.plan(cards, now, dailyCap = 10)
        assertEquals(3, all.due.size)
        val counts = ReviewScheduler.dueCountByDialect(cards, now)
        assertEquals(1, counts[Dialect.Nanwang])
        assertEquals(1, counts[Dialect.Jianhe])
        assertNull(counts[Dialect.Xiqun])
    }

    @Test fun studiedTodayReducesQuota() {
        val cards = (0 until 5).map { card("w$it", dueAtMs = now) }
        val plan = ReviewScheduler.plan(cards, now, dailyCap = 4, studiedToday = 3)
        assertEquals(1, plan.due.size)
        assertEquals(0, plan.remaining)
        assertEquals(4, plan.deferred.size)
    }

    @Test fun dailyLedgerResetsByDay() {
        val ledger = DailyLedger(dailyCap = 3)
        val day = ReviewScheduler.dayKeyOf(now)
        assertTrue(ledger.canStudy(day))
        assertEquals(0, ledger.record(day, 2))
        assertEquals(2, ledger.studiedOn(day))
        assertTrue(ledger.canStudy(day))
        assertEquals(1, ledger.record(day, 2))
        assertEquals(3, ledger.studiedOn(day))
        assertFalse(ledger.canStudy(day))
        assertEquals(2, ledger.record(day, 2))
        // 跨日重置
        val nextDay = day + 1
        assertEquals(0, ledger.studiedOn(nextDay))
        assertTrue(ledger.canStudy(nextDay))
        assertEquals(3, ledger.remaining(nextDay))
        try { DailyLedger(dailyCap = 0); fail("ledger cap 0 accepted") } catch (e: IllegalArgumentException) {}
        try { ledger.record(day, -1); fail("negative record accepted") } catch (e: IllegalArgumentException) {}
    }

    @Test fun dayKeyBoundaries() {
        assertEquals(0L, ReviewScheduler.dayKeyOf(0))
        assertEquals(1L, ReviewScheduler.dayKeyOf(dayMs))
        assertEquals(1L, ReviewScheduler.dayKeyOf(2 * dayMs - 1))
        try { ReviewScheduler.dayKeyOf(-1); fail("negative now accepted") } catch (e: IllegalArgumentException) {}
    }
}
