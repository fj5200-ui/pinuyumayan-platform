package tw.pinuyumayan.communication

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.launch
import tw.pinuyumayan.pds.*
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale

private val communicationTime = DateTimeFormatter.ofPattern("yyyy/MM/dd HH:mm",Locale.TAIWAN)
    .withZone(ZoneId.of("Asia/Taipei"))

/**
 * Native member messages surface for the existing app-messages route.
 * The host provides the active session, navigation and authenticated sign-in action.
 * This component does not serialize private drafts to saved state, shared storage or logs.
 */
@Composable
fun MemberCommunicationHost(
    token: String,
    sessionKey: String,
    client: CommunicationApiClient,
    outbox: CommunicationOutbox,
    modifier: Modifier = Modifier,
    onBack: () -> Unit,
    onSignInRequired: () -> Unit,
) {
    val controller = remember(client,sessionKey,token,outbox) { CommunicationController(client,token,outbox) }
    DisposableEffect(controller) { onDispose { controller.close() } }
    val state by controller.state.collectAsState()
    val scope = rememberCoroutineScope()
    var search by remember(controller) { mutableStateOf("") }
    var handle by remember(controller) { mutableStateOf("") }
    val list = rememberLazyListState()
    val motion = LocalPdsMotion.current
    LaunchedEffect(controller) { controller.loadInbox() }
    LaunchedEffect(state.scrollToLatest) {
        val thread = state.thread
        if(thread != null && thread.items.isNotEmpty()) {
            val index = thread.items.lastIndex + if(thread.nextBefore != null) 1 else 0
            if(motion) list.animateScrollToItem(index) else list.scrollToItem(index)
        }
    }
    BackHandler(enabled=state.thread != null) { controller.back() }
    Surface(modifier.fillMaxSize(),color=MaterialTheme.colorScheme.background,
        contentColor=MaterialTheme.colorScheme.onBackground) {
    Column(Modifier.fillMaxSize().safeDrawingPadding().imePadding().padding(16.dp),verticalArrangement=Arrangement.spacedBy(10.dp)) {
        PdsTopBar(
            state.thread?.conversation?.peer?.let { "@$it" } ?: "私人訊息",
            navigation={ PdsButton("返回",{
                if(state.thread != null) controller.back() else onBack()
            },modifier=Modifier.width(88.dp),kind=PdsButtonKind.Secondary) },
        )
        if(state.busy) LinearProgressIndicator(Modifier.fillMaxWidth())
        state.error?.let { Text(it,color=MaterialTheme.colorScheme.error,modifier=Modifier.semantics { liveRegion=LiveRegionMode.Polite }) }
        state.notice?.let { Text(it,color=LocalPds.current.muted,modifier=Modifier.semantics { liveRegion=LiveRegionMode.Polite }) }
        if(state.sessionExpired) {
            PdsStatus("請重新登入","私人訊息僅供目前登入的會員查看。",actionLabel="登入",onAction=onSignInRequired)
        } else {
            val thread = state.thread
            if(thread == null) {
                PdsSearchField(search,{search=it},"搜尋對話中的帳號")
                Row(horizontalArrangement=Arrangement.spacedBy(8.dp)) {
                    PdsButton("搜尋",{scope.launch { controller.loadInbox(search=search) }},
                        modifier=Modifier.weight(1f),enabled=!state.busy && CommunicationContract.isSearch(search))
                    PdsButton("重新整理",{scope.launch { controller.loadInbox() }},
                        modifier=Modifier.weight(1f),kind=PdsButtonKind.Secondary,enabled=!state.busy)
                }
                PdsTabs(listOf("全部","邀請","未讀"),listOf("all","requests","unread").indexOf(state.filter),{
                    if(!state.busy && CommunicationContract.isSearch(search)) scope.launch { controller.loadInbox(listOf("all","requests","unread")[it],search) }
                })
                LazyColumn(Modifier.weight(1f),verticalArrangement=Arrangement.spacedBy(10.dp)) {
                    if(state.inbox.isEmpty() && !state.busy) item { PdsStatus("沒有對話","可用公開帳號邀請對方聊天；對方的隱私與封鎖設定會一併套用。") }
                    items(state.inbox,key={it.id}) { row ->
                        PdsCard {
                            Text("@"+row.peer,style=MaterialTheme.typography.titleMedium)
                            Text(when(row.state) { "pending" -> if(row.direction=="incoming") "對方邀請你聊天" else "等待對方接受邀請"; "active" -> if(row.unread>0) "${row.unread} 則未讀" else "對話中"; "declined" -> "邀請已婉拒"; else -> "對話已關閉" },color=LocalPds.current.muted)
                            PdsButton("開啟 @"+row.peer,{scope.launch { controller.open(row.id) }},kind=PdsButtonKind.Secondary,enabled=!state.busy)
                        }
                    }
                    if(state.nextCursor != null) item { PdsButton("更多對話",{scope.launch { controller.loadInbox(more=true) }},enabled=!state.busy,kind=PdsButtonKind.Outline) }
                }
                OutlinedTextField(handle,{handle=it},Modifier.fillMaxWidth(),label={Text("對方公開帳號")},singleLine=true,enabled=!state.busy)
                PdsButton("開始對話",{scope.launch { controller.start(handle) }},enabled=!state.busy && CommunicationContract.isHandle(handle))
            } else {
                val c = thread.conversation
                if(c.state=="pending" && c.direction=="incoming" && !c.blockedBySelf) {
                    Row(horizontalArrangement=Arrangement.spacedBy(8.dp)) {
                        PdsButton("接受邀請",{scope.launch { controller.decide(true) }},Modifier.weight(1f),enabled=!state.busy)
                        PdsButton("婉拒邀請",{scope.launch { controller.decide(false) }},Modifier.weight(1f),kind=PdsButtonKind.Outline,enabled=!state.busy)
                    }
                }
                Row(horizontalArrangement=Arrangement.spacedBy(8.dp)) {
                    PdsButton("重新整理",{scope.launch { controller.refreshThread() }},Modifier.weight(1f),kind=PdsButtonKind.Secondary,enabled=!state.busy)
                    PdsButton(if(c.blockedBySelf) "解除封鎖" else "封鎖帳號",
                        {scope.launch { controller.setBlocked(!c.blockedBySelf) }},Modifier.weight(1f),kind=PdsButtonKind.Outline,enabled=!state.busy)
                }
                LazyColumn(Modifier.weight(1f).fillMaxWidth(),state=list,verticalArrangement=Arrangement.spacedBy(8.dp)) {
                    if(thread.nextBefore != null) item(key="earlier") {
                        PdsButton("較早訊息",{scope.launch { controller.loadEarlier() }},enabled=!state.busy,kind=PdsButtonKind.Outline)
                    }
                    items(thread.items,key={it.seq}) { message ->
                        PdsCard {
                            Text(if(message.own) "你" else "@"+c.peer,color=LocalPds.current.muted,style=MaterialTheme.typography.labelMedium)
                            Text(message.text)
                            Text(communicationTime.format(Instant.parse(message.sentAt))+" 台灣時間"+
                                when(message.status) {"saved"->" · 已傳送";"read"->" · 已讀";else->""},
                                color=LocalPds.current.muted,style=MaterialTheme.typography.labelSmall)
                        }
                    }
                    if(thread.items.isEmpty() && !state.busy) item { Text("尚無訊息",color=LocalPds.current.muted) }
                }
                val visibleThrough = list.layoutInfo.visibleItemsInfo.mapNotNull { visible ->
                    thread.items.firstOrNull { it.seq == visible.key }
                }.maxByOrNull { it.seq.toLong() }?.seq
                if(visibleThrough != null) {
                    PdsButton("標記畫面內訊息已讀",{scope.launch { controller.markRead(visibleThrough) }},
                        enabled=!state.busy,kind=PdsButtonKind.Outline)
                }
                if(c.canSend) {
                    OutlinedTextField(state.draft,{controller.editDraft(it)},Modifier.fillMaxWidth(),
                        label={Text("訊息")},minLines=1,maxLines=4,enabled=!state.busy && state.pending==null,
                        supportingText={Text(if(state.pending!=null) "待確認的訊息將使用原傳送編號重試。" else "${state.draft.length}／2000")})
                    PdsButton(if(state.pending!=null) "重試傳送" else "傳送",{scope.launch { controller.send() }},
                        enabled=!state.busy && (state.pending!=null || CommunicationContract.isMessageText(state.draft.trim())))
                } else {
                    Text(if(c.blockedBySelf) "已封鎖此帳號。" else if(c.state=="pending") "對話邀請尚未接受。" else "目前無法傳送訊息。",color=LocalPds.current.muted)
                }
            }
        }
    }
    }
}
