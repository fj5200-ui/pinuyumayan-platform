package tw.pinuyumayan.navigation

import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import java.net.URI

internal fun verifyPublicWebOrigin(origin: URI): URI {
    require(origin.scheme == "https" && origin.host == "beta.pinuyumayan.tw")
    require(origin.port == -1 || origin.port == 443)
    require(origin.rawUserInfo == null && origin.rawQuery == null && origin.rawFragment == null)
    require(origin.rawPath == "" || origin.rawPath == "/")
    return origin
}

internal fun Context.openPublicLinkShareChooser(link: URI, title: String): Boolean {
    val send = Intent(Intent.ACTION_SEND)
        .setType("text/plain")
        .putExtra(Intent.EXTRA_TEXT, link.toASCIIString())
    return try {
        startActivity(Intent.createChooser(send, title))
        true
    } catch (_: ActivityNotFoundException) {
        false
    } catch (_: SecurityException) {
        false
    }
}
