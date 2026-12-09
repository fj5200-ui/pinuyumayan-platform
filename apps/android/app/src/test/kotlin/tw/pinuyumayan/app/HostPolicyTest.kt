package tw.pinuyumayan.app

import org.junit.Test
import org.junit.Assert.*
import java.net.URI
import tw.pinuyumayan.search.SearchKind
import tw.pinuyumayan.search.SearchTarget

class HostPolicyTest {
    private val hash = "a".repeat(64)
    private val uuid = "123e4567-e89b-42d3-a456-426614174000"

    @Test fun acceptedLinksKeepExactHostAndPublicVocabulary() {
        assertEquals(HostRoute.Search, HostLinks.incoming("https://beta.pinuyumayan.tw/search").route)
        assertEquals(HostRoute.Messages, HostLinks.incoming("https://beta.pinuyumayan.tw/messages").route)
        assertEquals(hash, HostLinks.incoming("https://beta.pinuyumayan.tw/learn/dictionary/$hash").wordId)
    }
    @Test fun hostileIntentsCannotAdoptSessionOrRedirectOrigins() {
        listOf("http://beta.pinuyumayan.tw/messages", "https://beta.pinuyumayan.tw.evil/messages",
            "https://evil@beta.pinuyumayan.tw/messages", "https://beta.pinuyumayan.tw:444/messages",
            "https://beta.pinuyumayan.tw/messages?token=" + "a".repeat(43),
            "https://beta.pinuyumayan.tw/messages#token", "intent://messages",
            "https://beta.pinuyumayan.tw/learn/dictionary/%2e%2e", "https://beta.pinuyumayan.tw//messages",
            "https://beta.pinuyumayan.tw/learn/dictionary/" + hash.uppercase(),
            "https://beta.pinuyumayan.tw/learn/dictionary/$hash/").forEach {
            assertEquals(it, HostRoute.UnavailableLink, HostLinks.incoming(it).route)
        }
    }
    @Test fun externalNavigationIsLimitedToValidatedPublicTargets() {
        val culture = HostLinks.content(SearchTarget(SearchKind.culture, hash, hash))
        assertEquals("https://beta.pinuyumayan.tw/culture/article/$hash", culture.toString())
        assertTrue(HostLinks.isSafeExternal(culture))
        assertTrue(HostLinks.isSafeExternal(HostLinks.messageWeb()))
        assertFalse(HostLinks.isSafeExternal(URI("https://beta.pinuyumayan.tw/login?next=https://evil")))
        assertFalse(HostLinks.isSafeExternal(URI("https://evil/news/a")))
        assertFalse(HostLinks.isSafeExternal(URI("file:///etc/passwd")))
    }
    @Test fun publicSavedNavigationRoundTripsWithoutIdentity() {
        val dest = HostDestination(HostRoute.Dictionary, hash)
        assertEquals(dest, HostDestination.restore(dest.savedValue()))
        assertEquals(HostRoute.Search, HostDestination.restore("app-messages:secret").route)
        assertEquals(HostRoute.Search, HostDestination.restore("app-search:extra").route)
        assertEquals(HostRoute.Search, HostDestination.restore("unknown").route)
    }
    @Test fun sessionExpiresAndClockRollbackInvalidatesIt() {
        val session = NativeSession(uuid, uuid, "a".repeat(43), 200, 100)
        assertTrue(session.validAt(100)); assertTrue(session.validAt(199))
        assertFalse(session.validAt(200)); assertFalse(session.validAt(99))
        assertFalse(session.toString().contains("a".repeat(43)))
    }
    @Test fun sessionRejectsArbitraryIssuerAndUnverifiedShapes() {
        for (attempt in listOf<() -> Unit>(
            { NativeSession(uuid, uuid, "a".repeat(43), 200, 100, "https://evil"); Unit },
            { NativeSession(uuid, uuid, "broken", 200, 100); Unit },
            { NativeSession(uuid, uuid, "a".repeat(43), 100, 100); Unit },
            { NativeSession(uuid, uuid, "a".repeat(43), 29_000, 100); Unit }
        )) assertTrue(runCatching { attempt() }.isFailure)
    }
    @Test fun releaseSessionProviderStartsAndRemainsSignedOut() {
        val sessions = SignedOutNativeSessions()
        assertNull(sessions.current.value); sessions.clear(); assertNull(sessions.current.value)
    }
}
