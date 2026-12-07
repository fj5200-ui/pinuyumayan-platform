package tw.pinuyumayan.media

/** Version 1.0.0 of the shared media validation contract. No public/offline approval. */
data class CorpusValidationItem(
    val id: String, val dialect: String, val mime: String, val bytes: Long,
    val sha256: String, val durationMs: Long, val waveform: List<Double>, val rightsState: String
)

object CorpusValidationMedia {
    const val VERSION = "1.0.0"
    const val GENERATION = "rebuild-20261206-1820"
    private const val HOST = "s3.pinuyumayan.tw"
    private val shaPattern = Regex("[a-f0-9]{64}")
    private val dialects = setOf("Jianhe", "Nanwang", "Xiqun", "Zhiben")
    private val policy = MediaPolicy(setOf(HOST))

    fun toRequest(item: CorpusValidationItem, schemaVersion: String,
                  generation: String, scope: String): MediaRequest {
        require(schemaVersion == VERSION && generation == GENERATION && scope == "validation")
        require(shaPattern.matches(item.id) && shaPattern.matches(item.sha256))
        require(item.dialect in dialects && item.mime == "audio/wav")
        require(item.bytes in 65L..1048576L && item.durationMs in 1L..60000L)
        require(item.waveform.size == 48 && item.waveform.all { it.isFinite() && it in 0.0..1.0 })
        require(item.rightsState == "source-review-required")
        val url = "https://" + HOST + "/__pinu_corpus_audio/v1/" + item.id + "/" + item.sha256 + ".wav"
        return MediaRequest(item.id, url, item.sha256, CacheMode.StreamOnly).also { policy.validate(it) }
    }
}
