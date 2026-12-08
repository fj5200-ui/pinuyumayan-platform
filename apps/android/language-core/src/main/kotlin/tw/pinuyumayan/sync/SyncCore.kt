package tw.pinuyumayan.sync

/** eng-29-05 同步核心：離線操作日誌（冪等重放、游標增量）。 */
data class SyncOp(val opId: String, val kind: String, val seq: Long, val clientAtMs: Long, val payloadJson: String)

data class SyncResult(val accepted: List<String>, val duplicates: List<String>, val nextCursor: Long)

class SyncJournal(private val capacity: Int = 512) {
    init { require(capacity > 0) { "capacity must be positive" } }
    private val ops = LinkedHashMap<String, SyncOp>()
    private var maxSeq = 0L

    fun push(op: SyncOp): Boolean {
        require(op.opId.isNotBlank()) { "operation ID required" }
        require(op.kind in KINDS) { "unknown op kind" }
        require(op.seq >= 0 && op.clientAtMs >= 0) { "seq and time must be non-negative" }
        require(op.payloadJson.length <= 8_192) { "payload too large" }
        if (ops.containsKey(op.opId)) return false
        // Backpressure rather than silently discarding an unacknowledged operation.
        // The caller must retry after acknowledgement or persist the new operation separately.
        check(ops.size < capacity) { "sync journal full; acknowledgement required" }
        ops[op.opId] = op
        if (op.seq > maxSeq) maxSeq = op.seq
        return true
    }

    /** 重放未確認操作（重連後）：依 seq 升冪，最多 limit 筆；回傳批次與下一游標。 */
    fun replay(limit: Int = 64, kind: String? = null): List<SyncOp> =
        ops.values.filter { kind == null || it.kind == kind }.sortedBy { it.seq }.take(limit)

    fun ack(opIds: List<String>): Int {
        var n = 0
        opIds.forEach { if (ops.remove(it) != null) n++ }
        return n
    }

    fun size(): Int = ops.size
    fun lastSeq(): Long = maxSeq

    companion object {
        val KINDS = listOf("learning.progress", "community.post.read", "dm.send", "dm.read", "notification.read")
    }
}

/** eng-29-05 學習紀錄同步：差量上傳、伺服器時間戳較新者勝、批次上限。 */
object LearningSyncPolicy {
    data class Progress(val targetId: String, val positionMs: Long, val completed: Boolean, val updatedAtMs: Long)

    fun deltas(local: List<Progress>, lastSyncedAtMs: Long, batchLimit: Int = 100): List<Progress> =
        local.filter { it.updatedAtMs > lastSyncedAtMs }.sortedBy { it.updatedAtMs }.take(batchLimit)

    /** 合併：同 targetId 取 updatedAtMs 較新者；平手時 completed 優先（避免倒退）。 */
    fun merge(local: List<Progress>, server: List<Progress>): List<Progress> {
        val byId = LinkedHashMap<String, Progress>()
        (server + local).forEach { p ->
            require(p.targetId.isNotEmpty()) { "targetId required" }
            val old = byId[p.targetId]
            byId[p.targetId] = when {
                old == null -> p
                p.updatedAtMs > old.updatedAtMs -> p
                p.updatedAtMs == old.updatedAtMs && p.completed && !old.completed -> p
                else -> old
            }
        }
        return byId.values.toList()
    }
}

/** eng-29-05 通知同步：拉取式游標增量與事件去重。 */
object NotificationSyncPolicy {
    data class RemoteEvent(val id: String, val occurredAtMs: Long)

    fun pull(events: List<RemoteEvent>, sinceIdExclusive: Long, limit: Int = 50): Pair<List<RemoteEvent>, Long> {
        require(limit in 1..200) { "limit out of range" }
        val fresh = events.filter { it.id.toLongOrNull() != null && it.id.toLong() > sinceIdExclusive }
            .distinctBy { it.id }.sortedBy { it.id.toLong() }.take(limit)
        val cursor = fresh.lastOrNull()?.id?.toLong() ?: sinceIdExclusive
        return fresh to cursor
    }
}

/** eng-29-05 私訊同步：離線寄件 outbox（序號排序、重試上限、已讀回執）。 */
object DirectMessageSyncPolicy {
    data class OutboxMessage(val messageId: String, val conversationId: String, val seq: Long, val body: String, val attempts: Int)

    data class SendPlan(val messages: List<OutboxMessage>, val dropped: List<String>)

    fun planSend(outbox: List<OutboxMessage>, conversationLastSeq: Map<String, Long>, maxAttempts: Int = 5): SendPlan {
        require(maxAttempts >= 1) { "maxAttempts must be positive" }
        val bySeq = outbox.sortedWith(compareBy({ it.conversationId }, { it.seq }))
        val seen = HashSet<Pair<String, Long>>()
        val send = ArrayList<OutboxMessage>()
        val drop = ArrayList<String>()
        bySeq.forEach { m ->
            require(m.body.isNotEmpty() && m.body.length <= 2_000) { "message body out of range" }
            if (m.attempts >= maxAttempts) drop.add(m.messageId)
            else {
                val last = conversationLastSeq[m.conversationId]
                if ((last == null || m.seq > last) && seen.add(m.conversationId to m.seq)) send.add(m)
            }
        }
        return SendPlan(send, drop)
    }
}
