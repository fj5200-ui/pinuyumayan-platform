package tw.pinuyumayan.pds

import androidx.compose.foundation.*
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.*
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.*
import androidx.compose.ui.*
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.unit.dp

// Inset handling belongs to the scaffold. Do not double-apply the same system inset.
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun PdsTopBar(title:String, modifier:Modifier=Modifier, navigation:@Composable ()->Unit={}, actions:@Composable RowScope.()->Unit={}) {
    TopAppBar(title={Text(title)},modifier=modifier,navigationIcon=navigation,actions=actions,
        colors=TopAppBarDefaults.topAppBarColors(containerColor=LocalPds.current.surface,titleContentColor=LocalPds.current.text))
}
data class PdsDestination(val id:String,val label:String,val icon:ImageVector)
@Composable
fun PdsBottomNavigation(items:List<PdsDestination>, selectedId:String, onSelect:(String)->Unit, modifier:Modifier=Modifier) {
    val t=LocalPds.current
    NavigationBar(modifier,containerColor=t.surface) {
        items.forEach { item -> NavigationBarItem(selected=item.id==selectedId,onClick={onSelect(item.id)},
            icon={Icon(item.icon,contentDescription=null)},label={Text(item.label)},
            colors=NavigationBarItemDefaults.colors(selectedIconColor=t.link,selectedTextColor=t.link,indicatorColor=t.secondarySurface,unselectedIconColor=t.muted,unselectedTextColor=t.muted)) }
    }
}
@Composable
fun PdsAdaptiveScaffold(items:List<PdsDestination>,selectedId:String,onSelect:(String)->Unit,expanded:Boolean,
    topBar:@Composable ()->Unit={}, snackbarHost:@Composable ()->Unit={}, content:@Composable (PaddingValues)->Unit) {
    val t=LocalPds.current
    Scaffold(containerColor=t.background,topBar=topBar,snackbarHost=snackbarHost,
        bottomBar={if(!expanded)PdsBottomNavigation(items,selectedId,onSelect)}) { padding ->
        Row(Modifier.fillMaxSize().padding(padding)) {
            if(expanded)NavigationRail(containerColor=t.surface){items.forEach { item->NavigationRailItem(selected=item.id==selectedId,onClick={onSelect(item.id)},icon={Icon(item.icon,null)},label={Text(item.label)}) }}
            Box(Modifier.weight(1f)){content(PaddingValues(0.dp))}
        }
    }
}
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun PdsBottomSheet(visible:Boolean,onDismiss:()->Unit,content:@Composable ColumnScope.()->Unit) {
    if(visible)ModalBottomSheet(onDismissRequest=onDismiss,containerColor=LocalPds.current.surface,
        contentColor=LocalPds.current.text,content=content)
}
@Composable
fun PdsPermissionPanel(title:String, rationale:String,requestLabel:String,skipLabel:String,onRequest:()->Unit,onSkip:()->Unit,modifier:Modifier=Modifier) {
    PdsCard(modifier) { Text(title,style=MaterialTheme.typography.titleLarge);Text(rationale,color=LocalPds.current.muted)
        PdsButton(requestLabel,onRequest);PdsButton(skipLabel,onSkip,kind=PdsButtonKind.Secondary) }
}
@Composable
fun PdsSettingsRow(title:String,summary:String,modifier:Modifier=Modifier, trailing:@Composable ()->Unit={}) {
    ListItem(headlineContent={Text(title)},supportingContent={Text(summary)},trailingContent=trailing,modifier=modifier.heightIn(min=48.dp),colors=ListItemDefaults.colors(containerColor=LocalPds.current.surface))
}
@Composable
fun PdsOnboarding(step:Int,total:Int,title:String,description:String,nextLabel:String,onNext:()->Unit,modifier:Modifier=Modifier,illustration:@Composable ()->Unit={}) {
    require(total>0 && step in 1..total)
    PdsCard(modifier) { illustration();Text("$step / $total",color=LocalPds.current.link);LinearProgressIndicator(progress={step.toFloat()/total},modifier=Modifier.fillMaxWidth())
        Text(title,style=MaterialTheme.typography.headlineSmall);Text(description,color=LocalPds.current.muted);PdsButton(nextLabel,onNext) }
}
@Composable
fun PdsOfflineBanner(offline:Boolean,message:String, retryLabel:String,onRetry:()->Unit, modifier:Modifier=Modifier) {
    if(offline)Surface(modifier.fillMaxWidth(),color=LocalPds.current.secondarySurface,shape=RoundedCornerShape(12.dp)) {
        Row(Modifier.padding(horizontal=12.dp,vertical=4.dp),verticalAlignment=Alignment.CenterVertically){Text(message,Modifier.weight(1f),color=LocalPds.current.text);TextButton(onClick=onRetry,modifier=Modifier.heightIn(min=48.dp)){Text(retryLabel,color=LocalPds.current.link)}}
    }
}
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun PdsPullToRefresh(refreshing:Boolean,onRefresh:()->Unit,modifier:Modifier=Modifier,content:@Composable ()->Unit) {
    PullToRefreshBox(isRefreshing=refreshing,onRefresh=onRefresh,modifier=modifier){content()}
}
@Composable
fun PdsSnackbarHost(state:SnackbarHostState,modifier:Modifier=Modifier) {
    SnackbarHost(state,modifier){data->Snackbar(snackbarData=data,containerColor=LocalPds.current.text,contentColor=LocalPds.current.surface,actionColor=LocalPds.current.surface)}
}
// Actual system splash requires host Android splash-screen theme and app startup integration.
@Composable
fun PdsSplashContent(status:String,modifier:Modifier=Modifier,logo:@Composable ()->Unit) {
    Box(modifier.fillMaxSize().background(LocalPds.current.background),contentAlignment=Alignment.Center){
        Column(horizontalAlignment=Alignment.CenterHorizontally,verticalArrangement=Arrangement.spacedBy(16.dp)){logo();Text(status,color=LocalPds.current.muted)}
    }
}
