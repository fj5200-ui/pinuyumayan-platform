package tw.pinuyumayan.media

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Test

/** eng-29-04 Range 請求邊界：標頭建構、206/200/416 回應核對、Content-Range 形狀。 */
class RangeRequestTest {
    @Test
    fun headerOpenEndedAndClosed() {
        assertEquals("bytes=0-", RangeRequest.header(0, null))
        assertEquals("bytes=100-", RangeRequest.header(100, null))
        assertEquals("bytes=100-199", RangeRequest.header(100, 199))
        assertEquals("bytes=0-0", RangeRequest.header(0, 0))
    }

    @Test(expected = IllegalArgumentException::class)
    fun headerRejectsNegativeStart() {
        RangeRequest.header(-1, null)
    }

    @Test(expected = IllegalArgumentException::class)
    fun headerRejectsEndBeforeStart() {
        RangeRequest.header(200, 199)
    }

    @Test
    fun suffixHeader() {
        assertEquals("bytes=-500", RangeRequest.suffixHeader(500))
    }

    @Test(expected = IllegalArgumentException::class)
    fun suffixHeaderRejectsNonPositive() {
        RangeRequest.suffixHeader(0)
    }

    @Test
    fun ack206AcceptsMatchingContentRange() {
        val ack = RangeRequest.ack(206, "bytes 100-199/1000", 100)
        assertNotNull(ack)
        assertEquals(206, ack!!.status)
        assertEquals(100L, ack.contentStart)
        assertEquals(199L, ack.contentEnd)
        assertEquals(1000L, ack.total)
    }

    @Test
    fun ack206RejectsStartMismatch() {
        assertNull(RangeRequest.ack(206, "bytes 200-299/1000", 100))
    }

    @Test
    fun ack206RejectsEndBeforeStart() {
        assertNull(RangeRequest.ack(206, "bytes 100-99/1000", 100))
    }

    @Test
    fun ack206RejectsTotalSmallerThanEndPlusOne() {
        assertNull(RangeRequest.ack(206, "bytes 100-999/500", 100))
    }

    @Test
    fun ack206RejectsMissingHeader() {
        assertNull(RangeRequest.ack(206, null, 100))
    }

    @Test
    fun ack206RejectsMalformedHeader() {
        assertNull(RangeRequest.ack(206, "bytes 100-", 100))
        assertNull(RangeRequest.ack(206, "abc", 100))
        assertNull(RangeRequest.ack(206, "bytes 100-199/*", 100))
    }

    @Test
    fun ack200OnlyAcceptedFromStartZeroWithoutContentRange() {
        val ack = RangeRequest.ack(200, null, 0)
        assertNotNull(ack)
        assertEquals(0L, ack!!.contentStart)
        assertEquals(-1L, ack.contentEnd)
        assertEquals(-1L, ack.total)
        assertNull(RangeRequest.ack(200, null, 100))
        assertNull(RangeRequest.ack(200, "bytes 0-999/1000", 0))
    }

    @Test
    fun ackOtherStatusRejected() {
        assertNull(RangeRequest.ack(416, "bytes */1000", 0))
        assertNull(RangeRequest.ack(403, null, 0))
    }
}
