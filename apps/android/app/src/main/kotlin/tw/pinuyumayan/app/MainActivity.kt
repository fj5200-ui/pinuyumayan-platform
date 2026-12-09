package tw.pinuyumayan.app

import android.content.ActivityNotFoundException
import android.content.Intent
import android.os.Bundle
import android.os.Build
import android.view.WindowManager
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.runtime.mutableStateOf
import androidx.core.view.WindowInsetsControllerCompat
import java.net.URI

class MainActivity : ComponentActivity() {
    private val destination = mutableStateOf(HostDestination(HostRoute.Search))

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        if (Build.VERSION.SDK_INT >= 33) setRecentsScreenshotEnabled(false)
        destination.value = if (savedInstanceState != null)
            HostDestination.restore(savedInstanceState.getString("host-destination"))
        else if (intent.action == Intent.ACTION_VIEW) HostLinks.incoming(intent.dataString)
        else HostDestination(HostRoute.Search)
        if (destination.value.route == HostRoute.Messages) setPrivateWindow(true)
        setContent {
            PlatformHost(
                graph = (application as PlatformApplication).graph,
                destination = destination.value,
                navigate = ::navigate,
                openExternal = ::openExternal,
                onWindowAppearance = { dark ->
                    WindowInsetsControllerCompat(window, window.decorView).apply {
                        isAppearanceLightStatusBars = !dark
                        isAppearanceLightNavigationBars = !dark
                    }
                },
                onPrivateCommitted = ::setPrivateWindow,
            )
        }
    }

    private fun navigate(next: HostDestination) {
        // Protect before entering private content; clear only after the public composition commits.
        if (next.route == HostRoute.Messages) setPrivateWindow(true)
        destination.value = next
    }

    private fun setPrivateWindow(secure: Boolean) {
        if (secure) window.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
        else window.clearFlags(WindowManager.LayoutParams.FLAG_SECURE)
    }

    private fun openExternal(uri: URI): Boolean {
        if (!HostLinks.isSafeExternal(uri)) return false
        return try {
            val browser = Intent(Intent.ACTION_VIEW, android.net.Uri.parse(uri.toASCIIString()))
                .addCategory(Intent.CATEGORY_BROWSABLE)
            // Prevent our own deep-link handler from recursively resolving the website.
            val handlers = packageManager.queryIntentActivities(browser, 0)
                .filter { it.activityInfo.packageName != packageName }
            if (handlers.isEmpty()) false
            else {
                browser.setPackage(handlers.first().activityInfo.packageName)
                startActivity(browser)
                true
            }
        } catch (_: ActivityNotFoundException) { false }
        catch (_: SecurityException) { false }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        // Extras, clip data, token parameters and unknown schemes are never trusted.
        if (intent.action == Intent.ACTION_VIEW) navigate(HostLinks.incoming(intent.dataString))
    }

    override fun onSaveInstanceState(outState: Bundle) {
        outState.putString("host-destination", destination.value.savedValue())
        super.onSaveInstanceState(outState)
    }
}
