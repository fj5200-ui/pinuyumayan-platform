package tw.pinuyumayan.media

/** eng-29-04 Range 請求建構與 Content-Range 回應解析，供 Media3 ProgressiveMediaSource 攔截器使用。 */
object RangeRequest {
    data class Ack(val status: Int, val contentStart: Long, val contentEnd: Long, val total: Long)

    /** 起始→結尾（含），end 為 null 代表 open-ended。 */
    fun header(start: Long, end: Long?): String {
        require(start >= 0) { "start must be non-negative" }
        require(end == null || end >= start) { "end must be >= start" }
        return if (end == null) "bytes=$start-" else "bytes=$start-$end"
    }

    /** 後綴範圍：取結尾 length bytes。 */
    fun suffixHeader(length: Long): String {
        require(length > 0) { "suffix length must be positive" }
        return "bytes=-$length"
    }

    /**
     * 解析伺服器回應：206 Partial Content 須帶合法 Content-Range 且起點吻合；
     * 200 全量回應僅在 start==0 時接受；416 表示範圍不可滿足。
     */
    fun ack(status: Int, contentRangeHeader: String?, requestedStart: Long): Ack? = when (status) {
        206 -> {
            val m = Regex("^bytes (\\d+)-(\\d+)/(\\d+)$").find(contentRangeHeader ?: return null) ?: return null
            val (s, e, t) = m.destructured
            val start = s.toLong(); val end = e.toLong(); val total = t.toLong()
            if (start != requestedStart || end < start || total < end + 1) null
            else Ack(status, start, end, total)
        }
        200 -> if (requestedStart == 0L && contentRangeHeader == null) Ack(status, 0, -1, -1) else null
        else -> null
    }
}
