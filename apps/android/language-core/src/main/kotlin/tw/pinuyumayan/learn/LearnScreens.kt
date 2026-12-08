package tw.pinuyumayan.learn

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import java.util.Random
import tw.pinuyumayan.language.Dialect
import tw.pinuyumayan.pds.LocalPds
import tw.pinuyumayan.pds.PdsButton
import tw.pinuyumayan.pds.PdsButtonKind
import tw.pinuyumayan.pds.PdsCard
import tw.pinuyumayan.pds.PdsStatus
import tw.pinuyumayan.pds.PdsTabs
import tw.pinuyumayan.pds.PdsTopBar

/**
 * eng-08-04 Compose 接線（最小可用）：五入口導航（首頁／學習／社群／探索／我的），
 * 忠實 V2.9 app-courses／app-course／app-lesson／app-practice／app-review 路由。
 */
private fun nowMs(): Long = System.currentTimeMillis()

@Composable
fun LearnHost(
    courses: List<Course>,
    vocab: List<PracticeVocab>,
    initialCards: List<ReviewCard> = emptyList(),
    modifier: Modifier = Modifier,
    onCommunityTap: () -> Unit = {},
) {
    val nav = rememberLearnNavigator()
    val engine = remember { CourseEngine() }
    val store = remember(initialCards) { ReviewCardStore(initialCards) }
    var tabId by rememberSaveable { mutableStateOf(LearnTab.Learn.id) }

    BackHandler(enabled = tabId == LearnTab.Learn.id && nav.route != LearnRoute.Courses) { nav.back() }

    Column(modifier.fillMaxSize()) {
        Box(Modifier.weight(1f)) {
            if (tabId == LearnTab.Learn.id) {
                when (nav.route) {
                    LearnRoute.Courses -> CoursesScreen(engine, courses, nav)
                    LearnRoute.Course -> {
                        val course = courses.firstOrNull { it.id == nav.courseId }
                        if (course == null) nav.openCourses() else CourseScreen(engine, course, nav)
                    }
                    LearnRoute.Lesson -> {
                        val course = courses.firstOrNull { it.id == nav.courseId }
                        val lesson = course?.lessonById(nav.lessonId ?: "")
                        if (lesson == null) nav.openCourses() else LessonScreen(engine, lesson, nav)
                    }
                    LearnRoute.Practice -> PracticeScreen(vocab, store, nav)
                    LearnRoute.Review -> ReviewScreen(vocab, store, nav)
                }
            } else {
                val label = LearnTab.entries.first { it.id == tabId }.label
                PdsStatus("$label（本衝刺範圍為學習入口）", "學習功能請切換到「學習」。")
            }
        }
        PdsTabs(
            labels = LearnTab.entries.map { it.label },
            selected = LearnTab.entries.indexOfFirst { it.id == tabId },
            onSelect = { i ->
                tabId = LearnTab.entries[i].id
                if (LearnTab.entries[i] == LearnTab.Community) onCommunityTap()
            },
        )
    }
}

@Composable
private fun CoursesScreen(engine: CourseEngine, courses: List<Course>, nav: LearnNavigator) {
    val vm = remember(engine, courses) { CoursesViewModel(courses, engine) }
    LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        item {
            PdsTopBar("課程清單")
            Text("app-courses · 方言、課程與續學位置一覽", color = LocalPds.current.muted)
        }
        val continueRow = vm.continueCourse?.let { c -> vm.rows.first { it.course.id == c.id } }
        if (continueRow != null && continueRow.percent > 0) {
            item {
                PdsStatus(
                    "續學：${continueRow.course.title}",
                    "保留學習位置：${continueRow.percent}% 完成，將從上次逐句位置恢復。",
                    actionLabel = "繼續學習",
                    onAction = { nav.openCourse(continueRow.course.id) },
                )
            }
        }
        items(vm.rows, key = { it.course.id }) { row ->
            PdsCard {
                Text(row.course.title, style = MaterialTheme.typography.titleMedium)
                Text("${row.course.dialect.label}方言 · ${row.course.summary}", color = LocalPds.current.muted)
                Text("完成率 ${row.percent}% · 續學位置：${row.continueLessonId ?: "未開始"}", color = LocalPds.current.muted)
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    PdsButton("課程詳細", { nav.openCourse(row.course.id) }, kind = PdsButtonKind.Primary)
                    PdsButton("自主練習", { nav.openPractice() }, kind = PdsButtonKind.Outline)
                    PdsButton("學習複習", { nav.openReview() }, kind = PdsButtonKind.Outline)
                }
            }
        }
    }
}

