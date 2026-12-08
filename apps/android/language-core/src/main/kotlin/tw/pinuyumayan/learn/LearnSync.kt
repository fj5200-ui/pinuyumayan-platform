package tw.pinuyumayan.learn

import com.google.gson.Gson
import tw.pinuyumayan.sync.LearningSyncPolicy
import tw.pinuyumayan.sync.SyncJournal
import tw.pinuyumayan.sync.SyncOp
import tw.pinuyumayan.sync.SyncResult

/**
 * eng-08-04 learn-sync：以 eng-29-05 sync core（SyncJournal 冪明日誌、
 * LearningSyncPolicy 伺服器時間合併、序號去重、重試上限）上傳／下載學習紀錄。
 */
object LearnSync {
    const val KIND = "learning.progress"
    const val MAX_ATTEMPTS = 5
    private const val DAY_MS = 24L * 60 * 60 * 1000
    private val gson = Gson()

    /** 學習進度紀錄（逐句課程）：lessonId 對應 sync core Progress.targetId。 */
    data class LessonProgress(
        val lessonId: String,
        val sentenceIndex: Int,
        val positionMs: Long,
        val completed: Boolean,
        val updatedAtMs: Long,
    ) {
        init {
            require(lessonId.isNotEmpty() && lessonId.length <= 64) { "lessonId out of range" }
            require(sentenceIndex >= 0 && positionMs >= 0 && updatedAtMs >= 0) { "fields must be non-negative" }
        }

        internal fun asPolicyProgress(): LearningSyncPolicy.Progress =
            LearningSyncPolicy.Progress(lessonId, positionMs, completed, updatedAtMs)
    }

    private fun requireOpKind(kind: String) {
        require(kind == KIND) { "op kind must be " + KIND }
    }

    /** 冪等 opId：lessonId + 更新時間，同紀錄重複入列會被 SyncJournal 去重。 */
    fun opIdOf(progress: LessonProgress): String = "lp:" + progress.lessonId + ":" + progress.updatedAtMs

    fun encode(progress: LessonProgress): String {
        val json = gson.toJson(
            mapOf(
                "lessonId" to progress.lessonId,
                "sentenceIndex" to progress.sentenceIndex,
                "positionMs" to progress.positionMs,
                "completed" to progress.completed,
                "updatedAtMs" to progress.updatedAtMs,
            ),
        )
        require(json.length <= 8_192) { "payload too large" }
        return json
    }

    fun decode(json: String): LessonProgress {
        require(json.isNotEmpty() && json.length <= 8_192) { "payload out of range" }
        @Suppress("UNCHECKED_CAST")
        val m = gson.fromJson(json, Map::class.java) as Map<String, Any?>
        val lessonId = (m["lessonId"] as? String) ?: throw IllegalArgumentException("lessonId required")
        val sentenceIndex = ((m["sentenceIndex"] as? Double) ?: throw IllegalArgumentException("sentenceIndex required")).toInt()
        val positionMs = ((m["positionMs"] as? Double) ?: throw IllegalArgumentException("positionMs required")).toLong()
        val completed = m["completed"] as? Boolean ?: throw IllegalArgumentException("completed required")
        val updatedAtMs = ((m["updatedAtMs"] as? Double) ?: throw IllegalArgumentException("updatedAtMs required")).toLong()
        return LessonProgress(lessonId, sentenceIndex, positionMs, completed, updatedAtMs)
    }

    /** 入列（離線佇列）；同 opId 重複推入被 SyncJournal 冪等拒絕（回 false）。 */
    fun enqueue(journal: SyncJournal, progress: LessonProgress, seq: Long): Boolean {
        require(seq >= 0) { "seq must be non-negative" }
        return journal.push(SyncOp(opIdOf(progress), KIND, seq, progress.updatedAtMs, encode(progress)))
    }

    /** 排出待上傳批次（seq 升冪，SyncJournal.replay 已保證）。 */
    fun drain(journal: SyncJournal, limit: Int = 64): List<SyncOp> =
        journal.replay(limit, kind = KIND)

