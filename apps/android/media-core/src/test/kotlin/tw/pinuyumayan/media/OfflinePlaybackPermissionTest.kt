package tw.pinuyumayan.media

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** eng-29-04 離線播放權限邊界：公開＋旗標＋期限＋配額（含溢位防護）與撤權清理。 */
class OfflinePlaybackPermissionTest {
    private val now = 1_000_000L
    private fun license(
        visibility: OfflinePlaybackPermission.Visibility = OfflinePlaybackPermission.Visibility.Public,
        flag: OfflinePlaybackPermission.OfflineFlag = OfflinePlaybackPermission.OfflineFlag.Allowed,
        expiresAtMs: Long = now + 10_000
    ) = OfflinePlaybackPermission.License("a".repeat(64), visibility, flag, expiresAtMs)

    private fun copy(
        expiresAtMs: Long = now + 20_000,
        bytes: Long = 1_000
    ) = OfflinePlaybackPermission.StoredCopy("a".repeat(64), bytes, now - 5_000, expiresAtMs)

    @Test
    fun acceptPublicAllowedUnexpiredWithinQuota() {
        assertEquals(
            OfflinePlaybackPermission.StoreDecision.Accept,
            OfflinePlaybackPermission.decide(license(), now, 500, 10_000, 2_000)
        )
    }

    @Test
    fun rejectNonPublic() {
        assertEquals(
            OfflinePlaybackPermission.StoreDecision.RejectNotPublic,
            OfflinePlaybackPermission.decide(license(visibility = OfflinePlaybackPermission.Visibility.Private), now, 0, 10_000, 1)
        )
        assertEquals(
            OfflinePlaybackPermission.StoreDecision.RejectNotPublic,
            OfflinePlaybackPermission.decide(license(visibility = OfflinePlaybackPermission.Visibility.Restricted), now, 0, 10_000, 1)
        )
    }

    @Test
    fun rejectFlagDenied() {
        assertEquals(
            OfflinePlaybackPermission.StoreDecision.RejectFlagDenied,
            OfflinePlaybackPermission.decide(license(flag = OfflinePlaybackPermission.OfflineFlag.Denied), now, 0, 10_000, 1)
        )
    }

    @Test
    fun rejectExpiredLicense() {
        assertEquals(
            OfflinePlaybackPermission.StoreDecision.RejectExpired,
            OfflinePlaybackPermission.decide(license(expiresAtMs = now), now, 0, 10_000, 1)
        )
    }

    @Test
    fun rejectQuotaExceeded() {
        assertEquals(
            OfflinePlaybackPermission.StoreDecision.RejectQuota,
            OfflinePlaybackPermission.decide(license(), now, 9_000, 10_000, 1_001)
        )
    }

    @Test
    fun rejectNegativeUsageAndOverfullUsage() {
        assertEquals(
            OfflinePlaybackPermission.StoreDecision.RejectQuota,
            OfflinePlaybackPermission.decide(license(), now, -1, 10_000, 1)
        )
        assertEquals(
            OfflinePlaybackPermission.StoreDecision.RejectQuota,
            OfflinePlaybackPermission.decide(license(), now, 10_001, 10_000, 0)
        )
    }

    @Test
    fun overflowUsageStillRejectedWithoutWrapping() {
        // currentUsage 接近 Long.MAX_VALUE：比較不得回繞成可用。
        val huge = Long.MAX_VALUE - 1
        assertEquals(
            OfflinePlaybackPermission.StoreDecision.RejectQuota,
            OfflinePlaybackPermission.decide(license(), now, huge, 10_000, 1)
        )
    }

    @Test(expected = IllegalArgumentException::class)
    fun rejectNegativeNeeded() {
        OfflinePlaybackPermission.decide(license(), now, 0, 10_000, -1)
    }

    @Test(expected = IllegalArgumentException::class)
    fun rejectNonPositiveQuota() {
        OfflinePlaybackPermission.decide(license(), now, 0, 0, 1)
    }

    @Test
    fun revokedCopiesRemovesAllInvalidReasons() {
        val licenses = mapOf(
            "a".repeat(64) to license(),
            "b".repeat(64) to license(visibility = OfflinePlaybackPermission.Visibility.Private),
            "c".repeat(64) to license(flag = OfflinePlaybackPermission.OfflineFlag.Denied),
            "d".repeat(64) to license(expiresAtMs = now - 1),
            "e".repeat(64) to license(expiresAtMs = now + 60_000)
        )
        val copies = listOf(
            copy(),                                  // a: 有效保留
            OfflinePlaybackPermission.StoredCopy("b".repeat(64), 1, now, now + 60_000),
            OfflinePlaybackPermission.StoredCopy("c".repeat(64), 1, now, now + 60_000),
            OfflinePlaybackPermission.StoredCopy("d".repeat(64), 1, now, now + 60_000),
            OfflinePlaybackPermission.StoredCopy("e".repeat(64), 1, now, now - 1),  // 副本逾保留期
            OfflinePlaybackPermission.StoredCopy("f".repeat(64), 1, now, now + 60_000) // 無授權
        )
        val revoked = OfflinePlaybackPermission.revokedCopies(copies, licenses, now)
        assertEquals(listOf("b".repeat(64), "c".repeat(64), "d".repeat(64), "e".repeat(64), "f".repeat(64)), revoked)
    }

    @Test
    fun mayPlayOfflineBoundaries() {
        val good = mapOf("a".repeat(64) to license())
        assertTrue(OfflinePlaybackPermission.mayPlayOffline(copy(), good, now))
        assertFalse(OfflinePlaybackPermission.mayPlayOffline(null, good, now))
        assertFalse(OfflinePlaybackPermission.mayPlayOffline(copy(expiresAtMs = now), good, now))
        assertFalse(OfflinePlaybackPermission.mayPlayOffline(copy(), emptyMap(), now))
        assertFalse(
            OfflinePlaybackPermission.mayPlayOffline(
                copy(),
                mapOf("a".repeat(64) to license(expiresAtMs = now)),
                now
            )
        )
    }
}
