package tw.pinuyumayan.media
import org.junit.Assert.*
import org.junit.Test

class CorpusValidationMediaTest {
    private val samples = listOf(
        CorpusValidationItem("9c67ed84fa14f77b40d14913868b13519b5d0ddaf10ba4eb9fa897635a5a8dc9","Jianhe","audio/wav",7564L,"8529d5bed139b14d782996832d77302eaf633dc4f76cda6ca75b7a73b8f15f99",235L,listOf(0.0, 0.0001, 0.0002, 0.0003, 0.0004, 0.0081, 0.0089, 0.0115, 0.0172, 0.0294, 0.0564, 0.063, 0.1581, 0.2166, 0.2613, 0.2558, 0.2446, 0.27, 0.2678, 0.2487, 0.2637, 0.2581, 0.2259, 0.2173, 0.2104, 0.2153, 0.2306, 0.2394, 0.245, 0.2522, 0.2729, 0.2773, 0.281, 0.2704, 0.2303, 0.1971, 0.1961, 0.2286, 0.1622, 0.15, 0.161, 0.0924, 0.1034, 0.0499, 0.0468, 0.0323, 0.0023, 0.0003),"source-review-required"),
        CorpusValidationItem("25958f3c257a92d05947571170d8a084e9ff8185f14672e9ce2eae4940a44ee4","Nanwang","audio/wav",10028L,"7134572eec7220c7cbf08368843fa029ea3b1ecc339892ede37edf9a38bfa366",312L,listOf(0.0, 0.0001, 0.0003, 0.0024, 0.0084, 0.0444, 0.129, 0.131, 0.2082, 0.2788, 0.2196, 0.1949, 0.3387, 0.4036, 0.362, 0.3531, 0.3621, 0.3458, 0.2889, 0.1752, 0.2007, 0.1835, 0.1856, 0.2091, 0.1968, 0.1404, 0.1048, 0.1088, 0.0589, 0.0644, 0.0515, 0.0317, 0.0151, 0.0161, 0.0209, 0.019, 0.0193, 0.0121, 0.0141, 0.0139, 0.0075, 0.0066, 0.0095, 0.0046, 0.0003, 0.0, 0.0, 0.0),"source-review-required"),
        CorpusValidationItem("68ea9ba45376e59ad4a788887e2773feb0739ddbf29a687fd400cdab463aeef6","Xiqun","audio/wav",10028L,"771babf6cef0566cc8e9c1e353978225a09d725d0bc357e77dec47be37f29ded",312L,listOf(0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0001, 0.0034, 0.244, 0.2843, 0.3314, 0.3817, 0.4027, 0.404, 0.3803, 0.3873, 0.3777, 0.3808, 0.3809, 0.3728, 0.3636, 0.3293, 0.2827, 0.2706, 0.2387, 0.2293, 0.2778, 0.2603, 0.2402, 0.2171, 0.2326, 0.2617, 0.2445, 0.2012, 0.154, 0.1417, 0.2168, 0.1469, 0.1452, 0.0992, 0.0943, 0.1003, 0.0721, 0.0266, 0.0674, 0.0435, 0.0172, 0.0145),"source-review-required"),
        CorpusValidationItem("da206a9a51501ecdf21353b17b6bef5ee4bc00787b4f41b230a0fd33b80bedac","Zhiben","audio/wav",13388L,"233528a63cbb8200bc7e2d342aeb6708607384b7e6d430d284c926a1e63702ff",417L,listOf(0.0, 0.0, 0.0, 0.0001, 0.0001, 0.0002, 0.0003, 0.0005, 0.0027, 0.0179, 0.0469, 0.1467, 0.2537, 0.2856, 0.3087, 0.3192, 0.3228, 0.3096, 0.2354, 0.2339, 0.1897, 0.1552, 0.1465, 0.1079, 0.1088, 0.104, 0.0927, 0.0598, 0.0577, 0.0463, 0.0356, 0.0214, 0.0235, 0.0148, 0.0089, 0.0078, 0.0054, 0.0034, 0.0049, 0.0042, 0.004, 0.0039, 0.0028, 0.0015, 0.0019, 0.0011, 0.0001, 0.0),"source-review-required")
    )
    private fun map(item: CorpusValidationItem) = CorpusValidationMedia.toRequest(
        item, "1.0.0", "rebuild-20261206-1820", "validation")
    @Test fun fourVerifiedSamples() {
        assertEquals(4, samples.map { it.dialect }.distinct().size)
        for (item in samples) {
            val request = map(item)
            assertEquals(item.id, request.mediaId)
            assertEquals(item.sha256, request.revision)
            assertEquals(CacheMode.StreamOnly, request.cacheMode)
            assertEquals("https://s3.pinuyumayan.tw/__pinu_corpus_audio/v1/" + item.id + "/" + item.sha256 + ".wav", request.uri)
        }
    }
    @Test fun rejectsPublicApprovalAndMalformedIdentity() {
        assertThrows(IllegalArgumentException::class.java) { map(samples.first().copy(rightsState="approved")) }
        assertThrows(IllegalArgumentException::class.java) { map(samples.first().copy(id="../private")) }
        assertThrows(IllegalArgumentException::class.java) { map(samples.first().copy(waveform=listOf(2.0))) }
    }
    @Test fun rejectsOtherGenerationOrPublicScope() {
        assertThrows(IllegalArgumentException::class.java) {
            CorpusValidationMedia.toRequest(samples.first(),"1.0.0","old","validation")
        }
        assertThrows(IllegalArgumentException::class.java) {
            CorpusValidationMedia.toRequest(samples.first(),"1.0.0","rebuild-20261206-1820","public")
        }
    }
}