@Composable
private fun CourseScreen(engine: CourseEngine, course: Course, nav: LearnNavigator) {
    val vm = remember(engine, course) { CourseViewModel(course, engine) }
    LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        item {
            PdsTopBar("課程詳細", navigation = { PdsButton("返回", { nav.openCourses() }, kind = PdsButtonKind.Secondary) })
            Text("app-course · ${course.dialect.label}方言 · 完成 ${vm.percent}%", color = LocalPds.current.muted)
        }
        vm.continueLesson?.let { cont ->
            item {
                PdsStatus(
                    "續學：${cont.title}",
                    "從第 ${engine.resumeIndex(cont) + 1} 句恢復（保留學習位置）。",
                    actionLabel = "前往逐句",
                    onAction = { nav.openLesson(course.id, cont.id) },
                )
            }
        }
        vm.chapters.forEach { (chapter, rows) ->
            item { Text(chapter.title, style = MaterialTheme.typography.titleMedium) }
            items(rows, key = { it.lesson.id }) { row ->
                PdsCard {
                    Text(row.lesson.title)
                    Text(
                        "${row.lesson.totalSentences} 句 · " + when (row.phase) {
                            LessonPhase.NotStarted -> "未開始"
                            LessonPhase.InProgress -> "進行中，第 ${row.resumeIndex + 1} 句"
                            LessonPhase.Completed -> "已完成"
                        } + if (row.unlocked) "" else " · 需完成前一課",
                        color = LocalPds.current.muted,
                    )
                    if (row.unlocked) {
                        PdsButton(
                            when (row.phase) {
                                LessonPhase.NotStarted -> "開始課程"
                                LessonPhase.InProgress -> "繼續（第 ${row.resumeIndex + 1} 句）"
                                LessonPhase.Completed -> "重新複習"
                            },
                            { nav.openLesson(course.id, row.lesson.id) },
                            kind = PdsButtonKind.Primary,
                        )
                    }
                }
            }
        }
    }
}

@Composable
private fun LessonScreen(engine: CourseEngine, lesson: Lesson, nav: LearnNavigator) {
    val courseId = nav.courseId ?: return
    val vm = remember(engine, lesson) { LessonViewModel(lesson, engine) { nav.openCourse(courseId) } }
    val sentence = vm.current
    Column(Modifier.fillMaxSize().padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        PdsTopBar("逐句課程", navigation = { PdsButton("返回", { nav.back() }, kind = PdsButtonKind.Secondary) })
        Text("app-lesson · 第 ${vm.index + 1}／${lesson.totalSentences} 句 · 位置已保留", color = LocalPds.current.muted)
        PdsCard {
            Text(sentence.original, style = MaterialTheme.typography.titleLarge)
            Text(sentence.standard, style = MaterialTheme.typography.titleMedium)
            sentence.phonetic?.let { Text("拼音：$it", color = LocalPds.current.muted) }
            Text("中文：${sentence.zh}")
            Text(
                if (sentence.audioRef == null) "原音：無音訊索引" else "原音播放（占位）：${sentence.audioRef}",
                color = LocalPds.current.muted,
            )
        }
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
            PdsButton("上一句", { vm.previous() }, enabled = vm.index > 0, kind = PdsButtonKind.Secondary)
            PdsButton(
                if (vm.isLast) "完成課程" else "下一句",
                {
                    vm.next(nowMs())
                    if (vm.finished) nav.openCourse(courseId)
                },
                kind = PdsButtonKind.Primary,
            )
        }
        Text("逐句跳轉：", color = LocalPds.current.muted)
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            (0 until lesson.totalSentences).forEach { i ->
                PdsButton("${i + 1}", { vm.jumpTo(i, nowMs()) }, kind = if (i == vm.index) PdsButtonKind.Primary else PdsButtonKind.Outline)
            }
        }
    }
}

