package tw.pinuyumayan.learn

import tw.pinuyumayan.language.Dialect
import java.util.Random

/** eng-08-04 練習引擎：聽音選詞、看詞選義、跟讀占位三題型，計分與 SM-2 簡化間隔複習。 */
enum class PracticeKind(val label: String) {
    ListenChooseWord("聽音選詞"),
    WordChooseMeaning("看詞選義"),
    SpeakRepeat("跟讀"),
}

/** 練習詞彙（與公開詞典 DictionaryWord 解耦，可由任意來源映射）。 */
data class PracticeVocab(
    val wordId: String,
    val dialect: Dialect,
    val standard: String,
    val phonetic: String?,
    val zh: List<String>,
    val audioRef: String?,
) {
    init {
        require(wordId.isNotEmpty() && wordId.length <= 64) { "wordId out of range" }
        require(standard.isNotEmpty() && standard.length <= 256) { "standard out of range" }
        require(zh.isNotEmpty() && zh.all { it.isNotEmpty() && it.length <= 256 }) { "zh out of range" }
    }
}

data class PracticeQuestion(
    val id: String,
    val kind: PracticeKind,
    val wordId: String,
    val dialect: Dialect,
    val prompt: String,
    val audioRef: String?,
    val options: List<String>,
    val answerIndex: Int,
) {
    init {
        require(id.isNotEmpty() && id.length <= 96) { "question id out of range" }
        require(prompt.isNotEmpty() && prompt.length <= 300) { "prompt out of range" }
        require(kind != PracticeKind.SpeakRepeat || options.isEmpty()) { "speak repeat takes no options" }
        require(kind == PracticeKind.SpeakRepeat || options.size in 2..6) { "options out of range" }
        require(kind == PracticeKind.SpeakRepeat || answerIndex in options.indices) { "answerIndex out of range" }
        require(kind == PracticeKind.SpeakRepeat || options.distinct().size == options.size) { "options must be distinct" }
    }

    fun isCorrect(choiceIndex: Int): Boolean = kind != PracticeKind.SpeakRepeat && choiceIndex == answerIndex
}

/** 計分結果：正確數、總數、正確率與是否通過（門檻 0.6，跟讀占位以自我評等計）。 */
data class PracticeScore(val correct: Int, val total: Int, val passed: Boolean) {
    val accuracy: Double get() = if (total == 0) 0.0 else correct.toDouble() / total
}

object PracticeEngine {
    const val PASS_THRESHOLD = 0.6
    private const val OPTION_COUNT = 4

    /**
     * 由詞彙表產生練習題（確定性：seed 固定即題組固定）。
     * 聽音選詞：以原音（audioRef）為提示；無音訊者改發音拼音提示。
     * 看詞選義：以族語詞為提示選中文。
     * 跟讀占位：無選項，錄音評等後由呼叫端給 quality。
     */
    fun buildQuestions(vocab: List<PracticeVocab>, seed: Long): List<PracticeQuestion> {
        require(vocab.size >= 2 && vocab.size <= 200) { "vocab out of range" }
        require(vocab.distinctBy { it.wordId }.size == vocab.size) { "duplicate wordId" }
        val rng = Random(seed)
        val questions = ArrayList<PracticeQuestion>()
        vocab.forEachIndexed { i, word ->
            val distractors = vocab.filter { it.wordId != word.wordId }.shuffled(rng)
            questions.add(listenQuestion("q-l$i", word, distractors, rng))
            questions.add(meaningQuestion("q-m$i", word, distractors, rng))
            questions.add(speakQuestion("q-s$i", word))
        }
        return questions
    }

    private fun listenQuestion(id: String, word: PracticeVocab, distractors: List<PracticeVocab>, rng: Random): PracticeQuestion {
        val wrong = distractors.filter { it.standard != word.standard }.take(OPTION_COUNT - 1).map { it.standard }
        val options = (wrong + word.standard).shuffled(rng)
        return PracticeQuestion(
            id = id,
            kind = PracticeKind.ListenChooseWord,
            wordId = word.wordId,
            dialect = word.dialect,
            prompt = word.audioRef ?: (word.phonetic ?: word.standard),
            audioRef = word.audioRef,
            options = options,
            answerIndex = options.indexOf(word.standard),
        )
    }

