package tw.pinuyumayan.pds

import androidx.compose.foundation.*
import androidx.compose.foundation.layout.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.tooling.preview.Preview
import androidx.compose.ui.unit.dp

@Composable
fun PdsGallery(dark:Boolean=false) {
    var query by remember { mutableStateOf("") };var tab by remember { mutableIntStateOf(0) };var sheet by remember { mutableStateOf(false) };var checked by remember { mutableStateOf(false) }
    PdsTheme(dark=dark) { Column(Modifier.fillMaxSize().background(LocalPds.current.background).verticalScroll(rememberScrollState()).padding(16.dp),verticalArrangement=Arrangement.spacedBy(12.dp)) {
        Text("PDS Android Native V1.0",style=MaterialTheme.typography.headlineSmall,color=LocalPds.current.text)
        Text("元件圖鑑 / DEMO",color=LocalPds.current.muted)
        PdsButton("主操作",{sheet=true}); PdsButton("次要操作",{},kind=PdsButtonKind.Secondary)
        PdsButton("輪廓操作",{},kind=PdsButtonKind.Outline);PdsButton("停用狀態",{},enabled=false)
        PdsSearchField(query,{query=it},"搜尋文化、部落、族語")
        PdsTabs(listOf("全部","文化","影音","族語"),tab,{tab=it})
        PdsBusinessCard("文化探索","資料尚未接入","角框原稿沿用 PDS V2.0","查看元件",{sheet=true})
        PdsAvatarFrame { Text("示意",color=LocalPds.current.muted) }
        PdsAudioWavePlayer(PdsPlaybackState.NoSource,emptyList(),1f,{},{} )
        PdsPermissionPanel("裝置權限","允許後才能使用對應功能。此圖鑑不發起系統請求。","繼續","略過",{}, {})
        PdsSettingsRow("離線下載偏好","僅為操作展示") { Switch(checked,{checked=it}) }
        PdsOfflineBanner(true,"目前為圖鑑離線示意","重試",{})
        PdsSkeleton(loadingLabel="載入中")
        PdsBottomSheet(sheet,{sheet=false}) { PdsStatus("底部資訊板","展示原生底部面板",Modifier.padding(16.dp),"關閉",{sheet=false}) }
    } }
}
@Preview(name="PDS Light",widthDp=412,heightDp=900,showBackground=true)
@Composable private fun LightGallery(){PdsGallery(false)}
@Preview(name="PDS Dark",widthDp=412,heightDp=900,showBackground=true)
@Composable private fun DarkGallery(){PdsGallery(true)}
