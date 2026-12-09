package tw.pinuyumayan.communication

import android.content.Context
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import tw.pinuyumayan.network.PublicApiOrigins
import tw.pinuyumayan.sync.AndroidSyncJournalStore
import java.net.URI

object AndroidCommunicationOutbox {
    /** Supply the issuer and account ID from verified identity, never an unverified profile or bearer. */
    suspend fun open(context: Context, issuer: String, verifiedAccountId: String): CommunicationOutbox =
        withContext(Dispatchers.IO) {
            val origin=PublicApiOrigins.release(URI(issuer)).toString().trimEnd('/')
            require(CommunicationContract.isUuid(verifiedAccountId))
            CommunicationOutbox(AndroidSyncJournalStore.open(context,
                "communication-v1:"+origin+":"+verifiedAccountId.lowercase()))
        }
}
