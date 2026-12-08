package tw.pinuyumayan.sync

/** eng-29-07: consume each board's ordered events before coalescing updates. */
object CommunitySyncPolicy {
    data class Post(val postId: String, val boardId: String, val seq: Long, val updatedAtMs: Long, val deleted: Boolean = false)
    data class Pull(val posts: List<Post>, val nextCursorByBoard: Map<String, Long>)

    private fun valid(p: Post) = p.postId.isNotBlank() && p.boardId.isNotBlank() && p.seq > 0 && p.updatedAtMs >= 0
    private fun key(p: Post) = p.boardId to p.postId

    /** A board cursor identifies a unique event. Never advance past conflicting events or unconsumed updates. */
    fun pull(events: List<Post>, cursorByBoard: Map<String, Long>, batchLimit: Int = 100): Pull {
        require(batchLimit in 1..500) { "batchLimit out of range" }
        require(cursorByBoard.all { it.key.isNotBlank() && it.value >= 0 }) { "invalid cursor" }
        val fresh = events.filter { valid(it) && it.seq > (cursorByBoard[it.boardId] ?: 0L) }.distinct()
        require(fresh.groupBy { it.boardId to it.seq }.values.none { it.size > 1 }) { "conflicting board sequence" }
        val consumed = fresh.sortedWith(compareBy({ it.boardId }, { it.seq })).take(batchLimit)
        val next = cursorByBoard.toMutableMap()
        consumed.forEach { next[it.boardId] = it.seq }
        // Coalesce only after taking an ordered batch, so the cursor cannot skip a later event.
        return Pull(consumed.groupBy(::key).values.map { it.last() }, next)
    }

    /** Server sequence outranks wall-clock timestamps. Callers must persist the pull cursor with the merged cache. */
    fun merge(local: List<Post>, server: List<Post>): List<Post> {
        require(local.all(::valid) && server.all(::valid)) { "invalid post" }
        val byId = LinkedHashMap<Pair<String, String>, Post>()
        local.forEach { p ->
            val old = byId[key(p)]
            if (old == null || p.seq > old.seq || (p.seq == old.seq && (p.deleted || (!old.deleted && p.updatedAtMs >= old.updatedAtMs)))) byId[key(p)] = p
        }
        server.sortedWith(compareBy<Post>({ it.boardId }, { it.seq }, { it.deleted }, { it.updatedAtMs })).forEach { p ->
            val old = byId[key(p)]
            if (old == null || p.seq > old.seq || (p.seq == old.seq && (p.deleted || (!old.deleted && p.updatedAtMs >= old.updatedAtMs)))) byId[key(p)] = p
        }
        return byId.values.filterNot { it.deleted }
    }

    /** Report only existing live copies removed by the effective latest event. */
    fun tombstones(local: List<Post>, server: List<Post>): List<String> {
        val live = merge(local, server).map(::key).toSet()
        val deleted = server.filter { it.deleted }.map(::key).toSet()
        return local.filter { !it.deleted && key(it) in deleted && key(it) !in live }.map { it.postId }.distinct()
    }
}
