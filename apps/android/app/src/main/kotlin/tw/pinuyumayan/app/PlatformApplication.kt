package tw.pinuyumayan.app

import android.app.Application

open class PlatformApplication : Application() {
    val graph: PlatformGraph by lazy { createGraph() }
    protected open fun createGraph(): PlatformGraph = PlatformGraph.production(this)
}
