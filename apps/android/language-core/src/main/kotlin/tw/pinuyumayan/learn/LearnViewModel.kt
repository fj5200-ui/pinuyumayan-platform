package tw.pinuyumayan.learn

import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import tw.pinuyumayan.language.Dialect

/**
 * eng-08-04 學習接線：五入口導航（首頁／學習／社群／探索／我的）與 V2.9 app-* 路由的
 * ViewModel + UI 狀態。狀態 holders 為純 Kotlin（compose snapshot state），引擎皆可獨立單測。
 */

/** 五入口底部導航。 */
enum class LearnTab(val id: String, val label: String) {
    Home("home", "首頁"),
    Learn("learn", "學習"),
    Community("community", "社群"),
    Explore("explore", "探索"),
    Profile("profile", "我的"),
}

/** V2.9 學習 app-* 路由。 */
enum class LearnRoute(val id: String, val title: String) {
    Courses("app-courses", "課程清單"),
    Course("app-course", "課程詳細"),
    Lesson("app-lesson", "逐句課程"),
    Practice("app-practice", "自主練習"),
    Review("app-review", "學習複習"),
}

/** 路由狀態：目前所在路由與帶參（courseId／lessonId），返回即還原。 */
class LearnNavigator {
    var route by mutableStateOf(LearnRoute.Courses)
        private set
    var courseId by mutableStateOf<String?>(null)
        private set
    var lessonId by mutableStateOf<String?>(null)
        private set

    fun openCourses() {
        route = LearnRoute.Courses; courseId = null; lessonId = null
    }

    fun openCourse(id: String) {
        route = LearnRoute.Course; courseId = id; lessonId = null
    }

    fun openLesson(courseId: String, lessonId: String) {
        route = LearnRoute.Lesson; this.courseId = courseId; this.lessonId = lessonId
    }

    fun openPractice() {
        route = LearnRoute.Practice; lessonId = null
    }

    fun openReview() {
        route = LearnRoute.Review; lessonId = null
    }

    fun back(default: LearnRoute = LearnRoute.Courses) {
        when (route) {
            LearnRoute.Lesson -> openCourse(courseId ?: return)
            LearnRoute.Course, LearnRoute.Practice, LearnRoute.Review -> openCourses()
            LearnRoute.Courses -> openCourses().also { route = default }
        }
    }
}

/** app-courses 課程清單：課程進度與續學目標。 */
class CoursesViewModel(
    private val courses: List<Course>,
    private val engine: CourseEngine,
) {
    init {
        require(courses.isNotEmpty() && courses.size <= 50) { "courses out of range" }
        require(courses.distinctBy { it.id }.size == courses.size) { "duplicate course id" }
    }

    data class Row(val course: Course, val percent: Int, val continueLessonId: String?)

    val rows: List<Row>
        get() = courses.map { c -> Row(c, engine.progressPercent(c), engine.continueLesson(c)?.id) }

    val continueCourse: Course?
        get() = courses.firstOrNull { engine.progressPercent(it) < 100 }
}

/** app-course 課程詳細：章節與逐課狀態。 */
class CourseViewModel(
    val course: Course,
    private val engine: CourseEngine,
) {
    data class LessonRow(val lesson: Lesson, val phase: LessonPhase, val resumeIndex: Int, val unlocked: Boolean)

    val chapters: List<Pair<Chapter, List<LessonRow>>>
        get() = course.chapters.map { ch ->
            ch to ch.lessons.map { l ->
                LessonRow(l, engine.phaseOf(l), engine.resumeIndex(l), engine.isUnlocked(course, l))
            }
        }

    val percent: Int get() = engine.progressPercent(course)
    val continueLesson: Lesson? get() = engine.continueLesson(course)
    val isCompleted: Boolean get() = percent == 100
}

/** app-lesson 逐句課程：續學位置恢復、逐句推進、完成回報。 */
class LessonViewModel(
    val lesson: Lesson,
    private val engine: CourseEngine,
    onCompleted: () -> Unit,
) {
    /** 以引擎高水位恢復「保留學習位置」。 */
    var index by mutableStateOf(engine.resumeIndex(lesson))
        private set
    var finished by mutableStateOf(engine.phaseOf(lesson) == LessonPhase.Completed)
        private set
    private val onCompleted = onCompleted

    val current: LessonSentence get() = lesson.sentenceAt(index)
    val isLast: Boolean get() = index == lesson.totalSentences - 1
    val audioRef: String? get() = current.audioRef

    fun next(nowMs: Long) {
        if (finished) return
        val pos = engine.advance(lesson, index, nowMs)
        if (pos.phase == LessonPhase.Completed) {
            finished = true
            onCompleted()
        } else if (index < lesson.totalSentences - 1) {
            index += 1
        }
    }

    fun previous() {
        if (index > 0) index -= 1
    }

    fun jumpTo(i: Int, nowMs: Long) {
        require(i in 0 until lesson.totalSentences) { "index out of range" }
        index = i
        engine.advance(lesson, i, nowMs)
    }
}

