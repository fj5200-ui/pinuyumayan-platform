package tw.pinuyumayan.learn

import org.junit.Assert.*
import org.junit.Test
import tw.pinuyumayan.language.Dialect
import java.util.Random

private fun vocab(id: String, standard: String, zh: List<String>, dialect: Dialect = Dialect.Nanwang, audio: String? = "audio/$id.wav") =
    PracticeVocab(id, dialect, standard, "ph-$id", zh, audio)

class PracticeEngineTest {
    private val words = listOf(
        vocab("w1", "kang", listOf("看")),
        vocab("w2", "semu", listOf("山")),
        vocab("w3", "vavuy", listOf("豬"), Dialect.Zhiben, null),
        vocab("w4", "talu", listOf("頭")),
    )

    @Test fun buildQuestionsDeterministicAndValid() {
        val a = PracticeEngine.buildQuestions(words, seed = 42)
        val b = PracticeEngine.buildQuestions(words, seed = 42)
        val c = PracticeEngine.buildQuestions(words, seed = 43)
        assertEquals(a, b)
        assertNotEquals(a, c)
        assertEquals(words.size * 3, a.size)
        assertTrue(a.all { it.dialect == words.firstOrNull { w -> w.wordId == it.wordId }!!.dialect })
        a.filter { it.kind == PracticeKind.ListenChooseWord }.forEach { q ->
            assertTrue(q.options.size >= 2 && q.answerIndex in q.options.indices)
            assertEquals(words.standardOf(q.wordId), q.options[q.answerIndex])
        }
        a.filter { it.kind == PracticeKind.WordChooseMeaning }.forEach { q ->
            assertEquals(words.meaningOf(q.wordId), q.options[q.answerIndex])
        }
        a.filter { it.kind == PracticeKind.SpeakRepeat }.forEach { q ->
            assertTrue(q.options.isEmpty())
            assertFalse(q.isCorrect(0))
        }
        try { PracticeEngine.buildQuestions(listOf(words[0]), 1); fail("single word accepted") } catch (e: IllegalArgumentException) {}
        try { PracticeEngine.buildQuestions(words + words[0].copy(wordId = "w1"), 1); fail("duplicate wordId accepted") } catch (e: IllegalArgumentException) {}
    }

    private fun List<PracticeVocab>.standardOf(id: String) = first { it.wordId == id }.standard
    private fun List<PracticeVocab>.meaningOf(id: String) = first { it.wordId == id }.zh.first()

    @Test fun listenQuestionFallsBackToPhoneticWhenNoAudio() {
        val noAudio = listOf(vocab("x1", "mudalre", listOf("道路"), audio = null), vocab("x2", "dare", listOf("石"), audio = null))
        val qs = PracticeEngine.buildQuestions(noAudio, 7).filter { it.kind == PracticeKind.ListenChooseWord }
        assertTrue(qs.all { it.audioRef == null })
        // 無音訊以拼音為提示
        assertTrue(qs.any { it.prompt.startsWith("ph-") })
    }

    @Test fun scoringThreshold() {
        val full = PracticeEngine.score(List(10) { true })
        assertEquals(10, full.correct)
        assertTrue(full.passed)
        val six = PracticeEngine.score(List(10) { it < 6 })
        assertTrue(six.passed)
        assertEquals(0.6, six.accuracy, 1e-9)
        val five = PracticeEngine.score(List(10) { it < 5 })
        assertFalse(five.passed)
        try { PracticeEngine.score(emptyList()); fail("empty accepted") } catch (e: IllegalArgumentException) {}
        assertEquals(5, PracticeEngine.qualityFor(true))
        assertEquals(2, PracticeEngine.qualityFor(false))
    }
}

class Sm2Test {
    private val clock = FakeClock()
    private val dayMs = 24L * 60 * 60 * 1000

    private fun newCard() = ReviewCard("w1", Dialect.Nanwang)

    @Test fun dueBoundary() {
        val card = newCard().copy(dueAtMs = clock.nowMs + dayMs)
        assertFalse(Sm2.isDue(card, clock.nowMs))
        assertTrue(Sm2.isDue(card, clock.nowMs + dayMs))
        assertTrue(Sm2.isDue(card, clock.nowMs + dayMs + 1))
    }

    @Test fun firstRepetitionStepsOneThenSix() {
        val c1 = Sm2.review(newCard(), 5, clock.nowMs)
        assertEquals(1, c1.intervalDays)
        assertEquals(1, c1.repetitions)
        assertEquals(0, c1.lapses)
        assertEquals(clock.nowMs + dayMs, c1.dueAtMs)
        val c2 = Sm2.review(c1, 4, c1.dueAtMs)
        assertEquals(6, c2.intervalDays)
        assertEquals(2, c2.repetitions)
    }

    @Test fun lapseResetsAndCounts() {
        val c1 = Sm2.review(newCard(), 5, clock.nowMs)
        val c2 = Sm2.review(c1, 5, c1.dueAtMs)
        val l1 = Sm2.review(c2, 2, c2.dueAtMs)
        assertEquals(0, l1.repetitions)
        assertEquals(1, l1.lapses)
        assertEquals(1, l1.intervalDays)
        val r1 = Sm2.review(l1, 5, l1.dueAtMs)
        assertEquals(1, r1.repetitions)
        assertEquals(1, l1.lapses)
    }

    @Test fun easeClampedAndIntervalGrows() {
        var card = newCard()
        // 連續滿分讓 ease 升至 3.5 上限
        repeat(12) {
            card = Sm2.review(card, 5, card.dueAtMs)
        }
        assertEquals(Sm2.MAX_EASE, card.ease, 1e-9)
        // 連續低分（但 >=3）讓 ease 降至 1.3 下限
        var low = newCard()
        repeat(12) { low = Sm2.review(low, 3, low.dueAtMs) }
        assertEquals(Sm2.MIN_EASE, low.ease, 1e-9)
        try { Sm2.review(newCard(), 6, clock.nowMs); fail("quality 6 accepted") } catch (e: IllegalArgumentException) {}
        try { Sm2.review(newCard(), -1, clock.nowMs); fail("negative quality accepted") } catch (e: IllegalArgumentException) {}
    }

    @Test fun intervalCapsAtMaxAndGrowsByEase() {
        var card = newCard()
        repeat(30) { card = Sm2.review(card, 5, card.dueAtMs) }
        assertTrue(card.intervalDays <= Sm2.MAX_INTERVAL_DAYS)
        assertTrue(card.intervalDays > 6)
        assertEquals(30, card.repetitions)
    }

    @Test fun cardInvariants() {
        try { ReviewCard("w", Dialect.Nanwang, ease = 1.0); fail("ease below min accepted") } catch (e: IllegalArgumentException) {}
        try { ReviewCard("w", Dialect.Nanwang, intervalDays = Sm2.MAX_INTERVAL_DAYS + 1); fail("interval over max accepted") } catch (e: IllegalArgumentException) {}
        assertTrue(newCard().dueAtMs == 0L)
    }

    @Test fun deterministicShuffleUsesSeedOnly() {
        val rng = Random(1)
        assertEquals(listOf(1, 2, 3).shuffled(rng), listOf(1, 2, 3).shuffled(Random(1)))
    }
}
