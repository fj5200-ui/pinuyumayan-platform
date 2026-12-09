package tw.pinuyumayan.pds
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createComposeRule
import org.junit.Rule
import org.junit.Test
import org.junit.Assert.assertEquals
class ComponentTest {
    @get:Rule val compose=createComposeRule()
    @Test fun enabledButtonCallsCallback(){var clicks=0;compose.setContent{PdsTheme{PdsButton("Open",{clicks++})}};compose.onNodeWithText("Open").performClick();compose.runOnIdle{assertEquals(1,clicks)}}
    @Test fun disabledButtonNotEnabled(){compose.setContent{PdsTheme{PdsButton("Disabled",{},enabled=false)}};compose.onNodeWithText("Disabled").assertIsNotEnabled()}
    @Test fun tabSelectionDelegates(){var tab=-1;compose.setContent{PdsTheme{PdsTabs(listOf("All","Culture"),0,{tab=it})}};compose.onNodeWithText("Culture").performClick();compose.runOnIdle{assertEquals(1,tab)}}
    @Test fun noSourceDisablesSpeed(){compose.setContent{PdsTheme{PdsAudioWavePlayer(PdsPlaybackState.NoSource,emptyList(),1f,{}, {})}};compose.onNodeWithText("1.0×").assertIsNotEnabled()}
}
