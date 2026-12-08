package tw.pinuyumayan.media

import org.junit.Assert.*
import org.junit.Test

class PlaybackEngineTest {
    private fun item(id: String, dur: Long? = null, offline: Boolean = false) =
        QueueItem(id, "https://media.example.invalid/$id", dur, offline)
    private val a = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
    private val b = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"
    private val c = "cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc"

    // ---- PlaybackQueue ----
    @Test fun queueNavigatesForwardAndBackward() {
        val q = PlaybackQueue.create(listOf(item(a), item(b), item(c)))
        assertEquals(a, q.current!!.mediaId)
        assertEquals(b, q.next()!!.mediaId)
        assertEquals(c, q.next()!!.mediaId)
        assertNull(q.next())
        assertEquals(b, q.previous()!!.mediaId)
        assertEquals(a, q.previous()!!.mediaId)
        assertNull(q.previous())
    }

    @Test fun queueRepeatAllWraps() {
        val q = PlaybackQueue.create(listOf(item(a), item(b)), 1, RepeatMode.All)
        assertEquals(a, q.next()!!.mediaId)
        assertEquals(b, q.previous()!!.mediaId)
    }

    @Test fun queueRepeatOneStays() {
        val q = PlaybackQueue.create(listOf(item(a), item(b)), 0, RepeatMode.One)
        assertEquals(a, q.next()!!.mediaId)
        assertEquals(a, q.previous()!!.mediaId)
    }

    @Test fun queueRejectsBadItems() {
        try { PlaybackQueue.create(listOf(item("short"))); fail("bad id accepted") } catch (e: IllegalArgumentException) {}
        try { PlaybackQueue.create(listOf(QueueItem(a, "http://insecure/x"))); fail("http accepted") } catch (e: IllegalArgumentException) {}
        try { PlaybackQueue.create(emptyList()); fail("empty accepted") } catch (e: IllegalArgumentException) {}
        try { PlaybackQueue.create(listOf(item(a, 0L))); fail("zero duration accepted") } catch (e: IllegalArgumentException) {}
    }

    @Test fun purgeRemovesRevokedMediaAndKeepsCursorValid() {
        val q = PlaybackQueue.create(listOf(item(a), item(b), item(c)), 1)
        val purged = q.purge(a)!!
        assertEquals(2, purged.size)
        assertEquals(b, purged.current!!.mediaId)
        val last = PlaybackQueue.create(listOf(item(a), item(b), item(c)), 2).purge(c)!!
        assertEquals(b, last.current!!.mediaId)
        assertNull(PlaybackQueue.create(listOf(item(a))).purge(a))
        assertEquals(3, q.purge("dddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddd")!!.size)
    }

    // ---- PlaybackResume ----
    @Test fun resumePersistenceBoundary() {
        assertTrue(PlaybackResume.shouldPersist(a, 5_000, 100_000))
        assertFalse(PlaybackResume.shouldPersist(a, 4_999, 100_000))
        assertFalse(PlaybackResume.shouldPersist(a, 95_000, 100_000))
        assertFalse(PlaybackResume.shouldPersist(a, 100_001, 100_000))
        try { PlaybackResume.shouldPersist(a, -1, 100_000); fail("negative position accepted") } catch (e: IllegalArgumentException) {}
        try { PlaybackResume.shouldPersist(a, 1_000, 0); fail("zero duration accepted") } catch (e: IllegalArgumentException) {}
    }

    @Test fun resumeRecoveryAndStaleness() {
        val p = PlaybackResume.Progress(a, 42_000, 100_000, 1_000)
        assertEquals(42_000L, PlaybackResume.resumePosition(p, 1_000 + 29L * 24 * 60 * 60 * 1000))
        assertNull(PlaybackResume.resumePosition(p, 1_000 + 31L * 24 * 60 * 60 * 1000))
        assertNull(PlaybackResume.resumePosition(PlaybackResume.Progress(a, 98_000, 100_000, 1_000), 2_000))
        assertNull(PlaybackResume.resumePosition(null, 2_000))
        assertNull(PlaybackResume.resumePosition(PlaybackResume.Progress(a, 42_000, 100_000, 0), Long.MAX_VALUE / 2))
    }

