package tw.pinuyumayan.app

import android.animation.ValueAnimator
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveableStateHolder
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import kotlinx.coroutines.delay
import tw.pinuyumayan.pds.*
import tw.pinuyumayan.search.PublicSearchWorkspace
import tw.pinuyumayan.language.PublicDictionaryScreen
import tw.pinuyumayan.communication.AndroidCommunicationOutbox
import tw.pinuyumayan.communication.CommunicationOutbox
import tw.pinuyumayan.communication.MemberCommunicationHost
import java.net.URI

private val topRoutes = listOf(HostRoute.Search, HostRoute.Dictionary, HostRoute.Messages, HostRoute.Settings)

@Composable
fun PlatformHost(
    graph: PlatformGraph,
    destination: HostDestination,
    navigate: (HostDestination) -> Unit,
    openExternal: (URI) -> Boolean,
    onWindowAppearance: (Boolean) -> Unit,
    onPrivateCommitted: (Boolean) -> Unit,
) {
    val appearance by graph.preferences.current.collectAsStateWithLifecycle()
    val systemDark = isSystemInDarkTheme()
    val dark = when (appearance.theme) {
        HostTheme.System -> systemDark
        HostTheme.Light -> false
        HostTheme.Dark -> true
    }
    val publicState = rememberSaveableStateHolder()
    // A deep-linked word gets temporary public state; do not accumulate every visited word in saved state.
    DisposableEffect(destination.wordId) {
        val word = destination.wordId
        onDispose { if (word != null) publicState.removeState("app-dictionary:" + word) }
    }
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    var systemMotion by remember { mutableStateOf(ValueAnimator.areAnimatorsEnabled()) }
    DisposableEffect(lifecycle) {
        val observer = LifecycleEventObserver { _, event ->
            if (event == Lifecycle.Event.ON_RESUME) systemMotion = ValueAnimator.areAnimatorsEnabled()
        }
        lifecycle.addObserver(observer)
        onDispose { lifecycle.removeObserver(observer) }
    }
    var externalFailure by remember { mutableStateOf(false) }
    val open: (URI) -> Unit = { if (!openExternal(it)) externalFailure = true }
    SideEffect {
        onWindowAppearance(dark)
        onPrivateCommitted(destination.route == HostRoute.Messages)
    }
    BackHandler(enabled = destination != HostDestination(HostRoute.Search)) {
        // The dictionary delegates its top deep-linked detail back to its host.
        val parent = if (destination.route == HostRoute.Dictionary && destination.wordId != null)
            HostRoute.Dictionary else HostRoute.Search
        navigate(HostDestination(parent))
    }
    PdsTheme(dark = dark, motionEnabled = !appearance.reduceMotion && systemMotion) {
        Surface(Modifier.fillMaxSize(), color = MaterialTheme.colorScheme.background,
            contentColor = MaterialTheme.colorScheme.onBackground) {
            Column(Modifier.fillMaxSize().windowInsetsPadding(WindowInsets.safeDrawing)
                .consumeWindowInsets(WindowInsets.safeDrawing).testTag("platform-host")) {
                PdsTopBar("卑南族文化")
                PdsTabs(topRoutes.map { it.label }, topRoutes.indexOf(destination.route), {
                    navigate(HostDestination(topRoutes[it]))
                })
                Box(Modifier.weight(1f).fillMaxWidth()) {
                    when (destination.route) {
                        HostRoute.Search -> publicState.SaveableStateProvider("app-search") {
                            PublicSearchWorkspace(graph.search, graph.dictionary,
                                onOpen = { open(HostLinks.content(it)) }, knowledgeWebOrigin = HostLinks.webOrigin,
                                onOpenExternal = open)
                        }
                        HostRoute.Dictionary -> publicState.SaveableStateProvider("app-dictionary:" + destination.wordId.orEmpty()) {
                            PublicDictionaryScreen(graph.dictionary, initialWordId = destination.wordId,
                                shareWebOrigin = HostLinks.webOrigin,
                                onCloseDetail = if (destination.wordId == null) null else ({
                                    navigate(HostDestination(HostRoute.Dictionary))
                                }))
                        }
                        HostRoute.Messages -> NativeMemberSurface(graph,
                            onBack = { navigate(HostDestination(HostRoute.Search)) },
                            onOpenWebsite = { open(HostLinks.messageWeb()) })
                        HostRoute.Settings -> HostSettings(graph, appearance)
                        HostRoute.UnavailableLink -> Column(Modifier.padding(16.dp)) {
                            PdsStatus("無法開啟此內容連結", "請從搜尋或詞典尋找公開內容。",
                                actionLabel = "前往搜尋", onAction = { navigate(HostDestination(HostRoute.Search)) })
                        }
                    }
                }
            }
            if (externalFailure) AlertDialog(onDismissRequest = { externalFailure = false },
                title = { Text("無法開啟網站") },
                text = { Text("請確認裝置有可用的瀏覽器，再重新開啟。") },
                confirmButton = { PdsButton("關閉", { externalFailure = false }) })
        }
    }
}

