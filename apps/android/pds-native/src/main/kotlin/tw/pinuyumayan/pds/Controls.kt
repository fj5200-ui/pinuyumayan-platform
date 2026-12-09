package tw.pinuyumayan.pds

import androidx.compose.animation.core.animateDpAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.*
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsPressedAsState
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.*
import androidx.compose.ui.draw.*
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.*
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.*
import androidx.compose.ui.unit.dp

enum class PdsButtonKind { Primary, Secondary, Outline, Destructive }
@Composable
fun PdsButton(label: String, onClick: () -> Unit, modifier: Modifier = Modifier,
    kind: PdsButtonKind = PdsButtonKind.Primary, enabled: Boolean = true, busy: Boolean = false) {
    val t=LocalPds.current; val motion=LocalPdsMotion.current
    val loadingLabel=androidx.compose.ui.res.stringResource(R.string.pds_loading)
    val interaction=remember { MutableInteractionSource() }; val pressed by interaction.collectIsPressedAsState()
    val depth by animateDpAsState(if (pressed) 0.dp else 3.dp, tween(if (motion) 180 else 0), label="pds-press-depth")
    val active=enabled && !busy; val shape=RoundedCornerShape(12.dp)
    val fill=when(kind){ PdsButtonKind.Primary->t.action; PdsButtonKind.Secondary->t.secondarySurface; PdsButtonKind.Outline->t.surface; PdsButtonKind.Destructive->t.culture }
    val fg=when(kind){ PdsButtonKind.Primary->Color.White; PdsButtonKind.Destructive->if(t.dark)t.background else Color.White; else->t.link }
    val edge=if(kind==PdsButtonKind.Primary || kind==PdsButtonKind.Destructive) Color.Black.copy(alpha=.26f) else t.line
    val background=if(active)fill else t.secondarySurface
    Box(modifier.heightIn(min=51.dp).padding(bottom=3.dp).semantics { if(busy) stateDescription=loadingLabel }) {
        Box(Modifier.matchParentSize().offset(y=depth).background(if(active)edge else t.line, shape))
        Row(Modifier.fillMaxWidth().heightIn(min=48.dp).clip(shape).background(background)
            .border(1.dp, if(kind==PdsButtonKind.Outline)t.line else Color.White.copy(alpha=.10f),shape)
            .clickable(interactionSource=interaction, indication=LocalIndication.current, enabled=active, role=Role.Button,onClick=onClick)
            .drawWithContent { drawContent(); drawLine(Color.White.copy(alpha=.24f),Offset(12.dp.toPx(),1.dp.toPx()),Offset(size.width-12.dp.toPx(),1.dp.toPx()),1.dp.toPx()) }
            .padding(horizontal=16.dp,vertical=10.dp), horizontalArrangement=Arrangement.Center,verticalAlignment=Alignment.CenterVertically) {
            if(busy) { CircularProgressIndicator(Modifier.size(18.dp),strokeWidth=2.dp,color=t.link); Spacer(Modifier.width(8.dp)) }
            Text(label,color=if(active)fg else t.muted,style=MaterialTheme.typography.labelLarge)
        }
    }
}
@Composable
fun PdsTabs(labels: List<String>, selected: Int, onSelect: (Int)->Unit, modifier: Modifier=Modifier) {
    val t=LocalPds.current
    Row(modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).selectableGroup()
        .background(t.secondarySurface,RoundedCornerShape(14.dp)).padding(4.dp),horizontalArrangement=Arrangement.spacedBy(4.dp)) {
        labels.forEachIndexed { i,label ->
            val active=i==selected
            Column(Modifier.clip(RoundedCornerShape(10.dp)).background(if(active)t.surface else Color.Transparent)
                .selectable(active,role=Role.Tab,onClick={onSelect(i)}).heightIn(min=48.dp).padding(horizontal=16.dp,vertical=8.dp),horizontalAlignment=Alignment.CenterHorizontally) {
                Text(label,color=if(active)t.link else t.muted,style=MaterialTheme.typography.labelLarge)
                Spacer(Modifier.height(5.dp)); Box(Modifier.width(24.dp).height(3.dp).background(if(active)t.action else Color.Transparent,CircleShape))
            }
        }
    }
}
@Composable
fun PdsSearchField(value:String, onChange:(String)->Unit, label:String, modifier:Modifier=Modifier) {
    OutlinedTextField(value,onChange,modifier.fillMaxWidth(),singleLine=true,label={Text(label)},
        leadingIcon={Canvas(Modifier.size(24.dp).clearAndSetSemantics {}) { val c=Color(0xFF80808A); drawCircle(c, radius=size.width*.29f,center=Offset(size.width*.42f,size.height*.42f),style=androidx.compose.ui.graphics.drawscope.Stroke(2.dp.toPx()));drawLine(c,Offset(size.width*.64f,size.height*.64f),Offset(size.width*.90f,size.height*.90f),2.dp.toPx(),StrokeCap.Round) }}, shape=RoundedCornerShape(14.dp))
}
@Composable
fun PdsCard(modifier: Modifier=Modifier, decorated:Boolean=false, content:@Composable ColumnScope.()->Unit) {
    val t=LocalPds.current
    Box(modifier.fillMaxWidth().clip(RoundedCornerShape(18.dp)).background(t.surface).border(1.dp,t.line,RoundedCornerShape(18.dp))) {
        if(decorated){
            val asset=if(t.dark) R.drawable.pds_corner_dark else R.drawable.pds_corner_light
            Image(painterResource(asset),null,Modifier.align(Alignment.TopStart).size(52.dp,36.dp),contentScale=ContentScale.Fit)
            Image(painterResource(asset),null,Modifier.align(Alignment.BottomEnd).size(52.dp,36.dp).rotate(180f),contentScale=ContentScale.Fit)
        }
        Column(Modifier.fillMaxWidth().padding(horizontal=16.dp,vertical=if(decorated)40.dp else 16.dp),verticalArrangement=Arrangement.spacedBy(8.dp),content=content)
    }
}
@Composable
fun PdsAvatarFrame(modifier:Modifier=Modifier, portrait:@Composable ()->Unit) {
    val t=LocalPds.current
    Box(modifier.size(160.dp,110.dp)) {
        Box(Modifier.offset(x=48.dp,y=20.dp).size(64.dp).clip(CircleShape).background(t.secondarySurface),contentAlignment=Alignment.Center){portrait()}
        Image(painterResource(if(t.dark) R.drawable.pds_avatar_dark else R.drawable.pds_avatar_light),null,Modifier.matchParentSize(),contentScale=ContentScale.Fit)
    }
}
@Composable
fun PdsStatus(title:String, description:String, modifier:Modifier=Modifier, actionLabel:String?=null, onAction:(()->Unit)?=null) {
    PdsCard(modifier) { Text(title,style=MaterialTheme.typography.titleMedium);Text(description,color=LocalPds.current.muted)
        if(actionLabel!=null && onAction!=null) PdsButton(actionLabel,onAction,kind=PdsButtonKind.Secondary) }
}
@Composable
fun PdsSkeleton(modifier:Modifier=Modifier, loadingLabel:String) {
    val t=LocalPds.current
    Column(modifier.fillMaxWidth().clearAndSetSemantics { contentDescription=loadingLabel },verticalArrangement=Arrangement.spacedBy(8.dp)) {
        listOf(.94f,.72f,.84f).forEach { width-> Box(Modifier.fillMaxWidth(width).height(16.dp).background(t.secondarySurface,RoundedCornerShape(6.dp))) }
    }
}
@Composable
fun PdsBusinessCard(title:String, subtitle:String, detail:String, actionLabel:String,onOpen:()->Unit, modifier:Modifier=Modifier, media:(@Composable ()->Unit)?=null) {
    PdsCard(modifier,decorated=true) { media?.invoke();Text(title,style=MaterialTheme.typography.titleLarge);Text(subtitle,color=LocalPds.current.link);Text(detail,color=LocalPds.current.muted);PdsButton(actionLabel,onOpen,kind=PdsButtonKind.Secondary) }
}
