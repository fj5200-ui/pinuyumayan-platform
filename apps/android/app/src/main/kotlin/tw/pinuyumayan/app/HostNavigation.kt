package tw.pinuyumayan.app

import java.net.URI
import tw.pinuyumayan.search.SearchKind
import tw.pinuyumayan.search.SearchTarget

enum class HostRoute(val routeId: String, val label: String) {
    Search("app-search", "搜尋"), Dictionary("app-dictionary", "詞典"),
    Messages("app-messages", "訊息"), Settings("app-settings", "設定"),
    UnavailableLink("app-deep-link", "內容連結")
}

/** Saved navigation contains a route and optionally a public vocabulary hash, never identity. */
data class HostDestination(val route: HostRoute, val wordId: String? = null) {
    init { require(wordId == null || route == HostRoute.Dictionary && Regex("[a-f0-9]{64}").matches(wordId)) }
    fun savedValue(): String = route.routeId + (wordId?.let { ":$it" } ?: "")
    companion object {
        fun restore(value: String?): HostDestination {
            if (value == null || value.length > 100) return HostDestination(HostRoute.Search)
            val parts = value.split(':', limit = 2)
            val route = HostRoute.entries.singleOrNull { it.routeId == parts[0] } ?: return HostDestination(HostRoute.Search)
            return runCatching { HostDestination(route, parts.getOrNull(1)) }.getOrElse { HostDestination(HostRoute.Search) }
        }
    }
}

/** Fixed Beta origin. Incoming intents cannot switch environment or carry a session. */
object HostLinks {
    val webOrigin: URI = URI("https://beta.pinuyumayan.tw")
    val apiOrigin: URI = URI("https://beta-api.pinuyumayan.tw")
    private fun safeOrigin(uri: URI): Boolean =
        uri.scheme == "https" && uri.host == webOrigin.host && (uri.port == -1 || uri.port == 443) &&
            uri.rawUserInfo == null && uri.rawFragment == null &&
            uri.rawAuthority in setOf(webOrigin.host, webOrigin.host + ":443")

    fun incoming(raw: String?): HostDestination {
        val unavailable = HostDestination(HostRoute.UnavailableLink)
        if (raw == null || raw.length > 2048 || '\\' in raw) return unavailable
        val uri = runCatching { URI(raw) }.getOrNull() ?: return unavailable
        if (!safeOrigin(uri) || uri.rawQuery != null) return unavailable
        return when (uri.rawPath) {
            "/search" -> HostDestination(HostRoute.Search)
            "/messages" -> HostDestination(HostRoute.Messages)
            "/learn/dictionary" -> HostDestination(HostRoute.Dictionary)
            else -> {
                val id = Regex("/learn/dictionary/([a-f0-9]{64})").matchEntire(uri.rawPath.orEmpty())?.groupValues?.get(1)
                if (id == null) unavailable else HostDestination(HostRoute.Dictionary, id)
            }
        }
    }

    fun messageWeb(): URI = webOrigin.resolve("/messages")

    fun content(target: SearchTarget): URI = webOrigin.resolve(when (target.kind) {
        SearchKind.culture -> "/culture/article/" + target.routeKey
        SearchKind.places -> "/map/" + target.routeKey
        SearchKind.language -> "/learn/dictionary/" + target.routeKey
        SearchKind.events -> "/events/" + target.routeKey
        SearchKind.news -> "/news/" + target.routeKey
        SearchKind.knowledge -> "/support/help/" + target.routeKey
    })

    fun isSafeExternal(uri: URI): Boolean {
        if (!safeOrigin(uri) || uri.rawQuery != null) return false
        val path = uri.rawPath.orEmpty()
        return path == "/messages" ||
            Regex("/(?:culture/article|map|learn/dictionary)/[a-f0-9]{64}").matches(path) ||
            Regex("/(?:events|news|support/help)/[a-z0-9]+(?:-[a-z0-9]+)*").matches(path)
    }
}