    /** 上傳成功後確認；accepted 與 duplicates 都從日誌清除（重放冪等，不重送）。 */
    fun ackResult(journal: SyncJournal, sent: List<SyncOp>, result: SyncResult): Int {
        sent.forEach { requireOpKind(it.kind) }
        val sentIds = sent.map { it.opId }.toSet()
        val confirmed = result.accepted + result.duplicates
        require(confirmed.all { it in sentIds } && confirmed.distinct().size == confirmed.size) {
            "invalid acknowledgement outside sent learning batch"
        }
        return journal.ack(confirmed)
    }

    /** 重試狀態（opId → 嘗試次數），達上限者丟棄（沿用 DirectMessageSyncPolicy 語意）。 */
    data class RetryState(val attempts: Map<String, Int> = emptyMap())

    data class SendPlan(val send: List<SyncOp>, val dropped: List<String>, val next: RetryState)

    /** 送前規劃：達重試上限者丟棄；其餘依 seq 升冪送出。 */
    fun planSend(batch: List<SyncOp>, state: RetryState, maxAttempts: Int = MAX_ATTEMPTS): SendPlan {
        require(maxAttempts >= 1) { "maxAttempts must be positive" }
        val send = ArrayList<SyncOp>()
        val dropped = ArrayList<String>()
        val attempts = HashMap(state.attempts)
        batch.forEach { op ->
            requireOpKind(op.kind)
            val n = attempts.getOrDefault(op.opId, 0)
            if (n >= maxAttempts) dropped.add(op.opId)
            else {
                attempts[op.opId] = n + 1
                send.add(op)
            }
        }
        return SendPlan(send, dropped, RetryState(attempts))
    }

    data class SyncOutcome(val accepted: List<String>, val duplicates: List<String>, val dropped: List<String>, val failed: List<String>)

    /**
     * 一次同步：排出 → 依重試規劃送出 → 成功即 ack。
     * transport 擲出例外時回報 failed（嘗試次數已計入），日誌保留供下次重試。
     */
    fun syncOnce(journal: SyncJournal, transport: (List<SyncOp>) -> SyncResult, state: RetryState = RetryState(), limit: Int = 64): SyncOutcome {
        val batch = drain(journal, limit)
        if (batch.isEmpty()) return SyncOutcome(emptyList(), emptyList(), emptyList(), emptyList())
        val plan = planSend(batch, state)
        if (plan.send.isEmpty()) return SyncOutcome(emptyList(), emptyList(), plan.dropped, emptyList())
        return try {
            val result = transport(plan.send)
            ackResult(journal, plan.send, result)
            val confirmed = (result.accepted + result.duplicates).toSet()
            SyncOutcome(result.accepted, result.duplicates, plan.dropped,
                plan.send.map { it.opId }.filterNot { it in confirmed })
        } catch (e: Exception) {
            SyncOutcome(emptyList(), emptyList(), plan.dropped, plan.send.map { it.opId })
        }
    }

    data class Reconcile(val toUpload: List<LessonProgress>, val merged: List<LessonProgress>)

    /**
     * 差量上傳 + 伺服器時間合併：lastSyncedAtMs 之後的本地變更為上傳批次；
     * 本地與伺服器同 lessonId 取 updatedAtMs 較新者（平手 completed 優先，沿用 LearningSyncPolicy）。
     */
    fun reconcile(local: List<LessonProgress>, server: List<LessonProgress>, lastSyncedAtMs: Long): Reconcile {
        require(lastSyncedAtMs >= 0) { "lastSyncedAtMs must be non-negative" }
        val toUpload = local.filter { it.updatedAtMs > lastSyncedAtMs }.sortedBy { it.updatedAtMs }
        val byLesson = HashMap<String, LessonProgress>()
        // Preserve the entire winning record, including its sentence index.
        // Same timestamp: completed wins; otherwise retain the server-first record.
        (server + local).forEach { candidate ->
            val old = byLesson[candidate.lessonId]
            if (old == null || candidate.updatedAtMs > old.updatedAtMs ||
                (candidate.updatedAtMs == old.updatedAtMs && candidate.completed && !old.completed)) {
                byLesson[candidate.lessonId] = candidate
            }
        }
        val merged = byLesson.keys.sorted().map { byLesson.getValue(it) }
        return Reconcile(toUpload, merged)
    }

    /** 下載游標：以伺服器 nextCursor 續讀（通知拉取語意沿用，此處僅回傳推進後游標）。 */
    fun advanceCursor(current: Long, result: SyncResult): Long = maxOf(current, result.nextCursor)
}
