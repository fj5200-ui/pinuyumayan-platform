package tw.pinuyumayan.learn

import tw.pinuyumayan.language.Dialect

/**
 * eng-08-04 課程引擎：課程／章節／逐句模型與續學位置狀態機。
 * V2.9 要求「保留學習位置」：逐句推進採高水位記錄，離開後可恢復到最遠已達位置。
 */
data class LessonSentence(
    val index: Int,
    val original: String,
    val standard: String,
    val phonetic: String?,
    val zh: String,
    val audioRef: String?,
) {
    init {
        require(index >= 0) { "sentence index must be non-negative" }
        require(standard.isNotEmpty() && standard.length <= 256) { "standard out of range" }
        require(zh.isNotEmpty() && zh.length <= 256) { "zh out of range" }
        require(audioRef == null || audioRef.length <= 512) { "audioRef out of range" }
    }
}

data class Lesson(
    val id: String,
    val chapterId: String,
    val title: String,
    val sentences: List<LessonSentence>,
) {
    init {
        require(id.isNotEmpty() && id.length <= 64) { "lesson id out of range" }
        require(title.isNotEmpty() && title.length <= 128) { "lesson title out of range" }
        require(sentences.isNotEmpty() && sentences.size <= 64) { "lesson sentences out of range" }
        require(sentences.withIndex().all { (i, s) -> s.index == i }) { "sentence indexes must be 0..n-1 in order" }
    }

    val totalSentences: Int get() = sentences.size
    fun sentenceAt(index: Int): LessonSentence = sentences[index]
}

data class Chapter(
    val id: String,
    val courseId: String,
    val title: String,
    val lessons: List<Lesson>,
) {
    init {
        require(id.isNotEmpty() && id.length <= 64) { "chapter id out of range" }
        require(title.isNotEmpty() && title.length <= 128) { "chapter title out of range" }
        require(lessons.isNotEmpty() && lessons.size <= 64) { "chapter lessons out of range" }
        require(lessons.all { it.chapterId == id }) { "lesson chapterId mismatch" }
    }
}

data class Course(
    val id: String,
    val title: String,
    val dialect: Dialect,
    val summary: String,
    val chapters: List<Chapter>,
) {
    init {
        require(id.isNotEmpty() && id.length <= 64) { "course id out of range" }
        require(title.isNotEmpty() && title.length <= 128) { "course title out of range" }
        require(summary.length <= 500) { "summary out of range" }
        require(chapters.isNotEmpty() && chapters.size <= 32) { "course chapters out of range" }
        require(chapters.all { it.courseId == id }) { "chapter courseId mismatch" }
    }

    val lessons: List<Lesson> get() = chapters.flatMap { it.lessons }
    fun lessonById(lessonId: String): Lesson? = lessons.firstOrNull { it.id == lessonId }
    fun indexOfLesson(lessonId: String): Int = lessons.indexOfFirst { it.id == lessonId }
}

/** 逐句位置狀態：NotStarted → InProgress → Completed。 */
enum class LessonPhase { NotStarted, InProgress, Completed }

/** 單課學習位置快照（高水位 sentenceIndex 供續學恢復）。 */
data class LessonPosition(
    val lessonId: String,
    val sentenceIndex: Int,
    val phase: LessonPhase,
    val updatedAtMs: Long,
) {
    init {
        require(sentenceIndex >= 0) { "sentenceIndex must be non-negative" }
        require(updatedAtMs >= 0) { "updatedAtMs must be non-negative" }
    }
}

/** eng-08-04 續學位置狀態機：記錄推進、恢復、完成與課程續學目標。 */
class CourseEngine {
    private val positions = LinkedHashMap<String, LessonPosition>()

    fun positionOf(lessonId: String): LessonPosition? = positions[lessonId]
    fun all(): List<LessonPosition> = positions.values.toList()

    /**
     * 推進到 sentenceIndex（高水位：回退瀏覽不會倒退續學位置）。
     * NotStarted → InProgress；最後一句 → Completed；不覆寫 Completed 課程位置。
     */
    fun advance(lesson: Lesson, sentenceIndex: Int, nowMs: Long): LessonPosition {
        require(sentenceIndex in 0 until lesson.totalSentences) { "sentenceIndex out of lesson range" }
        require(nowMs >= 0) { "nowMs must be non-negative" }
        val previous = positions[lesson.id]
        if (previous?.phase == LessonPhase.Completed) return previous
        val phase = if (sentenceIndex >= lesson.totalSentences - 1) LessonPhase.Completed else LessonPhase.InProgress
        val next = LessonPosition(
            lessonId = lesson.id,
            sentenceIndex = maxOf(sentenceIndex, previous?.sentenceIndex ?: 0),
            phase = phase,
            updatedAtMs = nowMs,
        )
        positions[lesson.id] = next
        return next
    }

    fun complete(lesson: Lesson, nowMs: Long): LessonPosition {
        require(nowMs >= 0) { "nowMs must be non-negative" }
        val previous = positions[lesson.id]
        val next = LessonPosition(
            lessonId = lesson.id,
            sentenceIndex = previous?.sentenceIndex ?: lesson.totalSentences - 1,
            phase = LessonPhase.Completed,
            updatedAtMs = nowMs,
        )
        positions[lesson.id] = next
        return next
    }

    /** 恢復位置：未開始 0；進行中回到高水位；已完成視為從頭複習（0）。 */
    fun resumeIndex(lesson: Lesson): Int {
        val p = positions[lesson.id] ?: return 0
        if (p.phase == LessonPhase.Completed) return 0
        return p.sentenceIndex.coerceAtMost(lesson.totalSentences - 1)
    }

    fun phaseOf(lesson: Lesson): LessonPhase = positions[lesson.id]?.phase ?: LessonPhase.NotStarted

    /** 課程續學目標：第一個未完成課程；全部完成則最後一課。 */
    fun continueLesson(course: Course): Lesson? {
        val lessons = course.lessons
        if (lessons.isEmpty()) return null
        return lessons.firstOrNull { phaseOf(it) != LessonPhase.Completed } ?: lessons.last()
    }

    fun completedCount(course: Course): Int = course.lessons.count { phaseOf(it) == LessonPhase.Completed }

    /** 0..100 課程完成率（無課程回 0）。 */
    fun progressPercent(course: Course): Int {
        val total = course.lessons.size
        if (total == 0) return 0
        return completedCount(course) * 100 / total
    }

    /** 循序解鎖：第 0 課恆解鎖；其餘需前一課 Completed。 */
    fun isUnlocked(course: Course, lesson: Lesson): Boolean {
        val index = course.indexOfLesson(lesson.id)
        require(index >= 0) { "lesson not in course" }
        if (index == 0) return true
        return phaseOf(course.lessons[index - 1]) == LessonPhase.Completed
    }

    /** 恢復（離線快照／同步合併後）整批位置；同 lessonId 保留較新或已完成者。 */
    fun restore(incoming: List<LessonPosition>, lessonsById: Map<String, Lesson>) {
        incoming.forEach { p ->
            require(p.lessonId in lessonsById) { "unknown lesson " + p.lessonId }
            val total = lessonsById[p.lessonId]!!.totalSentences
            require(p.sentenceIndex in 0 until total) { "sentenceIndex out of range for " + p.lessonId }
            val old = positions[p.lessonId]
            val keep = when {
                old == null -> p
                p.updatedAtMs > old.updatedAtMs -> p
                p.updatedAtMs == old.updatedAtMs && p.phase == LessonPhase.Completed && old.phase != LessonPhase.Completed -> p
                else -> old
            }
            positions[p.lessonId] = keep
        }
    }
}