@Composable
private fun NativeMemberSurface(graph: PlatformGraph, onBack: () -> Unit, onOpenWebsite: () -> Unit) {
    val provided by graph.sessions.current.collectAsStateWithLifecycle()
    var now by remember(graph) { mutableLongStateOf(graph.nowEpochSec()) }
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    // Register once per lifecycle. A resumed Lifecycle immediately replays ON_RESUME
    // to a new observer; keying this effect by session would cause a /me feedback loop.
    DisposableEffect(lifecycle, graph) {
        val observer = LifecycleEventObserver { _, event ->
            if (event == Lifecycle.Event.ON_RESUME) {
                now = graph.nowEpochSec()
                graph.revalidateSession()
            }
        }
        lifecycle.addObserver(observer)
        onDispose { lifecycle.removeObserver(observer) }
    }
    LaunchedEffect(provided) {
        val current = provided ?: return@LaunchedEffect
        now = graph.nowEpochSec()
        while (current.validAt(now)) {
            delay(((current.expiresAtEpochSec - now).coerceIn(1, 30)) * 1000)
            now = graph.nowEpochSec()
        }
        graph.sessions.clear(current)
    }
    val session = provided?.takeIf { it.validAt(now) }
    if (session == null) {
        if (graph.sessions is ManagedNativeSessions) {
            NativeSignIn(graph.sessions,onOpenWebsite)
            return
        }
        Column(Modifier.fillMaxSize().padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            Text("私人訊息", style = MaterialTheme.typography.headlineMedium)
            PdsStatus("尚未登入", "您可以前往網站登入並使用私人訊息。返回 App 後，網站的登入狀態不會自動帶入。",
                actionLabel = "前往網站訊息", onAction = onOpenWebsite)
        }
        return
    }
    // Private content is intentionally outside SaveableStateProvider.
    key(session) {
        val context = LocalContext.current.applicationContext
        var outbox by remember { mutableStateOf<CommunicationOutbox?>(null) }
        var failed by remember { mutableStateOf(false) }
        var revision by remember { mutableIntStateOf(0) }
        LaunchedEffect(session, revision) {
            try { outbox = AndroidCommunicationOutbox.open(context, session.issuer, session.accountId) }
            catch (cancelled: kotlinx.coroutines.CancellationException) { throw cancelled }
            catch (_: Exception) { failed = true }
        }
        when {
            failed -> Column(Modifier.padding(16.dp)) {
                PdsStatus("無法開啟訊息儲存空間", "請稍後重試。",
                    actionLabel = "重試", onAction = { failed = false; revision++ })
            }
            outbox == null -> Column(Modifier.padding(16.dp)) { PdsSkeleton(loadingLabel = "開啟私人訊息") }
            else -> Column(Modifier.fillMaxSize()) {
                if (graph.sessions is ManagedNativeSessions) {
                    Row(Modifier.fillMaxWidth().padding(horizontal=16.dp,vertical=8.dp),
                        horizontalArrangement=Arrangement.spacedBy(12.dp)) {
                        Column(Modifier.weight(1f)) {
                            Text(session.displayName,style=MaterialTheme.typography.titleMedium)
                            Text("驗證帳號",style=MaterialTheme.typography.labelSmall,color=LocalPds.current.muted)
                        }
                        PdsButton("登出",{ graph.sessions.logout() },Modifier.widthIn(min=88.dp,max=120.dp),
                            kind=PdsButtonKind.Secondary)
                    }
                }
                Box(Modifier.weight(1f).fillMaxWidth()) {
                    MemberCommunicationHost(
                        token = session.bearer, sessionKey = session.sessionKey, client = graph.communication,
                        outbox = outbox!!, onBack = onBack,
                        onSignInRequired = { graph.sessions.clear(session) })
                }
            }
        }
    }
}

@Composable
private fun HostSettings(graph: PlatformGraph, appearance: HostAppearance) {
    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(16.dp)) {
        Text("外觀設定", style = MaterialTheme.typography.headlineMedium)
        Text("色彩模式", style = MaterialTheme.typography.titleMedium)
        PdsTabs(HostTheme.entries.map { it.label }, appearance.theme.ordinal, {
            graph.preferences.setTheme(HostTheme.entries[it])
        })
        val pds = LocalPds.current
        PdsSettingsRow("減少動態效果", "減少畫面切換及自動捲動的動畫。",
            modifier = Modifier.toggleable(value = appearance.reduceMotion, role = Role.Switch,
                onValueChange = { graph.preferences.setReducedMotion(it) })
                .semantics(mergeDescendants = true) { contentDescription = "減少動態效果" }) {
            // One labelled, checked setting row owns interaction; the visual thumb has no second focus.
            Switch(checked = appearance.reduceMotion, onCheckedChange = null,
                modifier = Modifier.clearAndSetSemantics {},
                colors = SwitchDefaults.colors(checkedThumbColor = MaterialTheme.colorScheme.onPrimary,
                    checkedTrackColor = pds.action, checkedBorderColor = pds.action,
                    uncheckedThumbColor = pds.muted, uncheckedTrackColor = pds.secondarySurface,
                    uncheckedBorderColor = pds.muted))
        }
        Text("設定會保留在這部裝置。", color = LocalPds.current.muted)
    }
}
