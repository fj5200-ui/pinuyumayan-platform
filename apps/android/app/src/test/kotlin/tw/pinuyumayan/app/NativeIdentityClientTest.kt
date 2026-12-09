package tw.pinuyumayan.app

import com.google.gson.JsonObject
import com.google.gson.JsonParser
import org.junit.Assert.*
import org.junit.Test
import tw.pinuyumayan.identity.HttpTransport
import tw.pinuyumayan.identity.TransportResponse
import java.time.Instant
import java.io.IOException

class NativeIdentityClientTest {
    private var now=1_797_000_000L
    private val account="77777777-7777-4777-8777-777777777777"
    private val sid="88888888-8888-4888-8888-888888888888"
    private val bearer="a".repeat(43)
    private fun receipt(login: Boolean = true): JsonObject {
        val obj=JsonParser.parseString("""
        {"schemaVersion":"1.0.0","generation":"rebuild-20261206-1820",
         "identity":{"id":"$account","displayName":"驗證會員","level":"password",
         "grants":[{"role":"member","scope":"self"}],"expiresAt":"","validationOnly":true},
         "sessionId":"$sid"}
        """).asJsonObject
        obj.getAsJsonObject("identity").addProperty("expiresAt",Instant.ofEpochSecond(now+1800).toString())
        if(login)obj.addProperty("token",bearer)
        return obj
    }
    private fun responding(response: TransportResponse) = NativeIdentityClient(object:HttpTransport{
        override fun execute(method:String,url:String,body:String?,headers:Map<String,String>)=response
    }, receiptClock={now})
    private fun failure(expected:String, call:()->Unit) {
        try {call();fail("expected $expected")}catch(e:NativeAuthFailure){assertEquals(expected,e.code)}
    }
    @Test fun passwordAndOtpUseNativeEndpointWithoutAmbientCredentials() {
        var called=false
        val api=NativeIdentityClient(object:HttpTransport{
            override fun execute(method:String,url:String,body:String?,headers:Map<String,String>):TransportResponse{
                assertEquals("POST",method);assertEquals("https://beta-api.pinuyumayan.tw/api/v1/native/identity/login",url)
                assertEquals(setOf("accept","cache-control","x-pinu-generation","content-type"),headers.keys)
                assertEquals(NativeIdentityContract.GENERATION,headers["x-pinu-generation"])
                val obj=JsonParser.parseString(body).asJsonObject
                assertEquals(setOf("identifier","password","otp"),obj.keySet())
                assertEquals("123456",obj["otp"].asString);called=true
                return TransportResponse(200,receipt().toString())
            }
        },receiptClock={now})
        val result=api.login("member@example.test","a valid test password","123456",now)
        assertTrue(called);assertEquals(account,result.accountId);assertEquals(sid,result.sessionKey)
        assertFalse(result.toString().contains(bearer))
    }
    @Test fun passwordAndOtpValidationStopsBadRequests() {
        assertFalse(NativeIdentityContract.validLogin("bad","short",null))
        assertFalse(NativeIdentityContract.validLogin("m@example.test","a valid test password","１２３４５６"))
        assertFalse(NativeIdentityContract.validLogin("m@example.test","a".repeat(129),null))
        assertTrue(NativeIdentityContract.validLogin("m@example.test","a valid test password",null))
    }
    @Test fun onlyFixedOriginAndExactPathsAllowed() {
        listOf("http://beta-api.pinuyumayan.tw/api/v1/native/identity/login",
            "https://evil.test/api/v1/native/identity/login",
            "https://beta-api.pinuyumayan.tw:444/api/v1/native/identity/login",
            "https://beta-api.pinuyumayan.tw/api/v1/native/identity/me?token=$bearer",
            "https://beta-api.pinuyumayan.tw/api/v1/identity/login",
            "https://user@beta-api.pinuyumayan.tw/api/v1/native/identity/login").forEach {
            assertThrows(IllegalArgumentException::class.java){NativeIdentityContract.endpoint(it)}
        }
    }
    @Test fun wrongGenerationVersionValidationFlagAndTokenRejected() {
        val changes=listOf<(JsonObject)->Unit>(
            {it.addProperty("generation","another-generation")},
            {it.addProperty("schemaVersion","2.0.0")},
            {it.addProperty("token","bad")},
            {it.getAsJsonObject("identity").addProperty("validationOnly",false)},
            {it.getAsJsonObject("identity").addProperty("validationOnly","true")},
            {it.addProperty("unexpected",true)}
        )
        changes.forEach { mutate ->
            val obj=receipt();mutate(obj)
            failure("INVALID_RESPONSE"){responding(TransportResponse(200,obj.toString())).login("m@example.test","a valid test password",null,now)}
        }
    }
    @Test fun expiredOverlongAndNonMemberSessionsRejected() {
        val changes=listOf<(JsonObject)->Unit>(
            {it.getAsJsonObject("identity").addProperty("expiresAt",Instant.ofEpochSecond(now).toString())},
            {it.getAsJsonObject("identity").addProperty("expiresAt",Instant.ofEpochSecond(now+28801).toString())},
            {it.getAsJsonObject("identity").add("grants",com.google.gson.JsonArray())},
            {it.getAsJsonObject("identity").addProperty("id","not-uuid")}
        )
        changes.forEach { mutate ->
            val obj=receipt();mutate(obj)
            failure("INVALID_RESPONSE"){responding(TransportResponse(200,obj.toString())).login("m@example.test","a valid test password",null,now)}
        }
    }
    @Test fun meCannotReplaceAccountSessionOrLifetime() {
        val original=responding(TransportResponse(200,receipt().toString())).login("m@example.test","a valid test password",null,now)
        val changes=listOf<(JsonObject)->Unit>(
            {it.addProperty("sessionId","99999999-9999-4999-8999-999999999999")},
            {it.getAsJsonObject("identity").addProperty("id","99999999-9999-4999-8999-999999999999")},
            {it.getAsJsonObject("identity").addProperty("expiresAt",Instant.ofEpochSecond(now+1900).toString())},
            {it.getAsJsonObject("identity").addProperty("level","totp")}
        )
        changes.forEach { mutate ->
            val obj=receipt(false);mutate(obj)
            failure("SESSION_CHANGED"){responding(TransportResponse(200,obj.toString())).verify(original,now)}
        }
    }
    @Test fun meUsesBearerAndNeverPublishesAnotherToken() {
        val original=responding(TransportResponse(200,receipt().toString())).login("m@example.test","a valid test password",null,now)
        val api=NativeIdentityClient(object:HttpTransport{
            override fun execute(method:String,url:String,body:String?,headers:Map<String,String>):TransportResponse{
                assertEquals("GET",method);assertTrue(url.endsWith("/native/identity/me"))
                assertNull(body);assertEquals("Bearer $bearer",headers["authorization"])
                return TransportResponse(200,receipt(false).toString())
            }
        },receiptClock={now})
        assertEquals(bearer,api.verify(original,now).bearer)
    }
    @Test fun logoutAlreadyExpiredIsSuccessAndMalformedReceiptIsFailure() {
        val session=NativeSession(account,sid,bearer,now+1800,now)
        responding(TransportResponse(401,"{}")).logout(session)
        responding(TransportResponse(200,"""{"ok":true}""")).logout(session)
        failure("INVALID_RESPONSE"){responding(TransportResponse(200,"""{"ok":"true"}""")).logout(session)}
    }
    @Test fun fullEightHourSessionUsesReceiptClockAfterNetworkDelay() {
        val obj=receipt()
        obj.getAsJsonObject("identity").addProperty("expiresAt",Instant.ofEpochSecond(now+28802).toString())
        val api=NativeIdentityClient(object:HttpTransport {
            override fun execute(method:String,url:String,body:String?,headers:Map<String,String>) =
                TransportResponse(200,obj.toString())
        },receiptClock={now+2})
        val session=api.login("m@example.test","a valid test password",null,now)
        assertEquals(now+2,session.verifiedAtEpochSec)
        assertEquals(28800,session.expiresAtEpochSec-session.verifiedAtEpochSec)
    }
    @Test fun failuresHaveBoundedSafeCodesNotServerPayloads() {
        listOf(401 to "INVALID_CREDENTIALS",403 to "FORBIDDEN",409 to "GENERATION_MISMATCH",
            429 to "TRY_LATER",502 to "AUTH_UNAVAILABLE").forEach { (status,code) ->
            failure(code){responding(TransportResponse(status,"secret upstream detail")).login("m@example.test","a valid test password",null,now)}
        }
        failure("INVALID_RESPONSE"){responding(TransportResponse(200," ".repeat(16385))).login("m@example.test","a valid test password",null,now)}
        val broken=NativeIdentityClient(object:HttpTransport{
            override fun execute(method:String,url:String,body:String?,headers:Map<String,String>):TransportResponse {throw IOException("sensitive text")}
        },receiptClock={now})
        failure("NETWORK_UNAVAILABLE"){broken.login("m@example.test","a valid test password",null,now)}
    }
}