@Composable
private fun PracticeScreen(vocab: List<PracticeVocab>, store: ReviewCardStore, nav: LearnNavigator) {
    val vm = remember(vocab, store) { PracticeViewModel(vocab, store) }
    Column(Modifier.fillMaxSize().padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        PdsTopBar("自主練習", navigation = { PdsButton("返回", { nav.openCourses() }, kind = PdsButtonKind.Secondary) })
        Text("app-practice · 聽音選詞／看詞選義／跟讀", color = LocalPds.current.muted)
        if (vm.finished) {
            val s = vm.score
            PdsStatus(
                "練習完成",
                "正確 ${s?.correct ?: 0}／${s?.total ?: 0}（${if (s?.passed == true) "通過" else "未通過"}）；答題已進入複習排程。",
                actionLabel = "回到課程清單",
                onAction = { nav.openCourses() },
            )
            return@Column
        }
        val q = vm.current
        Text("第 ${vm.progressIndex}／${vm.questions.size} 題 · ${q.kind.label} · 已對 ${vm.correctCount} 題")
        PdsCard {
            Text(q.prompt, style = MaterialTheme.typography.titleLarge)
            q.audioRef?.let { Text("原音（占位）：$it", color = LocalPds.current.muted) }
            when (q.kind) {
                PracticeKind.SpeakRepeat -> Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    PdsButton("讀得好", { vm.rateSelfAssessment(5, nowMs()) }, enabled = !vm.answered, kind = PdsButtonKind.Primary)
                    PdsButton("普通", { vm.rateSelfAssessment(3, nowMs()) }, enabled = !vm.answered, kind = PdsButtonKind.Secondary)
                    PdsButton("再練習", { vm.rateSelfAssessment(1, nowMs()) }, enabled = !vm.answered, kind = PdsButtonKind.Outline)
                }
                else -> Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    q.options.forEachIndexed { i, option ->
                        PdsButton(option, { vm.answer(i, nowMs()) }, enabled = !vm.answered, kind = PdsButtonKind.Outline)
                    }
                }
            }
            if (vm.answered) {
                Text("已作答", color = LocalPds.current.muted)
                PdsButton(
                    if (vm.progressIndex == vm.questions.size) "查看結果" else "下一題",
                    { vm.next() },
                    kind = PdsButtonKind.Primary,
                )
            }
        }
    }
}

@Composable
private fun ReviewScreen(vocab: List<PracticeVocab>, store: ReviewCardStore, nav: LearnNavigator) {
    val vm = remember(store) { ReviewViewModel(store).apply { refresh(nowMs()) } }
    val byWord = remember(vocab) { vocab.associateBy { it.wordId } }
    Column(Modifier.fillMaxSize().padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        PdsTopBar("學習複習", navigation = { PdsButton("返回", { nav.openCourses() }, kind = PdsButtonKind.Secondary) })
        Text("app-review · 今日 ${vm.plan.due.size} 張到期 · 已複習 ${vm.studiedToday}／上限 ${vm.plan.dailyCap}", color = LocalPds.current.muted)
        val counts = vm.dueCountByDialect(nowMs())
        Text(
            "到期分布：" + Dialect.entries.joinToString("、") { "${it.label} ${counts[it] ?: 0}" },
            color = LocalPds.current.muted,
        )
        if (vm.finished || vm.currentCard == null) {
            PdsStatus(
                "今日複習完成",
                if (vm.plan.deferred.isEmpty()) "沒有順延卡片。" else "順延 ${vm.plan.deferred.size} 張至下次配額。",
                actionLabel = "回到課程清單",
                onAction = { nav.openCourses() },
            )
            return@Column
        }
        val card = vm.currentCard!!
        val word = byWord[card.wordId]
        if (word == null) {
            PdsCard {
                Text(card.wordId, style = MaterialTheme.typography.titleMedium)
                Text("詞彙資料不在本機詞庫中，僅更新排程。", color = LocalPds.current.muted)
                PdsButton("下一張", { vm.submitResult(false, nowMs()); vm.next(nowMs()) }, kind = PdsButtonKind.Secondary)
            }
            return@Column
        }
        val answer = word.zh.first()
        val options = remember(card.wordId, store.version) { reviewOptions(word, vocab) }
        PdsCard {
            Text("${word.standard}（${word.dialect.label}方言）", style = MaterialTheme.typography.titleLarge)
            word.phonetic?.let { Text("拼音：$it", color = LocalPds.current.muted) }
            Text("看詞選義：", color = LocalPds.current.muted)
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                options.forEach { option ->
                    PdsButton(option, { vm.submitResult(option == answer, nowMs()) }, enabled = !vm.answered, kind = PdsButtonKind.Outline)
                }
            }
            if (vm.answered) {
                Text("正確答案：$answer", color = LocalPds.current.muted)
                PdsButton("下一張", { vm.next(nowMs()) }, kind = PdsButtonKind.Primary)
            }
        }
        Text("SM-2：間隔 ${card.intervalDays} 天 · ease %.2f · 遺忘 ${card.lapses} 次".format(card.ease), color = LocalPds.current.muted)
    }
}

/** 看詞選義選項：正確義 + 3 個干擾義（以 wordId 決定性洗牌）。 */
internal fun reviewOptions(word: PracticeVocab, vocab: List<PracticeVocab>): List<String> {
    val answer = word.zh.first()
    val wrong = vocab.filter { it.wordId != word.wordId && it.zh.first() != answer }
        .map { it.zh.first() }.distinct().take(3)
    return (wrong + answer).shuffled(Random(word.wordId.hashCode().toLong()))
}