    // ---- RangeRequest ----
    @Test fun rangeHeaders() {
        assertEquals("bytes=0-", RangeRequest.header(0, null))
        assertEquals("bytes=1024-2047", RangeRequest.header(1024, 2047))
        assertEquals("bytes=-512", RangeRequest.suffixHeader(512))
        try { RangeRequest.header(5, 4); fail("inverted range accepted") } catch (e: IllegalArgumentException) {}
        try { RangeRequest.suffixHeader(0); fail("zero suffix accepted") } catch (e: IllegalArgumentException) {}
    }

    @Test fun rangeAckParses206() {
        val ack = RangeRequest.ack(206, "bytes 1024-2047/8192", 1024)!!
        assertEquals(1024L, ack.contentStart); assertEquals(2047L, ack.contentEnd); assertEquals(8192L, ack.total)
        assertNull(RangeRequest.ack(206, "bytes 2048-4095/8192", 1024))
        assertNull(RangeRequest.ack(206, "bytes 1024-2047/*", 1024))
        assertNull(RangeRequest.ack(206, null, 1024))
        assertNull(RangeRequest.ack(200, null, 1024))
        assertNotNull(RangeRequest.ack(200, null, 0))
        assertNull(RangeRequest.ack(416, null, 0))
    }

    // ---- BackgroundPlaybackPolicy ----
    @Test fun backgroundPolicyAudioVideoAndPip() {
        assertTrue(BackgroundPlaybackPolicy.continuePlayback(BackgroundPlaybackPolicy.AppPhase.Background, BackgroundPlaybackPolicy.ContentKind.Audio).allowed)
        assertFalse(BackgroundPlaybackPolicy.continuePlayback(BackgroundPlaybackPolicy.AppPhase.Background, BackgroundPlaybackPolicy.ContentKind.Video).allowed)
        assertTrue(BackgroundPlaybackPolicy.continuePlayback(BackgroundPlaybackPolicy.AppPhase.PictureInPicture, BackgroundPlaybackPolicy.ContentKind.Video).allowed)
        assertTrue(BackgroundPlaybackPolicy.continuePlayback(BackgroundPlaybackPolicy.AppPhase.Foreground, BackgroundPlaybackPolicy.ContentKind.Video).allowed)
    }

    @Test fun sessionActionsWhitelist() {
        val fg = BackgroundPlaybackPolicy.allowedActions(BackgroundPlaybackPolicy.AppPhase.Foreground, true)
        assertTrue(fg.contains(BackgroundPlaybackPolicy.PlayerAction.Seek))
        val bg = BackgroundPlaybackPolicy.allowedActions(BackgroundPlaybackPolicy.AppPhase.Background, true)
        assertFalse(bg.contains(BackgroundPlaybackPolicy.PlayerAction.Seek))
        assertTrue(bg.contains(BackgroundPlaybackPolicy.PlayerAction.Next))
        assertTrue(BackgroundPlaybackPolicy.keepForegroundService(true, 0))
        assertTrue(BackgroundPlaybackPolicy.keepForegroundService(false, 3))
        assertFalse(BackgroundPlaybackPolicy.keepForegroundService(false, 0))
    }

