package tw.pinuyumayan.app

import java.net.URI
import tw.pinuyumayan.search.SearchKind
import tw.pinuyumayan.search.SearchTarget

/** Public content-key shapes for saved navigation args. Course keys are single public keys
 *  (same shape as Course/Lesson ids, max 64 chars); a lesson arg is "courseKey/lessonKey". */
private val HEX64 = Regex("[a-f0-9]{64}")
private val PUBLIC_KEY = Regex("[a-z0-9][a-z0-9-]{0,63}")
private val LESSON_ARG = Regex("[a-z0-9][a-z0-9-]{0,63}/[a-z0-9][a-z0-9-]{0,63}")

enum class HostRoute(val routeId: String, val label: String) {
    Search("app-search", "搜尋"), Dictionary("app-dictionary", "詞典"),
    Learn("app-learn", "族語學習"), Courses("app-courses", "課程清單"),
    Course("app-course", "課程詳細"), Lesson("app-lesson", "逐句課程"),
    Practice("app-practice", "自主練習"), Review("app-review", "學習複習"),
    Messages("app-messages", "訊息"), Settings("app-settings", "設定"),
    UnavailableLink("app-deep-link", "內容連結")
}

/**
 * Saved navigation contains a route and optionally a public vocabulary hash (Dictionary)
 * or a public content key (Course: one key; Lesson: "courseKey/lessonKey"), never identity.
 * The 200-char saved-value bound covers the longest legal lesson arg (11 + 64 + 1 + 64).
 */
data class HostDestination(val route: HostRoute, val wordId: String? = null, val detailId: String? = null) {
    init {
        require(wordId == null || route == HostRoute.Dictionary && HEX64.matches(wordId))
        require(detailId == null || route == HostRoute.Course && PUBLIC_KEY.matches(detailId) ||
            route == HostRoute.Lesson && LESSON_ARG.matches(detailId))
    }

    /** Course key for a Course destination, or the course part of a Lesson destination. */
    val courseId: String?
        get() = when (route) {
            HostRoute.Course -> detailId
            HostRoute.Lesson -> detailId?.substringBefore('/')
            else -> null
        }

    /** Lesson key for a Lesson destination, null otherwise. */
    val lessonId: String?
        get() = if (route == HostRoute.Lesson) detailId?.substringAfter('/') else null

    fun savedValue(): String = route.routeId + ((wordId ?: detailId)?.let { ":$it" } ?: "")

    companion object {
        fun restore(value: String?): HostDestination {
            if (value == null || value.length > 200) return HostDestination(HostRoute.Search)
            val parts = value.split(':', limit = 2)
            val route = HostRoute.entries.singleOrNull { it.routeId == parts[0] } ?: return HostDestination(HostRoute.Search)
            val arg = parts.getOrNull(1) ?: return HostDestination(route)
            return runCatching {
                when (route) {
                    HostRoute.Dictionary -> HostDestination(route, wordId = arg)
                    HostRoute.Course, HostRoute.Lesson -> HostDestination(route, detailId = arg)
                    else -> HostDestination(HostRoute.Search)
                }
            }.getOrElse { HostDestination(HostRoute.Search) }
        }
    }
}

/**
 * Ordered, restorable navigation back stack. Pure Kotlin with no Android dependency, so the
 * save/restore round-trip is covered by JVM unit tests. Saved form joins entries with '|';
 * entries are public route ids plus validated public keys only, never identity.
 * The transient UnavailableLink screen is never persisted in the stack.
 */
class HostBackStack private constructor(private val entries: ArrayDeque<HostDestination>) {
    constructor(initial: HostDestination = HostDestination(HostRoute.Search)) :
        this(ArrayDeque<HostDestination>().also { it.addLast(initial) })

    val current: HostDestination get() = entries.last()
    val size: Int get() = entries.size
    fun toList(): List<HostDestination> = entries.toList()

    /** Pushes unless it duplicates the current top; drops the oldest entry past the cap. */
    fun push(destination: HostDestination): Boolean {
        if (destination == current) return false
        entries.addLast(destination)
        while (entries.size > MAX_ENTRIES) entries.removeFirst()
        return true
    }

    /** Pops the top entry; false at the root, which is always kept. */
    fun pop(): Boolean {
        if (entries.size <= 1) return false
        entries.removeLast()
        return true
    }

    fun savedValue(): String = entries.filter { it.route != HostRoute.UnavailableLink }.joinToString("|") { it.savedValue() }

    companion object {
        const val MAX_ENTRIES = 32

        fun restore(value: String?): HostBackStack {
            if (value.isNullOrBlank() || value.length > MAX_ENTRIES * 201) return HostBackStack()
            val restored = value.split('|').take(MAX_ENTRIES).mapNotNull { tryRestoreStrict(it) }
                .filter { it.route != HostRoute.UnavailableLink }
            val deduped = restored.fold(mutableListOf<HostDestination>()) { acc, dest ->
                if (acc.lastOrNull() != dest) acc.add(dest)
                acc
            }
            if (deduped.isEmpty()) return HostBackStack()
            return HostBackStack(ArrayDeque(deduped))
        }

        /** Strict parse: unknown routes and args that are illegal for their route are dropped
         *  instead of degrading to Search mid-stack. */
        private fun tryRestoreStrict(part: String): HostDestination? {
            if (part.isEmpty() || part.length > 200) return null
            val segments = part.split(':', limit = 2)
            val route = HostRoute.entries.singleOrNull { it.routeId == segments[0] } ?: return null
            val arg = segments.getOrNull(1) ?: return HostDestination(route)
            return when (route) {
                HostRoute.Dictionary -> if (HEX64.matches(arg)) HostDestination(route, wordId = arg) else null
                HostRoute.Course -> if (PUBLIC_KEY.matches(arg)) HostDestination(route, detailId = arg) else null
                HostRoute.Lesson -> if (LESSON_ARG.matches(arg)) HostDestination(route, detailId = arg) else null
                else -> null
            }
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

    /**
     * Deep links stay limited to the previously verified paths. The new Learn/Courses/Course/
     * Lesson/Practice/Review routes are in-app only for now: no matching web URL path has been
     * verified for them, so no new incoming mapping is added here.
     */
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
