package tw.pinuyumayan.learn

import tw.pinuyumayan.language.Dialect

/**
 * eng-08-04 複習排程：到期排序、每日上限、四方言篩選。
 * 到期卡依 dueAtMs 升冪、wordId 次序排序（確定性）；超出每日上限者順延（deferred，不丟棄）。
 */
object ReviewScheduler {
    const val DEFAULT_DAILY_CAP = 20
    const val MAX_DAILY_CAP = 200
    private const val DAY_MS = 24L * 60 * 60 * 1000

    /** 以 epoch 週期取日 key（UTC 日）；呼叫端可用任意日界時鐘映射。 */
    fun dayKeyOf(nowMs: Long): Long {
        require(nowMs >= 0) { "nowMs must be non-negative" }
        return nowMs / DAY_MS
    }

    data class DayPlan(
        val due: List<ReviewCard>,
        val deferred: List<ReviewCard>,
        val dailyCap: Int,
        val remaining: Int,
    )

    /** 排出今日複習：到期 + 方言篩選（null = 四方言全含）→ 排序 → 每日上限截斷。 */
    fun plan(
        cards: List<ReviewCard>,
        nowMs: Long,
        dailyCap: Int = DEFAULT_DAILY_CAP,
        allowedDialects: Set<Dialect>? = null,
        studiedToday: Int = 0,
    ): DayPlan {
        require(nowMs >= 0) { "nowMs must be non-negative" }
        require(dailyCap in 1..MAX_DAILY_CAP) { "dailyCap out of range" }
        require(studiedToday in 0..dailyCap) { "studiedToday out of range" }
        val quota = dailyCap - studiedToday
        val eligible = cards
            .filter { Sm2.isDue(it, nowMs) && (allowedDialects == null || it.dialect in allowedDialects) }
            .sortedWith(compareBy({ it.dueAtMs }, { it.wordId }))
        val due = eligible.take(quota)
        return DayPlan(due, eligible.drop(quota), dailyCap, quota - due.size)
    }

    /** 到期統計（依方言分組，供複習入口預覽）。 */
    fun dueCountByDialect(cards: List<ReviewCard>, nowMs: Long): Map<Dialect, Int> =
        cards.filter { Sm2.isDue(it, nowMs) }.groupingBy { it.dialect }.eachCount()
}

/** eng-08-04 每日複習配額帳本：跨日重置，僅在記憶體內追蹤（持久化由呼叫端負責）。 */
class DailyLedger(private val dailyCap: Int = ReviewScheduler.DEFAULT_DAILY_CAP) {
    init {
        require(dailyCap in 1..ReviewScheduler.MAX_DAILY_CAP) { "dailyCap out of range" }
    }

    private val studied = HashMap<Long, Int>()

    fun studiedOn(dayKey: Long): Int = studied[dayKey] ?: 0

    fun canStudy(dayKey: Long, amount: Int = 1): Boolean {
        require(amount in 1..dailyCap) { "amount out of range" }
        return studiedOn(dayKey) + amount <= dailyCap
    }

    /** 記錄完成量；超額部分回報為順延（不計入）。 */
    fun record(dayKey: Long, amount: Int): Int {
        require(amount >= 0) { "amount must be non-negative" }
        val remaining = dailyCap - studiedOn(dayKey)
        val applied = amount.coerceAtMost(remaining)
        if (applied > 0) studied[dayKey] = studiedOn(dayKey) + applied
        return amount - applied
    }

    fun remaining(dayKey: Long): Int = dailyCap - studiedOn(dayKey)
}
