package tw.pinuyumayan.pds

import androidx.compose.foundation.*
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.*
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.input.pointer.PointerEventType
import androidx.compose.ui.input.pointer.PointerType
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.*
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.delay

@Composable
fun PdsSpeedMenu(speed:Float,onSpeed:(Float)->Unit,enabled:Boolean, modifier:Modifier=Modifier) {
    var expanded by remember { mutableStateOf(false) }
    LaunchedEffect(enabled) { if(!enabled) expanded=false }
    Box(modifier) {
        TextButton(onClick={expanded=true},enabled=enabled,modifier=Modifier.sizeIn(minWidth=48.dp,minHeight=48.dp)) { Text("${speed}×") }
        DropdownMenu(expanded=expanded,onDismissRequest={expanded=false}) {
            PdsSpeeds.forEach { value-> DropdownMenuItem(text={Text("${value}×")},onClick={expanded=false;onSpeed(value)},modifier=Modifier.semantics { selected=value==speed }) }
        }
    }
}
// Samples must originate from decoded media or authoritative analysis. No fabricated bars.
@Composable
fun PdsAudioWavePlayer(state:PdsPlaybackState,samples:List<Float>,speed:Float,onToggle:()->Unit,onSpeed:(Float)->Unit,
    modifier:Modifier=Modifier,sourceLabel:String?=null) {
    val t=LocalPds.current; val values=remember(samples){normalizedWaveform(samples)}
    val action=stringResource(if(state==PdsPlaybackState.Playing)R.string.pds_pause else R.string.pds_play)
    val stateLabel=stringResource(when(state){PdsPlaybackState.NoSource->R.string.pds_no_source;PdsPlaybackState.Buffering->R.string.pds_buffering;PdsPlaybackState.Error->R.string.pds_error;else->if(values.isEmpty()) R.string.pds_no_waveform else if(state==PdsPlaybackState.Playing)R.string.pds_playing else R.string.pds_ready})
    PdsCard(modifier) {
        sourceLabel?.let { Text(it,color=t.muted,style=MaterialTheme.typography.labelSmall) }
        Row(verticalAlignment=Alignment.CenterVertically) {
            Box(Modifier.weight(1f).heightIn(min=56.dp).clip(RoundedCornerShape(10.dp)).background(t.secondarySurface)
                .clickable(enabled=state.canToggle(),role=Role.Button,onClickLabel=action,onClick=onToggle)
                .semantics { contentDescription=action;stateDescription=stateLabel }.padding(8.dp),contentAlignment=Alignment.Center) {
                if(values.isEmpty()) Text(if(state.canToggle())action else stateLabel,color=t.muted)
                else Canvas(Modifier.fillMaxWidth().height(36.dp).clearAndSetSemantics {}) {
                    val n=minOf(96,values.size); val step=size.width/n
                    for(i in 0 until n){val v=values[(i.toLong()*values.size/n).toInt()];val h=v*size.height; val x=(i+.5f)*step
                        drawLine(t.link,Offset(x,(size.height-h)/2),Offset(x,(size.height+h)/2),strokeWidth=minOf(3.dp.toPx(),step*.58f),cap=StrokeCap.Round)}
                }
            }
            PdsSpeedMenu(speed,onSpeed,state.canSetSpeed())
        }
        Text(stateLabel,style=MaterialTheme.typography.labelSmall,color=t.muted)
    }
}
// Host supplies Media3/decoder surface, focus and menu state; never controls a fake player.
@Composable
fun PdsVideoChrome(state:PdsPlaybackState, menuOpen:Boolean,controlFocused:Boolean, modifier:Modifier=Modifier,
    video:@Composable ()->Unit, controls:@Composable ()->Unit, revealRequest:Int=0) {
    var revealed by remember { mutableStateOf(true) };var activity by remember { mutableIntStateOf(0) }
    val autoHide=shouldHideVideoControls(state,menuOpen,controlFocused)
    val revealLabel=stringResource(R.string.pds_show_controls)
    LaunchedEffect(state,autoHide,activity,revealRequest){revealed=true;if(autoHide){delay(PDS_VIDEO_HIDE_DELAY_MS);revealed=false}}
    Box(modifier.fillMaxWidth().clip(RoundedCornerShape(14.dp)).pointerInput(Unit) {
        awaitPointerEventScope { while(true) {
            val event=awaitPointerEvent()
            if((event.type==PointerEventType.Move || event.type==PointerEventType.Enter) && event.changes.any { it.type==PointerType.Mouse }) { revealed=true;activity++ }
        } }
    }) {
        video()
        // First tap reveals controls only; host can increment revealRequest on keyboard input.
        Box(Modifier.matchParentSize().pointerInput(Unit){detectTapGestures(onTap={revealed=true;activity++})})
        if(revealed || !autoHide) Box(Modifier.align(Alignment.BottomCenter).fillMaxWidth()){controls()}
        else Box(Modifier.matchParentSize().semantics { onClick { revealed=true;activity++;true };contentDescription=revealLabel })
    }
}
