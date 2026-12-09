package tw.pinuyumayan.communication

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import kotlinx.coroutines.CancellationException
import java.util.UUID
import java.util.concurrent.atomic.AtomicLong

data class PendingDirectMessage(val clientId: String, val text: String)
data class CommunicationScreenState(
    val inbox: List<Conversation> = emptyList(), val nextCursor: String? = null,
    val filter: String = "all", val search: String = "",
    val thread: CommunicationThread? = null, val draft: String = "",
    val pending: PendingDirectMessage? = null, val busy: Boolean = false,
    val error: String? = null, val notice: String? = null, val sessionExpired: Boolean = false,
    val scrollToLatest: Int = 0,
)

/** Private state lives only in this session instance; logout/session replacement erases it. */
class CommunicationController(
    private val api: CommunicationApiClient,
    private val token: String,
    private val outbox: CommunicationOutbox = CommunicationOutbox(tw.pinuyumayan.sync.SyncJournal()),
) {
    private val mutable = MutableStateFlow(CommunicationScreenState())
    val state: StateFlow<CommunicationScreenState> = mutable
    private val mutex = Mutex()
    private val epoch = AtomicLong()
    private var context: String? = null
    private var closed = false
    private val pending = outbox.pending().toMutableMap()
    private val drafts = pending.mapValues { it.value.text }.toMutableMap()

    fun close() {
        closed = true; epoch.incrementAndGet(); context = null
        drafts.clear(); pending.clear(); mutable.value = CommunicationScreenState(sessionExpired = true)
    }
    fun back() {
        epoch.incrementAndGet()
        mutable.value = mutable.value.copy(thread=null,draft="",pending=null,busy=false,error=null,notice=null)
    }
    fun editDraft(text: String) {
        val current = mutable.value
        val id = current.thread?.conversation?.id ?: return
        if (closed || current.pending != null || text.length > 2000) return
        drafts[id] = text
        mutable.value = current.copy(draft=text,error=null,notice=null)
    }
    private fun expire() {
        context = null; drafts.clear(); pending.clear(); closed = true; epoch.incrementAndGet()
        mutable.value = CommunicationScreenState(sessionExpired=true,error="登入狀態已更新，請重新登入後查看私人訊息。")
    }
    private fun errorText(code: String) = when(code) {
        "NETWORK_UNAVAILABLE" -> "連線中斷，訊息草稿已保留，可稍後重試。"
        "LOCAL_STORAGE_UNAVAILABLE" -> "無法安全儲存待確認訊息，請重新開啟私人訊息後再試。"
        "FORBIDDEN" -> "目前無法執行此操作，請重新整理對話狀態。"
        "COMMUNICATION_CONFLICT" -> "對話狀態已變更，請重新整理後再試。"
        "COMMUNICATION_UNAVAILABLE" -> "私人訊息服務暫時無法使用，請稍後重試。"
        "TRY_LATER" -> "操作較頻繁，請稍後再試。"
        "INVALID_RESPONSE" -> "無法確認伺服器回覆，草稿與待確認訊息已保留。"
        else -> "無法完成操作，請檢查輸入後再試。"
    }
    private suspend fun run(block: suspend (Long) -> Unit) {
        val requestedEpoch = epoch.get()
        mutex.withLock {
        if (closed || requestedEpoch != epoch.get()) return@withLock
        val version = requestedEpoch
        mutable.value = mutable.value.copy(busy=true,error=null,notice=null)
        try { block(version) }
        catch (cancelled: CancellationException) { throw cancelled }
        catch (failure: CommunicationFailure) {
            if (epoch.get() == version && !closed) {
                if (failure.code in setOf("AUTH_REQUIRED","SESSION_CHANGED")) expire()
                else mutable.value = mutable.value.copy(error=errorText(failure.code))
            }
        } finally {
            if (epoch.get() == version && !closed) mutable.value = mutable.value.copy(busy=false)
        }
        }
    }
    private fun active(version: Long) = !closed && version == epoch.get()
    private fun boundContext(): String = context ?: throw CommunicationFailure("SESSION_CHANGED")
    private suspend fun fetchThread(id: String, before: String? = null): CommunicationThread =
        withContext(Dispatchers.IO) { api.thread(token,id,before,context=boundContext()) }
    private fun adoptThread(thread: CommunicationThread, toLatest: Boolean = false) {
        val id = thread.conversation.id
        mutable.value = mutable.value.copy(thread=thread,draft=drafts[id].orEmpty(),pending=pending[id],
            scrollToLatest=mutable.value.scrollToLatest + if(toLatest) 1 else 0)
    }
    suspend fun loadInbox(filter: String = state.value.filter, search: String = state.value.search, more: Boolean = false) = run { version ->
        require(filter in setOf("all","requests","unread") && CommunicationContract.isSearch(search))
        val cursor = if(more) state.value.nextCursor else null
        if (more && cursor == null) return@run
        val result = withContext(Dispatchers.IO) { api.inbox(token,filter,search,cursor,context=context) }
        if (!active(version)) return@run
        context = result.context
        val rows = if(more) (state.value.inbox + result.items).distinctBy { it.id } else result.items
        mutable.value = mutable.value.copy(inbox=rows,nextCursor=result.nextCursor,filter=filter,search=search)
    }
    suspend fun open(id: String) = run { version ->
        val result = fetchThread(id)
        if(active(version)) adoptThread(result,toLatest=true)
    }
    suspend fun refreshThread() = run { version ->
        val old = state.value.thread ?: return@run
        val result = fetchThread(old.conversation.id)
        if(active(version)) adoptThread(mergeLatest(old,result))
    }
    suspend fun loadEarlier() = run { version ->
        val current = state.value.thread ?: return@run
        val before = current.nextBefore ?: return@run
        val page = fetchThread(current.conversation.id,before)
        if(active(version)) adoptThread(page.copy(items=merge(page.items,current.items)))
    }
    private fun mergeLatest(old: CommunicationThread, fresh: CommunicationThread): CommunicationThread {
        // If a whole new page arrived since the last read, preserve its cursor:
        // reusing the old (possibly null) cursor would skip the intervening history.
        val overlaps = fresh.items.any { next -> old.items.any { it.seq == next.seq } }
        val cursor = if(overlaps) old.nextBefore else fresh.nextBefore ?: old.nextBefore
        return fresh.copy(items=merge(old.items,fresh.items),nextBefore=cursor)
    }
    private fun merge(old: List<DirectMessage>, fresh: List<DirectMessage>): List<DirectMessage> {
        val combined = old.associateBy { it.seq }.toMutableMap()
        fresh.forEach { next ->
            val previous = combined[next.seq]
            if(previous != null && (previous.clientId != next.clientId || previous.text != next.text || previous.own != next.own))
                throw CommunicationFailure("INVALID_RESPONSE")
            combined[next.seq] = next
        }
        return combined.values.sortedBy { it.seq.toLong() }
    }
    suspend fun start(handle: String) = run { version ->
        require(CommunicationContract.isHandle(handle))
        val receipt = withContext(Dispatchers.IO) { api.start(token,boundContext(),handle) }
        if (!active(version)) return@run
        val next = fetchThread(receipt.conversationId!!)
        if(active(version)) adoptThread(next,toLatest=true)
    }
    suspend fun decide(accept: Boolean) = run { version ->
        val thread = state.value.thread ?: return@run
        withContext(Dispatchers.IO) { api.decide(token,boundContext(),thread.conversation.id,accept) }
        if (!active(version)) return@run
        val next = fetchThread(thread.conversation.id)
        if(active(version)) adoptThread(next)
    }
    suspend fun setBlocked(block: Boolean) = run { version ->
        val thread = state.value.thread ?: return@run
        withContext(Dispatchers.IO) { api.relationship(token,boundContext(),thread.conversation.peer,if(block) "block" else "unblock") }
        if (!active(version)) return@run
        val next = fetchThread(thread.conversation.id)
        if(active(version)) adoptThread(next)
    }
    suspend fun send() = run { version ->
        val current = state.value
        val thread = current.thread ?: return@run
        if(!thread.conversation.canSend) throw CommunicationFailure("FORBIDDEN",403)
        val id = thread.conversation.id
        val message = pending[id] ?: PendingDirectMessage(UUID.randomUUID().toString(),current.draft.trim())
        if(!CommunicationContract.isMessageText(message.text)) throw CommunicationFailure("INVALID_INPUT")
        withContext(Dispatchers.IO) { outbox.enqueue(id,message) }
        // Navigation may change while the durable write is in flight. Keep its
        // original id for this session without restoring an obsolete screen.
        if(!closed) {
            pending[id] = message
            drafts[id] = message.text
        }
        if(!active(version)) return@run
        mutable.value = mutable.value.copy(pending=message,draft=message.text)
        withContext(Dispatchers.IO) { api.send(token,boundContext(),id,message.clientId,message.text) }
        if(!active(version)) return@run
        // Persist the validated acknowledgement before discarding local retry state.
        withContext(Dispatchers.IO) { outbox.acknowledge(message.clientId) }
        if(!active(version)) return@run
        pending.remove(id); drafts.remove(id)
        mutable.value = mutable.value.copy(pending=null,draft="",notice="訊息已傳送。")
        val latest = fetchThread(id)
        if(active(version)) adoptThread(mergeLatest(thread,latest),toLatest=true)
    }
    suspend fun markRead(through: String) = run { version ->
        val thread = state.value.thread ?: return@run
        require(thread.items.any { it.seq == through })
        withContext(Dispatchers.IO) { api.read(token,boundContext(),thread.conversation.id,through) }
        if(active(version)) mutable.value = mutable.value.copy(notice="已更新閱讀位置。")
    }
}
