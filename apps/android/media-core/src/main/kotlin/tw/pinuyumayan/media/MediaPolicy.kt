package tw.pinuyumayan.media

import java.net.URI
import java.util.Locale

enum class CacheMode { StreamOnly, CacheAuthorized, OfflineOnly }

data class MediaRequest(
    val mediaId: String,
    val uri: String,
    val revision: String? = null,
    val cacheMode: CacheMode = CacheMode.StreamOnly
)

/** Pure validation. Authorization and redirect enforcement belong to the host API/data-source adapter. */
class MediaPolicy(
    allowedHttpsHosts: Set<String>,
    private val allowedAssets: Set<String> = emptySet()
) {
    private val hosts = allowedHttpsHosts.map { it.lowercase(Locale.ROOT) }.toSet()
    fun validate(request: MediaRequest): URI {
        require(ID.matches(request.mediaId)) { "Invalid media identifier" }
        val uri = URI(request.uri)
        require(uri.rawFragment == null && uri.rawUserInfo == null) { "Fragments and user-info are forbidden" }
        when (uri.scheme?.lowercase(Locale.ROOT)) {
            "https" -> {
                require(uri.host?.lowercase(Locale.ROOT) in hosts) { "Host is not allowlisted" }
                require(uri.port == -1 || uri.port == 443) { "Non-standard HTTPS port" }
            }
            "asset" -> {
                require(uri.rawAuthority == null && uri.rawQuery == null && uri.path in allowedAssets) {
                    "Asset is not allowlisted"
                }
                require(request.cacheMode == CacheMode.StreamOnly) { "Packaged assets are already local" }
            }
            else -> error("Unsupported media URI scheme")
        }
        if (request.cacheMode != CacheMode.StreamOnly) cacheKey(request)
        return uri
    }

    companion object {
        private val ID = Regex("[A-Za-z0-9._-]{1,128}")
        val allowedSpeeds = setOf(0.75f, 1f, 1.25f, 1.5f, 2f)
        fun cacheKey(request: MediaRequest): String {
            val revision = request.revision
            require(ID.matches(request.mediaId) && revision != null && ID.matches(revision)) {
                "Cache requires a stable media identifier and content revision"
            }
            // Never put the signed URL or its query string in the cache index key.
            return "pds-v1:${request.mediaId}:${revision}"
        }
    }
}