    // ---- OfflinePlaybackPermission ----
    @Test fun offlineStoreDecisions() {
        val now = 1_000_000_000L
        val pub = OfflinePlaybackPermission.License(a, OfflinePlaybackPermission.Visibility.Public, OfflinePlaybackPermission.OfflineFlag.Allowed, now + 86_400_000)
        assertEquals(OfflinePlaybackPermission.StoreDecision.Accept, OfflinePlaybackPermission.decide(pub, now, 0, 1_000_000, 500_000))
        assertEquals(OfflinePlaybackPermission.StoreDecision.RejectQuota, OfflinePlaybackPermission.decide(pub, now, 600_000, 1_000_000, 500_000))
        assertEquals(OfflinePlaybackPermission.StoreDecision.RejectNotPublic, OfflinePlaybackPermission.decide(pub.copy(visibility = OfflinePlaybackPermission.Visibility.Private), now, 0, 1_000_000, 500_000))
        assertEquals(OfflinePlaybackPermission.StoreDecision.RejectFlagDenied, OfflinePlaybackPermission.decide(pub.copy(offlineFlag = OfflinePlaybackPermission.OfflineFlag.Denied), now, 0, 1_000_000, 500_000))
        assertEquals(OfflinePlaybackPermission.StoreDecision.RejectExpired, OfflinePlaybackPermission.decide(pub.copy(expiresAtMs = now - 1), now, 0, 1_000_000, 500_000))
    }

    @Test fun offlineRevocationSweep() {
        val now = 2_000_000_000L
        val ok = OfflinePlaybackPermission.StoredCopy(a, 100, now - 1_000, now + 10_000)
        val expired = OfflinePlaybackPermission.StoredCopy(b, 100, now - 1_000, now - 1)
        val flagLost = OfflinePlaybackPermission.StoredCopy(c, 100, now - 1_000, now + 10_000)
        val licenses = mapOf(
            a to OfflinePlaybackPermission.License(a, OfflinePlaybackPermission.Visibility.Public, OfflinePlaybackPermission.OfflineFlag.Allowed, now + 10_000),
            b to OfflinePlaybackPermission.License(b, OfflinePlaybackPermission.Visibility.Public, OfflinePlaybackPermission.OfflineFlag.Allowed, now + 10_000),
            c to OfflinePlaybackPermission.License(c, OfflinePlaybackPermission.Visibility.Public, OfflinePlaybackPermission.OfflineFlag.Denied, now + 10_000))
        assertEquals(listOf(b, c), OfflinePlaybackPermission.revokedCopies(listOf(ok, expired, flagLost), licenses, now))
        assertTrue(OfflinePlaybackPermission.mayPlayOffline(ok, licenses, now))
        assertFalse(OfflinePlaybackPermission.mayPlayOffline(expired, licenses, now))
        assertFalse(OfflinePlaybackPermission.mayPlayOffline(null, licenses, now))
        assertFalse(OfflinePlaybackPermission.mayPlayOffline(ok, emptyMap(), now))
    }
    @Test fun offlineQuotaNeverOverflowsOrAcceptsNegativeUsage() {
        val pub = OfflinePlaybackPermission.License(a, OfflinePlaybackPermission.Visibility.Public, OfflinePlaybackPermission.OfflineFlag.Allowed, 2_000L)
        val reject = OfflinePlaybackPermission.StoreDecision.RejectQuota
        assertEquals(reject, OfflinePlaybackPermission.decide(pub, 1_000, Long.MAX_VALUE, Long.MAX_VALUE, 1))
        assertEquals(reject, OfflinePlaybackPermission.decide(pub, 1_000, -1, 10, 11))
        assertEquals(reject, OfflinePlaybackPermission.decide(pub, 1_000, 11, 10, 0))
        assertEquals(OfflinePlaybackPermission.StoreDecision.Accept, OfflinePlaybackPermission.decide(pub, 1_000, Long.MAX_VALUE - 1, Long.MAX_VALUE, 1))
    }

    @Test fun resumeRejectsFutureNegativeAndUnpersistableProgress() {
        assertNull(PlaybackResume.resumePosition(PlaybackResume.Progress(a, 6_000, 100_000, 2_001), 2_000))
        assertNull(PlaybackResume.resumePosition(PlaybackResume.Progress(a, 6_000, 100_000, Long.MIN_VALUE), Long.MAX_VALUE))
        assertNull(PlaybackResume.resumePosition(PlaybackResume.Progress(a, 4_999, 100_000, 1_000), 2_000))
        assertEquals(6_000L, PlaybackResume.resumePosition(PlaybackResume.Progress(a, 6_000, 100_000, 2_000), 2_000))
    }

}
