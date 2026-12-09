package tw.pinuyumayan.app

import android.content.Context
import tw.pinuyumayan.language.*
import tw.pinuyumayan.search.*
import tw.pinuyumayan.communication.*

class PlatformGraph(
    val dictionary: PublicDictionaryClient,
    val search: PublicSearchClient,
    val communication: CommunicationApiClient,
    val sessions: NativeSessionProvider,
    val preferences: HostPreferences,
    val nowEpochSec: () -> Long = { System.currentTimeMillis() / 1000 },
) {
    fun revalidateSession(): NativeSession? {
        sessions.foreground()
        val observed = sessions.current.value ?: return null
        if (!observed.validAt(nowEpochSec())) {
            sessions.clear(observed)
            return null
        }
        return observed
    }
    companion object {
        fun production(context: Context) = PlatformGraph(
            PublicDictionaryClient(HttpsDictionaryTransport(HostLinks.apiOrigin)),
            PublicSearchClient(HttpsSearchTransport(HostLinks.apiOrigin)),
            CommunicationApiClient(HostLinks.apiOrigin.toString()),
            ManagedNativeSessions(NativeIdentityClient(), AndroidNativeSessionVault(context.applicationContext)),
            HostPreferences(context.applicationContext),
        )
    }
}
