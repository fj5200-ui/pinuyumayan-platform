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
    companion object {
        fun production(context: Context) = PlatformGraph(
            PublicDictionaryClient(HttpsDictionaryTransport(HostLinks.apiOrigin)),
            PublicSearchClient(HttpsSearchTransport(HostLinks.apiOrigin)),
            CommunicationApiClient(HostLinks.apiOrigin.toString()),
            SignedOutNativeSessions(),
            HostPreferences(context.applicationContext),
        )
    }
}