/** 複習卡片儲存（練習與複習共用，SM-2 狀態）。 */
class ReviewCardStore(initial: List<ReviewCard> = emptyList()) {
    private val byWord = LinkedHashMap<String, ReviewCard>()
    var version by mutableStateOf(0)
        private set

    init {
        initial.forEach { upsert(it) }
    }

    fun upsert(card: ReviewCard) {
        byWord[card.wordId] = card
        version += 1
    }

    fun cardOf(wordId: String): ReviewCard? = byWord[wordId]
    fun all(): List<ReviewCard> = byWord.values.toList()
}

/** app-practice 自主練習：題組、作答、計分與卡片更新。 */
class PracticeViewModel(
    private val vocab: List<PracticeVocab>,
    private val store: ReviewCardStore,
    seed: Long = 42L,
) {
    val questions: List<PracticeQuestion> = PracticeEngine.buildQuestions(vocab, seed)
    var index by mutableStateOf(0)
        private set
    var correctCount by mutableStateOf(0)
        private set
    var answered by mutableStateOf(false)
        private set
    var finished by mutableStateOf(false)
        private set
    var score by mutableStateOf<PracticeScore?>(null)
        private set

    val current: PracticeQuestion get() = questions[index]
    val progressIndex: Int get() = index + 1

    /** 作答選擇題；回傳是否答對。 */
    fun answer(choiceIndex: Int, nowMs: Long): Boolean {
        check(!answered && !finished) { "question already answered" }
        require(choiceIndex in current.options.indices) { "choice out of range" }
        return submit(current.isCorrect(choiceIndex), nowMs)
    }

    /** 跟讀占位題：由錄音預覽自我評等（quality 0..5）。 */
    fun rateSelfAssessment(quality: Int, nowMs: Long): Boolean {
        check(!answered && !finished) { "question already answered" }
        require(quality in 0..5) { "quality out of range" }
        return submit(quality >= 3, nowMs)
    }

    private fun submit(correct: Boolean, nowMs: Long): Boolean {
        if (correct) correctCount += 1
        answered = true
        val card = store.cardOf(current.wordId) ?: ReviewCard(current.wordId, current.dialect)
        store.upsert(Sm2.review(card, PracticeEngine.qualityFor(correct), nowMs))
        return correct
    }

    fun next() {
        check(answered) { "answer before next" }
        if (index >= questions.size - 1) {
            finished = true
            score = PracticeEngine.score(List(questions.size) { it < correctCount })
        } else {
            index += 1
            answered = false
        }
    }
}

/** app-review 學習複習：到期排序、每日上限、方言篩選，作答即 SM-2 更新。 */
class ReviewViewModel(
    private val store: ReviewCardStore,
    allowedDialects: Set<Dialect>? = null,
    private val dailyCap: Int = ReviewScheduler.DEFAULT_DAILY_CAP,
) {
    private val ledger = DailyLedger(dailyCap)
    private val allowedDialects = allowedDialects

    var dayKey by mutableStateOf(0L)
        private set
    var plan by mutableStateOf(ReviewScheduler.DayPlan(due = emptyList<ReviewCard>(), deferred = emptyList<ReviewCard>(), dailyCap = dailyCap, remaining = 0))
        private set
    var index by mutableStateOf(0)
        private set
    var finished by mutableStateOf(false)
        private set
    var answered by mutableStateOf(false)
        private set
    var correctCount by mutableStateOf(0)
        private set

    val currentCard: ReviewCard? get() = plan.due.getOrNull(index)
    val remainingToday: Int get() = ledger.remaining(dayKey)
    val studiedToday: Int get() = ledger.studiedOn(dayKey)

    fun refresh(nowMs: Long) {
        dayKey = ReviewScheduler.dayKeyOf(nowMs)
        plan = ReviewScheduler.plan(store.all(), nowMs, dailyCap, allowedDialects, ledger.studiedOn(dayKey))
        if (plan.due.isEmpty()) finished = true
    }

    /** 選擇題作答（複習卡以看詞選義呈現，選項由 UI 層提供，對錯由 UI 帶入）。 */
    fun submitResult(correct: Boolean, nowMs: Long): Boolean {
        check(!answered) { "card already answered" }
        val card = currentCard ?: return false
        if (correct) correctCount += 1
        answered = true
        store.upsert(Sm2.review(card, PracticeEngine.qualityFor(correct), nowMs))
        return correct
    }

    fun next(nowMs: Long) {
        check(answered) { "answer before next" }
        ledger.record(dayKey, 1)
        answered = false
        if (index >= plan.due.size - 1 || ledger.remaining(dayKey) == 0) {
            finished = true
        } else {
            index += 1
        }
    }

    fun dueCountByDialect(nowMs: Long): Map<Dialect, Int> = ReviewScheduler.dueCountByDialect(store.all(), nowMs)
}

/** 記住導航器（Compose 便利封裝）。 */
@Composable
fun rememberLearnNavigator(): LearnNavigator = remember { LearnNavigator() }
