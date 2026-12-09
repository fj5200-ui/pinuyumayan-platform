package tw.pinuyumayan.app

import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.MutableStateFlow
import tw.pinuyumayan.identity.IdentityContract
import tw.pinuyumayan.communication.CommunicationContract

/**
 * Only a trusted in-process identity provider may supply this value after server verification.
 * No Intent, deep-link, Cookie string or saved-state adoption is provided by the host.
 * Release sessions are adopted only by ManagedNativeSessions after server revalidation.
 */
class NativeSession internal constructor(
    val accountId: String,
    val sessionKey: String,
    internal val bearer: String,
    val expiresAtEpochSec: Long,
    val verifiedAtEpochSec: Long,
    val issuer: String = HostLinks.apiOrigin.toString(),
    val displayName: String = "會員",
    val level: String = "password",
    val validationOnly: Boolean = true,
) {
    init {
        require(issuer == HostLinks.apiOrigin.toString())
        require(displayName.length in 1..80 && level in setOf("password", "totp", "passkey") && validationOnly)
        require(CommunicationContract.isUuid(accountId) && CommunicationContract.isUuid(sessionKey))
        require(IdentityContract.isToken(bearer))
        require(verifiedAtEpochSec >= 0 && expiresAtEpochSec > verifiedAtEpochSec &&
            expiresAtEpochSec - verifiedAtEpochSec <= 28_800)
    }
    fun validAt(nowEpochSec: Long) = nowEpochSec >= verifiedAtEpochSec && nowEpochSec < expiresAtEpochSec
    override fun toString() = "NativeSession(redacted)"
}

interface NativeSessionProvider {
    val current: StateFlow<NativeSession?>
    fun foreground() = Unit
    /** Compare-and-clear when expected is supplied; never invalidate a newly replaced account/session.
     * Local invalidation only; a future issuer must separately revoke its server-side session. */
    fun clear(expected: NativeSession? = null)
}

class SignedOutNativeSessions : NativeSessionProvider {
    override val current: StateFlow<NativeSession?> = MutableStateFlow(null)
    override fun clear(expected: NativeSession?) = Unit
}
