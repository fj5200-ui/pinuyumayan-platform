package tw.pinuyumayan.identity

import org.junit.Assert.*
import org.junit.Test

/** eng-29-06 PushTokenClient JVM 測試：契約對齊（Z1 eng-17-01）、權杖/標籤邊界、
 *  契約拒收不部分採信、401/429/5xx 策略與指數退避。 */
class PushTokenClientTest {
    private val GEN = "rebuild-20261206-1820"
    private fun token(len: Int = 200, pad: String = "a") = pad.repeat(len)
    private fun receipt(registered: Int, generation: String = GEN) =
        """{"schemaVersion":"1.1.0","generation":"$generation","registered":$registered}"""
    private fun deviceList(count: Int = 1, bad: ((MutableMap<String, Any?>) -> Unit)? = null): String {
        val devices = (1..count).map { i ->
            mutableMapOf<String, Any?>(
                "platform" to "android", "label" to if (i == 1) "手機" else null,
                "tokenHash" to "0123456789abcdef", "registeredAt" to "2026-12-09T02:00:00.123Z", "lastSeenAt" to null)
        }.toMutableList()
        if (bad != null) bad(devices[0])
        val arr = devices.joinToString(",") { d ->
            "{" + d.entries.joinToString(",") { (k, v) ->
                when (v) {
                    null -> "\"$k\":null"
                    is String -> "\"$k\":\"$v\""
                    else -> "\"$k\":$v"
                }
            } + "}"
        }
        return """{"schemaVersion":"1.1.0","generation":"$GEN","devices":[$arr]}"""
    }

    private fun client(vararg responses: PushHttpResponse, sleeperHits: MutableList<Long>? = null): PushTokenClient {
        var i = 0
        return PushTokenClient({ _, _, _, _ ->
            val r = responses[minOf(i, responses.size - 1)]; i += 1; r
        }, GEN, backoffBaseMs = 10, sleeper = { sleeperHits?.add(it) })
    }

    @Test fun `register delivers contract receipt and android platform body`() {
        var capturedBody = ""
        val c = PushTokenClient({ m, path, body, _ ->
            capturedBody = body ?: ""; assertEquals("POST", m); assertEquals("/member/notifications/push", path)
            PushHttpResponse(200, receipt(1))
        }, GEN)
        val out = c.register(token(), label = "我的手機", auth = "tok")
        assertEquals(PushTokenClient.Registered(1), out)
        assertTrue(capturedBody.contains("\"platform\":\"android\""))
        assertTrue(capturedBody.contains("\"label\":\"我的手機\""))
    }

    @Test fun `register rejects token outside contract range without network`() {
        var called = 0
        val c = PushTokenClient({ _, _, _, _ -> called++; PushHttpResponse(200, receipt(1)) }, GEN)
        assertEquals(true, c.register(token(99), auth = "tok") is PushTokenClient.Malformed)
        assertEquals(true, c.register(token(4097), auth = "tok") is PushTokenClient.Malformed)
        assertEquals(true, c.register("a".repeat(149) + "\u0007" + "a".repeat(50), auth = "tok") is PushTokenClient.Malformed)
        assertEquals(0, called)
    }

    @Test fun `register rejects label beyond 40 chars or with control characters`() {
        val c = PushTokenClient({ _, _, _, _ -> PushHttpResponse(200, receipt(1)) }, GEN)
        assertEquals(true, c.register(token(), label = "字".repeat(41), auth = "tok") is PushTokenClient.Malformed)
        assertEquals(true, c.register(token(), label = " x", auth = "tok") is PushTokenClient.Malformed)
        assertEquals(true, c.register(token(), label = "x\u202ex", auth = "tok") is PushTokenClient.Malformed)
        assertEquals(PushTokenClient.Registered(1), c.register(token(), label = "字".repeat(40), auth = "tok"))
    }

    @Test fun `mismatched schemaVersion or generation is rejected`() {
        assertEquals(true, client(PushHttpResponse(200, receipt(1, generation = "old-gen"))).register(token(), auth = "t") is PushTokenClient.Malformed)
        assertEquals(true, client(PushHttpResponse(200, """{"schemaVersion":"1.0.0","generation":"$GEN","registered":1}""")).register(token(), auth = "t") is PushTokenClient.Malformed)
        assertEquals(true, client(PushHttpResponse(200, "not-json")).register(token(), auth = "t") is PushTokenClient.Malformed)
    }

