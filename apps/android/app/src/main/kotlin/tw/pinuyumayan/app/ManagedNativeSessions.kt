package tw.pinuyumayan.app

import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow

enum class NativeAuthPhase { SignedOut, Checking, SignedIn, Offline, Failed, LogoutPending }
data class NativeAuthStatus(val phase: NativeAuthPhase, val code: String? = null, val pendingRevocation: Boolean = false)

/** Only a server-verified session reaches current. Logout intent is durable before credentials move. */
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
    private var loginInFlight = false
    private var flushing = false
    private var logoutIncomplete = false
    private var pendingPersisted = true
    private var storageReadBlocked = false

    init {
        synchronized(lock) {
            try {
                // A local clock rollback cannot discard a credential needed to revoke at the server.
                pending = vault.readRevocations()
                retained = vault.readActive()
                if (vault.logoutMarked() || retained?.let { value ->
                        !value.validAt(now()) || pending.any { it.sessionKey == value.sessionKey }
                    } == true) {
                    beginLogoutLocked()
                } else mutableStatus.value = NativeAuthStatus(
                    if (retained == null) NativeAuthPhase.SignedOut else NativeAuthPhase.Checking,
                    pendingRevocation=pending.isNotEmpty())
            } catch (_: Exception) {
                mutableCurrent.value = null
                storageReadBlocked = true
                logoutIncomplete = true
                mutableStatus.value = NativeAuthStatus(NativeAuthPhase.LogoutPending,"STORAGE_UNAVAILABLE")
            }
        }
    }

    /** Hides the previous private frame before Activity resume; disk is never an authentication proof. */
    override fun foreground() {
        val request: Pair<Long,NativeSession>? = synchronized(lock) {
            if (logoutIncomplete) {
                beginLogoutLocked()
                return@synchronized null
            }
            if (verifying) return@synchronized null
            val candidate = retained ?: return@synchronized null
            mutableCurrent.value = null
            if (!candidate.validAt(now())) {
                beginLogoutLocked()
                return@synchronized null
            }
            verifying = true
            mutableStatus.value = NativeAuthStatus(NativeAuthPhase.Checking,pendingRevocation=pending.isNotEmpty())
            (++epoch) to candidate
        }
        if (request != null) scope.launch {
            try {
                val checked = api.verify(request.second,now())
                synchronized(lock) { if (epoch == request.first) adoptLocked(checked) }
            } catch (failure: Exception) {
                synchronized(lock) {
                    if (epoch == request.first) {
                        verifying=false; mutableCurrent.value=null
                        val code=safeCode(failure)
                        if (code in setOf("AUTH_REQUIRED","SESSION_CHANGED","INVALID_RESPONSE")) beginLogoutLocked()
                        else mutableStatus.value=NativeAuthStatus(NativeAuthPhase.Offline,code,pending.isNotEmpty())
                    }
                }
                flushRevocations()
            }
        }
        flushRevocations()
    }

    fun login(identifier: String, password: String, otp: String?) {
        if (!NativeIdentityContract.validLogin(identifier,password,otp)) {
            synchronized(lock) {
                if (!verifying && !logoutIncomplete)
                    mutableStatus.value=NativeAuthStatus(NativeAuthPhase.Failed,"INVALID_INPUT")
            }
            return
        }
        val version=synchronized(lock) {
            if (verifying || retained!=null || logoutIncomplete) return
            if (loginInFlight || pending.size>=8) {
                mutableStatus.value=NativeAuthStatus(NativeAuthPhase.Failed,"TRY_LATER",pendingPersisted && pending.isNotEmpty())
                return
            }
            loginInFlight=true; verifying=true
            mutableStatus.value=NativeAuthStatus(NativeAuthPhase.Checking,pendingRevocation=pending.isNotEmpty())
            ++epoch
        }
        scope.launch {
            var issued:NativeSession?=null
            try {
                issued=api.login(identifier,password,otp,now())
                val checked=api.verify(issued,now())
                synchronized(lock) {
                    if (epoch==version) adoptLocked(checked)
                    else recoverIssuedLocked(checked)
                }
            } catch (failure:Exception) {
                synchronized(lock) {
                    if (issued!=null) recoverIssuedLocked(issued)
                    if (epoch==version && !logoutIncomplete) {
                        verifying=false; mutableCurrent.value=null
                        mutableStatus.value=NativeAuthStatus(NativeAuthPhase.Failed,safeCode(failure),
                            pendingPersisted && pending.isNotEmpty())
                    }
                }
            } finally {
                synchronized(lock) { loginInFlight=false }
                flushRevocations()
            }
        }
    }

    private fun safeCode(failure:Exception)=(failure as? NativeAuthFailure)?.code?:"STORAGE_UNAVAILABLE"
    private fun adoptLocked(session:NativeSession) {
        check(session.validAt(now()))
        vault.writeActive(session)
        retained=session; verifying=false; mutableCurrent.value=session
        mutableStatus.value=NativeAuthStatus(NativeAuthPhase.SignedIn,pendingRevocation=pending.isNotEmpty())
    }
    private fun appendLocked(session:NativeSession) {
        if (pending.none { it.sessionKey==session.sessionKey }) pending=pending+session
    }
    private fun persistPendingLocked():Boolean {
        pendingPersisted=runCatching { vault.writeRevocations(pending) }.isSuccess
        return pendingPersisted
    }
    /** If an issued response arrives after cancellation, preserve it for server revocation. */
    private fun recoverIssuedLocked(session:NativeSession) {
        appendLocked(session)
        if (!persistPendingLocked()) {
            // Never write a cancelled session as an active recovery copy before its intent.
            // A process death between the writes must still route restoration to logout.
            val marked=runCatching { vault.markLogout() }.isSuccess
            if (retained==null) {
                retained=session
                if (marked) runCatching { vault.writeActive(session) }
            }
            logoutIncomplete=true; verifying=false; mutableCurrent.value=null
            mutableStatus.value=NativeAuthStatus(NativeAuthPhase.LogoutPending,"STORAGE_UNAVAILABLE")
        } else mutableStatus.value=mutableStatus.value.copy(pendingRevocation=pending.isNotEmpty())
    }
    /** Intent -> encrypted revocation -> remove active. Failure keeps the recovery credential. */
    private fun beginLogoutLocked() {
        ++epoch; verifying=false; mutableCurrent.value=null; logoutIncomplete=true
        try {
            vault.markLogout()
            if (storageReadBlocked) {
                // Neither file may be overwritten until both surviving credential sets are read.
                val savedActive=vault.readActive()
                val savedPending=vault.readRevocations()
                if (retained==null) retained=savedActive
                savedPending.forEach { appendLocked(it) }
                storageReadBlocked=false
            }
            retained?.let { appendLocked(it) }
            if (!persistPendingLocked()) throw IllegalStateException("revocation persistence")
            vault.clearActive()
            retained=null
            vault.clearLogoutMark()
            logoutIncomplete=false
            mutableStatus.value=NativeAuthStatus(NativeAuthPhase.SignedOut,pendingRevocation=pending.isNotEmpty())
        } catch (_:Exception) {
            mutableStatus.value=NativeAuthStatus(NativeAuthPhase.LogoutPending,"STORAGE_UNAVAILABLE",
                pendingPersisted && pending.isNotEmpty())
        }
    }
    override fun clear(expected:NativeSession?) {
        synchronized(lock) {
            if (expected!=null && retained!==expected && mutableCurrent.value!==expected) return
            beginLogoutLocked()
        }
        flushRevocations()
    }
    fun logout()=clear()
    fun retryLogout() {
        synchronized(lock) {
            // A failed read must not turn into an empty write and destroy recovery credentials.
            storageReadBlocked=true
            beginLogoutLocked()
        }
        flushRevocations()
    }

    private fun flushRevocations() {
        val entries=synchronized(lock) {
            if (flushing || pending.isEmpty()) return
            flushing=true; pending.toList()
        }
        scope.launch {
            try {
                for (session in entries) {
                    // Always ask the server, including after local expiry/clock rollback.
                    if (runCatching { api.logout(session) }.isSuccess) synchronized(lock) {
                        val remaining=pending.filterNot { it.sessionKey==session.sessionKey }
                        // On write failure keep the acknowledged item; retrying logout is idempotent.
                        if (runCatching { vault.writeRevocations(remaining) }.isSuccess) {
                            pending=remaining; pendingPersisted=true
                            if (logoutIncomplete && retained?.sessionKey==session.sessionKey) {
                                if (runCatching { vault.clearActive() }.isSuccess) retained=null
                            }
                            if (logoutIncomplete) beginLogoutLocked()
                            mutableStatus.value=mutableStatus.value.copy(
                                pendingRevocation=pendingPersisted && pending.isNotEmpty())
                        }
                    }
                }
            } finally { synchronized(lock) { flushing=false } }
        }
    }
}
