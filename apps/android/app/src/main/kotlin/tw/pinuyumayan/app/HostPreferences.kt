package tw.pinuyumayan.app

import android.content.Context
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow

enum class HostTheme(val label: String) { System("跟隨系統"), Light("淺色"), Dark("深色") }
data class HostAppearance(val theme: HostTheme = HostTheme.System, val reduceMotion: Boolean = false)

class HostPreferences(context: Context) {
    private val preferences = context.getSharedPreferences("appearance-v1", Context.MODE_PRIVATE)
    private val mutable = MutableStateFlow(HostAppearance(
        HostTheme.entries.firstOrNull { it.name == preferences.getString("theme", null) } ?: HostTheme.System,
        preferences.getBoolean("reduce-motion", false)
    ))
    val current: StateFlow<HostAppearance> = mutable
    fun setTheme(theme: HostTheme) = update(mutable.value.copy(theme = theme))
    fun setReducedMotion(reduce: Boolean) = update(mutable.value.copy(reduceMotion = reduce))
    private fun update(next: HostAppearance) {
        preferences.edit().putString("theme", next.theme.name).putBoolean("reduce-motion", next.reduceMotion).apply()
        mutable.value = next
    }
}
