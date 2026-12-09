package tw.pinuyumayan.app

import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow

enum class NativeAuthPhase { SignedOut, Checking, SignedIn, Offline, Failed }
data class NativeAuthStatus(val phase: NativeAuthPhase, val code: String? = null, val pendingRevocation: Boolean = false)

/** App-owned identity state. Disk, intents, cookies and stale async replies never authenticate by themselves. */
class ManagedNativeSessions(
    private val api: NativeIdentityService,
    private val vault: NativeSessionVault,
    private val scope: CoroutineScope = CoroutineScope(SupervisorJob() + Dispatchers.IO),
    private val now: () -> Long = { System.currentTimeMillis() / 1000 },
) : NativeSessionProvider {
    private val lock = Any()
    private val mutableCurrent = MutableStateFlow<NativeSession?>(null)
    override val current: StateFlow<NativeSession?> = mutableCurrent
    private val mutableStatus = MutableStateFlow(NativeAuthStatus(NativeAuthPhase.SignedOut))
    val status: StateFlow<NativeAuthStatus> = mutableStatus
    private var retained: NativeSession? = null
    private var pending = emptyList<NativeSession>()
    private var epoch = 0L
    private var verifying = false
    private var flushing = false
    private var revocationSaveFailed = false

    init {
        synchronized(lock) {
            try {
                pending = vault.readRevocations().filter { it.validAt(now()) }
                retained = vault.readActive()?.takeIf { it.validAt(now()) && pending.none { queued -> queued.sessionKey == it.sessionKey } }
                if (retained == null) vault.clearActive()
                mutableStatus.value = NativeAuthStatus(
                    if (retained == null) NativeAuthPhase.SignedOut else NativeAuthPhase.Checking,
                    pendingRevocation = pending.isNotEmpty())
            } catch (_: Exception) {
                retained = null
                runCatching { vault.clearActive() }
                mutableStatus.value = NativeAuthStatus(NativeAuthPhase.Failed,"STORAGE_UNAVAILABLE")
            }
        }
    }

    /** Called before Activity resume renders private content; offline state keeps it hidden. */
    override fun foreground() {
        val request: Pair<Long,NativeSession>? = synchronized(lock) {
            if (verifying) return@synchronized null
            val candidate = retained
            if (candidate == null) return@synchronized null
            mutableCurrent.value = null
            if (!candidate.validAt(now())) {
                dropLocked("AUTH_REQUIRED")
                return@synchronized null
            }
            verifying = true
            mutableStatus.value = NativeAuthStatus(NativeAuthPhase.Checking,pendingRevocation=pending.isNotEmpty())
            (++epoch) to candidate
        }
        if (request != null) scope.launch {
            try {
                val checked = api.verify(request.second,now())
                synchronized(lock) {
                    if (epoch == request.first) adoptLocked(checked)
                }
            } catch (failure: Exception) {
                synchronized(lock) {
                    if (epoch == request.first) verificationFailedLocked(failure)
                }
            }
        }
        flushRevocations()
    }

    fun login(identifier: String, password: String, otp: String?) {
        if (!NativeIdentityContract.validLogin(identifier,password,otp)) {
            synchronized(lock) { if (!verifying) mutableStatus.value = NativeAuthStatus(NativeAuthPhase.Failed,"INVALID_INPUT") }
            return
        }
        val version = synchronized(lock) {
            if (verifying || retained != null) return
            if (pending.size >= 8) {
                mutableStatus.value = NativeAuthStatus(NativeAuthPhase.Failed,"REVOCATION_QUEUE_FULL",true)
                return
            }
            verifying = true
            mutableStatus.value = NativeAuthStatus(NativeAuthPhase.Checking,pendingRevocation=pending.isNotEmpty())
            ++epoch
        }
        scope.launch {
            var issued: NativeSession? = null
            try {
                issued = api.login(identifier,password,otp,now())
                // A login receipt must belong to a presently active session before it reaches UI.
                val checked = api.verify(issued,now())
                synchronized(lock) {
                    if (epoch == version) adoptLocked(checked)
                    else queueLocked(checked)
                }
            } catch (failure: Exception) {
                synchronized(lock) {
                    if (issued != null) queueLocked(issued)
                    if (epoch == version) {
                        verifying = false
                        mutableCurrent.value = null
                        mutableStatus.value = NativeAuthStatus(NativeAuthPhase.Failed,safeCode(failure),pending.isNotEmpty())
                    }
                }
            }
            flushRevocations()
        }
    }

    private fun adoptLocked(session: NativeSession) {
        check(session.validAt(now()))
        // Persist before publishing. A failed disk write never leaves an authenticated UI.
        vault.writeActive(session)
        retained = session
        verifying = false
        mutableCurrent.value = session
        mutableStatus.value = NativeAuthStatus(NativeAuthPhase.SignedIn,pendingRevocation=pending.isNotEmpty())
    }
    private fun verificationFailedLocked(failure: Exception) {
        verifying = false; mutableCurrent.value = null
        val code = safeCode(failure)
        if (code in setOf("AUTH_REQUIRED","SESSION_CHANGED","INVALID_RESPONSE")) dropLocked(code)
        else mutableStatus.value = NativeAuthStatus(NativeAuthPhase.Offline,code,pending.isNotEmpty())
    }
    private fun safeCode(failure: Exception) = (failure as? NativeAuthFailure)?.code ?: "STORAGE_UNAVAILABLE"

    private fun dropLocked(code: String? = null) {
        ++epoch; verifying = false; mutableCurrent.value = null; retained = null
        val cleared = runCatching { vault.clearActive() }.isSuccess
        mutableStatus.value = NativeAuthStatus(
            if (code == null && cleared && !revocationSaveFailed) NativeAuthPhase.SignedOut else NativeAuthPhase.Failed,
            if (cleared && !revocationSaveFailed) code else "STORAGE_UNAVAILABLE",pending.isNotEmpty())
    }
    override fun clear(expected: NativeSession?) {
        synchronized(lock) {
            if (expected != null && retained !== expected && mutableCurrent.value !== expected) return
            val old = retained
            if (old != null) queueLocked(old)
            dropLocked()
        }
        flushRevocations()
    }
    fun logout() = clear()

    private fun queueLocked(session: NativeSession) {
        pending = (pending.filter { it.validAt(now()) && it.sessionKey != session.sessionKey } + session)
            .filter { it.validAt(now()) }
        // The server already limits active sessions; do not silently discard a queued revocation.
        if (pending.size > 8) {
            mutableStatus.value = NativeAuthStatus(NativeAuthPhase.Failed,"REVOCATION_QUEUE_FULL",true)
        }
        revocationSaveFailed = runCatching { vault.writeRevocations(pending) }.isFailure
    }
    private fun flushRevocations() {
        val entries = synchronized(lock) {
            if (flushing || pending.isEmpty()) return
            flushing = true
            pending.toList()
        }
        scope.launch {
            try {
                for (session in entries) {
                    val done = !session.validAt(now()) || runCatching { api.logout(session) }.isSuccess
                    if (done) synchronized(lock) {
                        pending = pending.filterNot { it.sessionKey == session.sessionKey }
                        revocationSaveFailed = runCatching { vault.writeRevocations(pending) }.isFailure
                        mutableStatus.value = mutableStatus.value.copy(pendingRevocation=pending.isNotEmpty())
                    }
                }
            } finally { synchronized(lock) { flushing = false } }
        }
    }
}