    @Test fun `401 stops without retry and 429 returns retry-after`() {
        assertEquals(PushTokenClient.TokenExpired, client(PushHttpResponse(401, """{"code":"AUTH_EXPIRED"}""")).register(token(), auth = "t"))
        assertEquals(PushTokenClient.RateLimited(7777), client(PushHttpResponse(429, "{}", retryAfterMs = 7777)).register(token(), auth = "t"))
    }

    @Test fun `5xx retries with exponential backoff then succeeds`() {
        val hits = mutableListOf<Long>()
        val c = client(PushHttpResponse(503, "{}"), PushHttpResponse(500, "{}"), PushHttpResponse(200, receipt(2)), sleeperHits = hits)
        assertEquals(PushTokenClient.Registered(2), c.register(token(), auth = "t"))
        assertEquals(listOf(10L, 20L), hits)
    }

    @Test fun `5xx until max attempts returns server unavailable`() {
        val hits = mutableListOf<Long>()
        val c = client(PushHttpResponse(503, "{}"), PushHttpResponse(503, "{}"), PushHttpResponse(503, "{}"), PushHttpResponse(503, "{}"), sleeperHits = hits)
        assertEquals(PushTokenClient.ServerUnavailable(4), c.register(token(), auth = "t"))
        assertEquals(3, hits.size)
    }

    @Test fun `list parses devices and rejects contract violations`() {
        val ok = client(PushHttpResponse(200, deviceList(2)))
        val listed = ok.list("t")
        assertEquals(true, listed is PushTokenClient.DeviceList)
        assertEquals(2, (listed as PushTokenClient.DeviceList).devices.size)
        assertEquals("手機", listed.devices[0].label)
        assertEquals(null, listed.devices[1].label)
        val overCap = client(PushHttpResponse(200, deviceList(9)))
        assertEquals(true, overCap.list("t") is PushTokenClient.Malformed)
        val badHash = client(PushHttpResponse(200, deviceList(1) { m -> m["tokenHash"] = "zz" }))
        assertEquals(true, badHash.list("t") is PushTokenClient.Malformed)
        val badPlatform = client(PushHttpResponse(200, deviceList(1) { m -> m["platform"] = "linux" }))
        assertEquals(true, badPlatform.list("t") is PushTokenClient.Malformed)
    }

    @Test fun `revoke returns receipt and validates token`() {
        var capturedMethod = ""
        val c = PushTokenClient({ m, _, _, _ -> capturedMethod = m; PushHttpResponse(200, """{"schemaVersion":"1.1.0","generation":"$GEN","revoked":1}""") }, GEN)
        assertEquals(PushTokenClient.Revoked(1), c.revoke(token(), auth = "t"))
        assertEquals("DELETE", capturedMethod)
        assertEquals(true, c.revoke(token(50), auth = "t") is PushTokenClient.Malformed)
    }

    @Test fun `receipt numbers reject coercion fractions overflow and invalid bounds`() {
        for (raw in listOf("1.5", "\"1\"", "true", "\"bad\"", "-1", "9", "2147483648", "null")) {
            for (field in listOf("registered","revoked")) {
                val c = client(PushHttpResponse(200, """{"schemaVersion":"1.1.0","generation":"$GEN","$field":$raw}"""))
                val out = if(field=="registered") c.register(token(),auth="t") else c.revoke(token(),auth="t")
                assertTrue("$field $raw: $out", out is PushTokenClient.Malformed)
            }
        }
    }
    @Test fun `receipt exact fields and numeric bounds match API`() {
        for (n in listOf(0,8)) {
            assertEquals(PushTokenClient.Registered(n),client(PushHttpResponse(200,receipt(n))).register(token(),auth="t"))
            assertEquals(PushTokenClient.Revoked(n),client(PushHttpResponse(200,"""{"schemaVersion":"1.1.0","generation":"$GEN","revoked":$n}""")).revoke(token(),auth="t"))
        }
        assertTrue(client(PushHttpResponse(200,receipt(1).dropLast(1)+""","extra":true}""")).register(token(),auth="t") is PushTokenClient.Malformed)
    }
    @Test fun `device fields reject wrong type missing malformed time and unknown keys`() {
        for (bad in listOf<(MutableMap<String,Any?>)->Unit>(
            { it["label"]=5 },{ it["label"]="" },{ it.remove("label") },{ it["lastSeenAt"]=true },
            { it["registeredAt"]="2026-02-30T00:00:00.000Z" },{ it["registeredAt"]=123 },
            { it["lastSeenAt"]="not-a-date" },{ it["extra"]=true }
        )) assertTrue(client(PushHttpResponse(200,deviceList(1,bad))).list("t") is PushTokenClient.Malformed)
    }
}
