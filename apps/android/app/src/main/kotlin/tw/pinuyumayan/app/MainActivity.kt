package tw.pinuyumayan.app

import android.content.ActivityNotFoundException
import android.content.Intent
import android.os.Bundle
import android.os.Build
import android.view.WindowManager
import android.view.ViewTreeObserver
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.runtime.mutableStateOf
import androidx.core.view.WindowInsetsControllerCompat
import java.net.URI

class MainActivity : ComponentActivity() {
    private val destination = mutableStateOf(HostDestination(HostRoute.Search))
    private var backStack = HostBackStack()
    private var privacyEpoch = 0L
    private var pendingPublicFrame: Pair<ViewTreeObserver, Runnable>? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        if (Build.VERSION.SDK_INT >= 33) setRecentsScreenshotEnabled(false)
        backStack = restoreBackStack(savedInstanceState, intent)
        destination.value = backStack.current
        if (destination.value.route == HostRoute.Messages) setPrivateWindow(true)
        setContent {
            PlatformHost(
                graph = (application as PlatformApplication).graph,
                destination = destination.value,
                navigate = ::navigate,
                navigateBack = ::navigateBack,
                canGoBack = backStack.size > 1,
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

    /**
     * Restores the navigation back stack. Prefers the saved stack ("host-back-stack"); falls
     * back to the legacy single destination ("host-destination") for state saved by older
     * builds, seeding it behind Search so Back still returns to Search. A fresh deep link
     * is seeded the same way.
     */
    private fun restoreBackStack(savedInstanceState: Bundle?, intent: Intent): HostBackStack {
        savedInstanceState?.getString("host-back-stack")?.let { return HostBackStack.restore(it) }
        val legacy = savedInstanceState?.getString("host-destination")?.let { HostDestination.restore(it) }
        if (legacy != null) return seeded(legacy)
        if (intent.action == Intent.ACTION_VIEW) return seeded(HostLinks.incoming(intent.dataString))
        return HostBackStack()
    }

    private fun seeded(dest: HostDestination): HostBackStack {
        if (dest == HostDestination(HostRoute.Search)) return HostBackStack(dest)
        return HostBackStack().also {
            if (dest.route == HostRoute.Dictionary && dest.wordId != null) it.push(HostDestination(HostRoute.Dictionary))
            it.push(dest)
        }
    }

    private fun navigate(next: HostDestination) {
        // Protect before entering private content; clear only after the public composition commits.
        if (next.route == HostRoute.Messages) setPrivateWindow(true)
        backStack.push(next)
        destination.value = backStack.current
    }

    private fun navigateBack() {
        if (backStack.pop()) {
            if (backStack.current.route == HostRoute.Messages) setPrivateWindow(true)
            destination.value = backStack.current
        }
    }

    private fun cancelPublicFrame() {
        pendingPublicFrame?.let { (observer, callback) ->
            if (observer.isAlive) observer.unregisterFrameCommitCallback(callback)
        }
        pendingPublicFrame = null
    }

    private fun setPrivateWindow(secure: Boolean) {
        val epoch = ++privacyEpoch
        cancelPublicFrame()
        if (secure) {
            window.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
            return
        }
        if (window.attributes.flags and WindowManager.LayoutParams.FLAG_SECURE == 0) return
        val view = window.decorView
        val observer = view.viewTreeObserver
        // A committed composition is not yet a rendered public frame. Keep protection until
        // hardware rendering has submitted the replacement frame; otherwise retain protection.
        if (!view.isHardwareAccelerated || !observer.isAlive) return
        val callback = Runnable {
            view.post {
                if (!isDestroyed && !isFinishing && epoch == privacyEpoch &&
                    destination.value.route != HostRoute.Messages) {
                    pendingPublicFrame = null
                    window.clearFlags(WindowManager.LayoutParams.FLAG_SECURE)
                }
            }
        }
        pendingPublicFrame = observer to callback
        observer.registerFrameCommitCallback(callback)
        view.invalidate()
    }

    override fun onResume() {
        // Revalidate before resuming the view hierarchy; do not wait for the periodic timer.
        (application as PlatformApplication).graph.revalidateSession()
        super.onResume()
    }

    override fun onDestroy() {
        privacyEpoch++
        cancelPublicFrame()
        super.onDestroy()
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
        outState.putString("host-back-stack", backStack.savedValue())
        outState.putString("host-destination", destination.value.savedValue())
        super.onSaveInstanceState(outState)
    }
}
