package tw.pinuyumayan.pds

import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.dp

@Immutable
data class PdsTokens(val background: Color, val surface: Color, val secondarySurface: Color,
    val text: Color, val muted: Color, val line: Color, val action: Color, val link: Color,
    val culture: Color, val dark: Boolean)
val PdsLight = PdsTokens(Color(0xFFF1F3F8), Color.White, Color(0xFFE8EBF2), Color(0xFF1F1E24),
    Color(0xFF696873), Color(0xFFDEE1E9), Color(0xFF3C59BE), Color(0xFF3C59BE), Color(0xFFBC3338), false)
val PdsDark = PdsTokens(Color(0xFF15151B), Color(0xFF24242E), Color(0xFF30303B), Color(0xFFF1F3F8),
    Color(0xFFA6A8B3), Color(0xFF383740), Color(0xFF3C59BE), Color(0xFF9DACE2), Color(0xFFDF898D), true)
val LocalPds = staticCompositionLocalOf { PdsLight }
// Host should pass OS/user motion preference. Default off until that policy is connected.
val LocalPdsMotion = staticCompositionLocalOf { false }
object PdsSpace { val xs=4.dp; val sm=8.dp; val md=12.dp; val lg=16.dp; val xl=24.dp; val target=48.dp }
@Composable
fun PdsTheme(dark: Boolean = isSystemInDarkTheme(), motionEnabled: Boolean = false, content: @Composable () -> Unit) {
    val t = if (dark) PdsDark else PdsLight
    val scheme = if (dark) darkColorScheme() else lightColorScheme()
    CompositionLocalProvider(LocalPds provides t, LocalPdsMotion provides motionEnabled) {
        MaterialTheme(colorScheme = scheme.copy(primary=t.action, onPrimary=Color.White,
            secondary=t.link, onSecondary=if (dark) PdsDark.background else Color.White,
            background=t.background, onBackground=t.text, surface=t.surface, onSurface=t.text,
            surfaceVariant=t.secondarySurface, onSurfaceVariant=t.muted, outline=t.line,
            primaryContainer=t.secondarySurface, onPrimaryContainer=t.link,
            error=t.culture, onError=if (dark) PdsDark.background else Color.White), content=content)
    }
}
