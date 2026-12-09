package tw.pinuyumayan.app

import org.junit.Assert.*
import org.junit.After
import org.junit.Test
import kotlinx.coroutines.*
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger

class ManagedNativeSessionsTest {
    private var now=1_797_000_000L
    private val scope=CoroutineScope(SupervisorJob()+Dispatchers.Default)
    private fun session(id:String="88888888-8888-4888-8888-888888888888")=
        NativeSession("77777777-7777-4777-8777-777777777777",id,"a".repeat(43),now+1800,now,displayName="測試帳號")
    private class Vault:NativeSessionVault {
        @Volatile var active:NativeSession?=null
        @Volatile var pending=emptyList<NativeSession>()
        var failWrite=false
        var requireLogoutMarkOnWrite=false
        var failPending=false
        var failPendingRead=false
        @Volatile var marked=false
        override fun logoutMarked()=marked
        override fun markLogout(){marked=true}
        override fun clearLogoutMark(){marked=false}
        override fun readActive()=active
        override fun writeActive(session:NativeSession){if(failWrite)error("disk unavailable");if(requireLogoutMarkOnWrite && !marked)error("intent required first");active=session}
        override fun clearActive(){active=null}
        override fun readRevocations():List<NativeSession>{if(failPendingRead)error("temporary read failure");return pending}
        override fun writeRevocations(sessions:List<NativeSession>){if(failPending)error("queue disk unavailable");pending=sessions}
    }
    private inner class Api:NativeIdentityService{
        val loginCount=AtomicInteger();val verifyCount=AtomicInteger();val logoutCount=AtomicInteger()
        var verifyFailure:Exception?=null;var logoutFailure:Exception?=null
        var loginGate:CountDownLatch?=null;var verifyGate:CountDownLatch?=null
        override fun login(identifier:String,password:String,otp:String?,now:Long):NativeSession {
            loginCount.incrementAndGet();loginGate?.await(3,TimeUnit.SECONDS);return session()
        }
        override fun verify(session:NativeSession,now:Long):NativeSession {
            verifyCount.incrementAndGet();verifyGate?.await(3,TimeUnit.SECONDS)
            verifyFailure?.let{throw it};return session
        }
        override fun logout(session:NativeSession){logoutCount.incrementAndGet();logoutFailure?.let{throw it}}
    }
    private fun provider(api:Api,vault:Vault)=ManagedNativeSessions(api,vault,scope,{now})
    private fun waitFor(condition:()->Boolean) {
        val deadline=System.nanoTime()+3_000_000_000
        while(System.nanoTime()<deadline){if(condition())return;Thread.sleep(10)}
        assertTrue("condition timed out",condition())
    }
    @After fun cleanup(){scope.cancel()}
    @Test fun persistedTokenStaysHiddenUntilMeSucceeds() {
        val vault=Vault().apply{active=session()};val api=Api().apply{verifyGate=CountDownLatch(1)}
        val provider=provider(api,vault)
        assertNull(provider.current.value);provider.foreground()
        waitFor{api.verifyCount.get()==1};assertNull(provider.current.value)
        api.verifyGate!!.countDown();waitFor{provider.current.value!=null}
        assertEquals(NativeAuthPhase.SignedIn,provider.status.value.phase)
    }
    @Test fun coldStartOfflineKeepsEncryptedCredentialButHidesMemberData() {
        val vault=Vault().apply{active=session()};val api=Api().apply{verifyFailure=NativeAuthFailure("NETWORK_UNAVAILABLE")}
        val provider=provider(api,vault);provider.foreground()
        waitFor{provider.status.value.phase==NativeAuthPhase.Offline}
        assertNull(provider.current.value);assertNotNull(vault.active)
        api.verifyFailure=null;provider.foreground();waitFor{provider.current.value!=null}
    }
    @Test fun foregroundHidesOldSessionBeforeServerRevalidation() {
        val vault=Vault().apply{active=session()};val api=Api();val provider=provider(api,vault)
        provider.foreground();waitFor{provider.current.value!=null}
        api.verifyGate=CountDownLatch(1);provider.foreground()
        assertNull(provider.current.value)
        api.verifyFailure=NativeAuthFailure("AUTH_REQUIRED",401);api.verifyGate!!.countDown()
        waitFor{vault.active==null && api.logoutCount.get()==1}
        assertNull(provider.current.value);assertNull(vault.active)
        assertFalse(vault.marked)
    }
    @Test fun expiredAndBackwardClockDoNotContactPrivateApi() {
        val vault=Vault().apply{active=session()};now+=1801
        val api=Api();val provider=provider(api,vault);provider.foreground()
        waitFor{vault.active==null};assertNull(provider.current.value);assertEquals(0,api.verifyCount.get())
        val later=session();now-=1
        val vault2=Vault().apply{active=later};provider(api,vault2).foreground()
        waitFor{vault2.active==null};assertEquals(0,api.verifyCount.get())
    }
    @Test fun loginReceiptIsVerifiedAndPersistedBeforeUi() {
        val vault=Vault();val api=Api().apply{verifyGate=CountDownLatch(1)};val provider=provider(api,vault)
        provider.login("member@example.test","a valid test password",null)
        waitFor{api.verifyCount.get()==1};assertNull(vault.active);assertNull(provider.current.value)
        api.verifyGate!!.countDown();waitFor{provider.current.value!=null}
        assertSame(vault.active,provider.current.value)
    }
    @Test fun diskFailureNeverAuthenticatesAndRevokesIssuedToken() {
        val vault=Vault().apply{failWrite=true};val api=Api();val provider=provider(api,vault)
        provider.login("member@example.test","a valid test password",null)
        waitFor{provider.status.value.phase==NativeAuthPhase.Failed && api.logoutCount.get()==1}
        assertNull(provider.current.value);assertNull(vault.active)
    }
    @Test fun cancelledLateLoginCannotResurrectIdentity() {
        val vault=Vault();val api=Api().apply{loginGate=CountDownLatch(1)};val provider=provider(api,vault)
        provider.login("member@example.test","a valid test password",null)
        waitFor{api.loginCount.get()==1};provider.logout();api.loginGate!!.countDown()
        waitFor{api.logoutCount.get()==1}
        assertNull(provider.current.value);assertNull(vault.active)
    }
    @Test fun cancelledLateReceiptMarksIntentBeforeWritingRecoveryCredential() {
        val vault=Vault();val api=Api().apply{loginGate=CountDownLatch(1)}
        val first=provider(api,vault)
        first.login("member@example.test","a valid test password",null)
        waitFor{api.loginCount.get()==1};first.logout()
        vault.failPending=true;vault.requireLogoutMarkOnWrite=true
        api.logoutFailure=NativeAuthFailure("NETWORK_UNAVAILABLE");api.loginGate!!.countDown()
        waitFor{first.status.value.phase==NativeAuthPhase.LogoutPending && api.logoutCount.get()==1}
        assertTrue(vault.marked);assertNotNull(vault.active);assertNull(first.current.value)
        val restarted=provider(Api(),vault)
        assertNull(restarted.current.value)
        assertEquals(NativeAuthPhase.LogoutPending,restarted.status.value.phase)
    }
    @Test fun offlineLogoutPersistsRevocationAndCannotRestoreOnRestart() {
        val vault=Vault().apply{active=session()};val api=Api();val provider=provider(api,vault)
        provider.foreground();waitFor{provider.current.value!=null}
        api.logoutFailure=NativeAuthFailure("NETWORK_UNAVAILABLE")
        provider.logout();waitFor{api.logoutCount.get()==1}
        assertNull(vault.active);assertEquals(1,vault.pending.size);assertNull(provider.current.value)
        val online=Api();val restarted=provider(online,vault);restarted.foreground()
        waitFor{online.logoutCount.get()==1 && vault.pending.isEmpty()}
        assertNull(restarted.current.value)
    }
    @Test fun queuedLogoutWinsCrashBeforeActiveFileRemoval() {
        val old=session();val vault=Vault().apply{active=old;pending=listOf(old)}
        val api=Api();val provider=provider(api,vault);provider.foreground()
        waitFor{api.logoutCount.get()==1}
        assertEquals(0,api.verifyCount.get());assertNull(vault.active);assertNull(provider.current.value)
    }
    @Test fun failedPendingWritePreservesDurableIntentAndRecoveryAcrossRestart() {
        val old=session();val vault=Vault().apply{active=old}
        val api=Api();val first=provider(api,vault)
        first.foreground();waitFor{first.current.value!=null}
        vault.failPending=true;api.logoutFailure=NativeAuthFailure("NETWORK_UNAVAILABLE")
        first.logout();waitFor{api.logoutCount.get()==1}
        assertNull(first.current.value);assertSame(old,vault.active);assertTrue(vault.marked)
        assertEquals(NativeAuthPhase.LogoutPending,first.status.value.phase)
        assertFalse(first.status.value.pendingRevocation)
        val online=Api();val restarted=provider(online,vault)
        assertNull(restarted.current.value);assertTrue(vault.marked)
        vault.failPending=false
        restarted.foreground()
        waitFor{online.logoutCount.get()>=1 && vault.active==null && vault.pending.isEmpty() && !vault.marked}
        assertEquals(0,online.verifyCount.get());assertNull(restarted.current.value)
    }
    @Test fun clockRollbackDoesNotDiscardPendingServerRevocation() {
        val old=session();val vault=Vault().apply{pending=listOf(old)}
        now-=3600
        val api=Api();val restarted=provider(api,vault)
        assertEquals(1,vault.pending.size)
        restarted.foreground()
        waitFor{api.logoutCount.get()==1 && vault.pending.isEmpty()}
        assertNull(restarted.current.value);assertEquals(0,api.verifyCount.get())
    }
    @Test fun failedInitialReadCannotOverwriteUnobservedRecoveryCredentials() {
        val saved=session();val queued=session("99999999-9999-4999-8999-999999999999")
        val vault=Vault().apply{active=saved;pending=listOf(queued);failPendingRead=true}
        val api=Api();val restarted=provider(api,vault)
        restarted.foreground()
        assertSame(saved,vault.active);assertEquals(listOf(queued),vault.pending)
        assertTrue(vault.marked);assertNull(restarted.current.value)
        assertEquals(0,api.verifyCount.get());assertEquals(0,api.logoutCount.get())
        vault.failPendingRead=false;restarted.retryLogout()
        waitFor{api.logoutCount.get()==2 && vault.pending.isEmpty()}
        assertNull(vault.active);assertFalse(vault.marked);assertNull(restarted.current.value)
    }
    @Test fun staleComponentCannotClearReplacementSession() {
        val old=session();val vault=Vault().apply{active=session("99999999-9999-4999-8999-999999999999")}
        val api=Api();val provider=provider(api,vault);provider.foreground();waitFor{provider.current.value!=null}
        provider.clear(old)
        assertNotNull(provider.current.value);assertEquals(0,api.logoutCount.get())
    }
}