    private fun meaningQuestion(id: String, word: PracticeVocab, distractors: List<PracticeVocab>, rng: Random): PracticeQuestion {
        val answer = word.zh.first()
        val wrong = distractors.filter { it.zh.first() != answer }.take(OPTION_COUNT - 1).map { it.zh.first() }
        val options = (wrong + answer).shuffled(rng)
        return PracticeQuestion(
            id = id,
            kind = PracticeKind.WordChooseMeaning,
            wordId = word.wordId,
            dialect = word.dialect,
            prompt = word.phonetic ?: word.standard,
            audioRef = word.audioRef,
            options = options,
            answerIndex = options.indexOf(answer),
        )
    }

    private fun speakQuestion(id: String, word: PracticeVocab): PracticeQuestion = PracticeQuestion(
        id = id,
        kind = PracticeKind.SpeakRepeat,
        wordId = word.wordId,
        dialect = word.dialect,
        prompt = word.phonetic ?: word.standard,
        audioRef = word.audioRef,
        options = emptyList(),
        answerIndex = -1,
    )

    /** 計分：選擇題對錄 + 跟讀自我評等（quality>=3 視為通過該題）。 */
    fun score(results: List<Boolean>): PracticeScore {
        require(results.isNotEmpty() && results.size <= 600) { "results out of range" }
        val correct = results.count { it }
        return PracticeScore(correct, results.size, correct.toDouble() / results.size >= PASS_THRESHOLD)
    }

    /** 答題品質映射：答對 5、答錯 2（供 SM-2）。 */
    fun qualityFor(correct: Boolean): Int = if (correct) 5 else 2
}

/** SM-2 簡化間隔複習卡片。 */
data class ReviewCard(
    val wordId: String,
    val dialect: Dialect,
    val ease: Double = 2.5,
    val intervalDays: Int = 0,
    val repetitions: Int = 0,
    val lapses: Int = 0,
    val dueAtMs: Long = 0L,
) {
    init {
        require(wordId.isNotEmpty() && wordId.length <= 64) { "wordId out of range" }
        require(ease in Sm2.MIN_EASE..Sm2.MAX_EASE) { "ease out of range" }
        require(intervalDays >= 0 && intervalDays <= Sm2.MAX_INTERVAL_DAYS) { "interval out of range" }
        require(repetitions >= 0 && lapses >= 0) { "counts must be non-negative" }
        require(dueAtMs >= 0) { "dueAtMs must be non-negative" }
    }
}

/** eng-08-04 SM-2 簡化：q>=3 進階（1、6、interval*ease），q<3 重學（ lapses+1、interval 1 天）；ease 夾於 [1.3, 3.5]。 */
object Sm2 {
    const val MIN_EASE = 1.3
    const val MAX_EASE = 3.5
    const val MAX_INTERVAL_DAYS = 365
    private const val DAY_MS = 24L * 60 * 60 * 1000
    private const val RELEARN_DAYS = 1
    private const val SECOND_STEP_DAYS = 6

    fun isDue(card: ReviewCard, nowMs: Long): Boolean = card.dueAtMs <= nowMs

    fun review(card: ReviewCard, quality: Int, nowMs: Long): ReviewCard {
        require(quality in 0..5) { "quality out of range" }
        require(nowMs >= 0) { "nowMs must be non-negative" }
        val updatedEase = (card.ease + (0.1 - (5 - quality) * (0.08 + (5 - quality) * 0.02))).coerceIn(MIN_EASE, MAX_EASE)
        return if (quality < 3) {
            ReviewCard(
                wordId = card.wordId,
                dialect = card.dialect,
                ease = updatedEase,
                intervalDays = RELEARN_DAYS,
                repetitions = 0,
                lapses = card.lapses + 1,
                dueAtMs = nowMs + RELEARN_DAYS * DAY_MS,
            )
        } else {
            val nextRep = card.repetitions + 1
            val interval = when (nextRep) {
                1 -> RELEARN_DAYS
                2 -> SECOND_STEP_DAYS
                else -> maxOf(RELEARN_DAYS, (card.intervalDays * updatedEase).toInt().coerceAtMost(MAX_INTERVAL_DAYS))
            }
            ReviewCard(
                wordId = card.wordId,
                dialect = card.dialect,
                ease = updatedEase,
                intervalDays = interval,
                repetitions = nextRep,
                lapses = card.lapses,
                dueAtMs = nowMs + interval * DAY_MS,
            )
        }
    }
}
