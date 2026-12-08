package tw.pinuyumayan.media

/** eng-29-04 離線播放權限：僅公開且明示可離線之內容可下載；撤權時同步刪除離線副本。 */
object OfflinePlaybackPermission {
    enum class Visibility { Public, Private, Restricted }
    enum class OfflineFlag { Allowed, Denied }
    enum class StoreDecision { Accept, RejectNotPublic, RejectFlagDenied, RejectQuota, RejectExpired }

    data class License(
        val mediaId: String,
        val visibility: Visibility,
        val offlineFlag: OfflineFlag,
        val expiresAtMs: Long
    )

    data class StoredCopy(val mediaId: String, val bytes: Long, val downloadedAtMs: Long, val expiresAtMs: Long)

    fun decide(license: License, nowMs: Long, currentUsageBytes: Long, quotaBytes: Long, neededBytes: Long): StoreDecision {
        require(neededBytes >= 0 && quotaBytes > 0) { "size and quota must be positive" }
        if (license.visibility != Visibility.Public) return StoreDecision.RejectNotPublic
        if (license.offlineFlag != OfflineFlag.Allowed) return StoreDecision.RejectFlagDenied
        if (license.expiresAtMs <= nowMs) return StoreDecision.RejectExpired
        if (currentUsageBytes < 0 || currentUsageBytes > quotaBytes || neededBytes > quotaBytes - currentUsageBytes) return StoreDecision.RejectQuota
        return StoreDecision.Accept
    }

    /**
     * 撤權檢查：回傳必須刪除的離線副本 mediaId 清單。
     * 條件：內容可見性不再是 Public、離線旗標被收回、授權已過期，或副本本身逾下載保留期限。
     */
    fun revokedCopies(copies: List<StoredCopy>, licenses: Map<String, License>, nowMs: Long): List<String> =
        copies.filter { copy ->
            val license = licenses[copy.mediaId]
            license == null ||
                license.visibility != Visibility.Public ||
                license.offlineFlag != OfflineFlag.Allowed ||
                license.expiresAtMs <= nowMs ||
                copy.expiresAtMs <= nowMs
        }.map { it.mediaId }

    /** 離線播放判定：副本存在、副本未逾保留期限、且授權為公開＋可離線＋未過期。 */
    fun mayPlayOffline(copy: StoredCopy?, licenses: Map<String, License>, nowMs: Long): Boolean {
        if (copy == null) return false
        if (copy.expiresAtMs <= nowMs) return false
        val license = licenses[copy.mediaId] ?: return false
        if (license.visibility != Visibility.Public) return false
        if (license.offlineFlag != OfflineFlag.Allowed) return false
        return license.expiresAtMs > nowMs
    }
}
