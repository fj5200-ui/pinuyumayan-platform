package tw.pinuyumayan.learn

import org.junit.Assert.*
import org.junit.Test
import tw.pinuyumayan.language.Dialect

/** 假時鐘：手動推進，避免依賴系統時間。 */
class FakeClock(var nowMs: Long = 1_700_000_000_000L) {
    fun tick(ms: Long) {
        nowMs += ms
        require(nowMs >= 0)
    }
}

private fun sentence(i: Int) = LessonSentence(i, "orig-$i", "senti-$i", if (i % 2 == 0) "ph-$i" else null, "義-$i", if (i == 0) "audio/0.wav" else null)

private fun lesson(id: String, chapterId: String, n: Int = 3) =
    Lesson(id, chapterId, "課 $id", (0 until n).map { sentence(it) })

private fun course(id: String, dialect: Dialect = Dialect.Nanwang, chapterCount: Int = 2, lessonsPerChapter: Int = 2, nSentences: Int = 3): Course {
    val chapters = (0 until chapterCount).map { c ->
        val cid = "$id-c$c"
        Chapter(cid, id, "章 $c", (0 until lessonsPerChapter).map { l -> lesson("$id-c${c}l$l", cid, nSentences) })
    }
    return Course(id, "課程 $id", dialect, "摘要", chapters)
}

class CourseEngineTest {
    private val clock = FakeClock()

    @Test fun modelsValidateInvariants() {
        val c = course("k1")
        assertEquals(4, c.lessons.size)
        assertEquals("k1-c0l0", c.lessons[0].id)
        assertEquals(3, c.lessons[0].totalSentences)
        assertNotNull(c.lessonById("k1-c1l1"))
        assertNull(c.lessonById("missing"))
        try { Lesson("", "ch", "t", listOf(sentence(0))); fail("empty id accepted") } catch (e: IllegalArgumentException) {}
        try { Lesson("l", "ch", "t", emptyList()); fail("empty sentences accepted") } catch (e: IllegalArgumentException) {}
        try { Lesson("l", "ch", "t", listOf(sentence(0), sentence(0))); fail("duplicate index accepted") } catch (e: IllegalArgumentException) {}
        try { Chapter("ch", "k", "t", listOf(lesson("l", "other"))); fail("chapter mismatch accepted") } catch (e: IllegalArgumentException) {}
        try { course("x").copy(summary = "s".repeat(501)); fail("long summary accepted") } catch (e: IllegalArgumentException) {}
    }

    @Test fun advanceStateMachineHighWater() {
        val engine = CourseEngine()
        val lesson = lesson("l1", "ch", 3)
        assertEquals(LessonPhase.NotStarted, engine.phaseOf(lesson))
        assertEquals(0, engine.resumeIndex(lesson))
        engine.advance(lesson, 0, clock.nowMs)
        assertEquals(LessonPhase.InProgress, engine.phaseOf(lesson))
        assertEquals(0, engine.resumeIndex(lesson))
        clock.tick(10)
        engine.advance(lesson, 2, clock.nowMs)
        assertEquals(LessonPhase.Completed, engine.phaseOf(lesson))
        clock.tick(10)
        // 高水位：回頭看第 0 句不會倒退，也不覆寫 Completed
        engine.advance(lesson, 0, clock.nowMs)
        val p = engine.positionOf("l1")!!
        assertEquals(LessonPhase.Completed, p.phase)
        assertEquals(2, p.sentenceIndex)
        try { engine.advance(lesson, 3, clock.nowMs); fail("out of range index accepted") } catch (e: IllegalArgumentException) {}
        try { engine.advance(lesson, -1, clock.nowMs); fail("negative index accepted") } catch (e: IllegalArgumentException) {}
    }

    @Test fun resumePositionRestoredAcrossReopen() {
        // 模擬 App 重啟：位置由快照 restore 後恢復續學
        val snapshot = listOf(LessonPosition("l1", 1, LessonPhase.InProgress, 5_000))
        val lesson = lesson("l1", "ch", 3)
        val engine = CourseEngine()
        engine.restore(snapshot, mapOf("l1" to lesson))
        assertEquals(1, engine.resumeIndex(lesson))
        assertEquals(LessonPhase.InProgress, engine.phaseOf(lesson))
        clock.tick(5)
        engine.advance(lesson, 2, clock.nowMs)
        assertEquals(LessonPhase.Completed, engine.phaseOf(lesson))
        // 已完成從頭複習
        assertEquals(0, engine.resumeIndex(lesson))
    }

    @Test fun restoreKeepsNewerOrCompletedWinner() {
        val lesson = lesson("l1", "ch", 3)
        val engine = CourseEngine()
        engine.restore(listOf(LessonPosition("l1", 2, LessonPhase.InProgress, 9_000)), mapOf("l1" to lesson))
        engine.restore(listOf(LessonPosition("l1", 1, LessonPhase.InProgress, 8_000)), mapOf("l1" to lesson))
        assertEquals(2, engine.positionOf("l1")!!.sentenceIndex)
        // 平手時 Completed 勝
        engine.restore(listOf(LessonPosition("l1", 2, LessonPhase.Completed, 9_000)), mapOf("l1" to lesson))
        assertEquals(LessonPhase.Completed, engine.positionOf("l1")!!.phase)
        try { engine.restore(listOf(LessonPosition("ghost", 0, LessonPhase.InProgress, 1_000)), mapOf("l1" to lesson)); fail("unknown lesson accepted") } catch (e: IllegalArgumentException) {}
        try { engine.restore(listOf(LessonPosition("l1", 5, LessonPhase.InProgress, 1_000)), mapOf("l1" to lesson)); fail("out of range index accepted") } catch (e: IllegalArgumentException) {}
    }

    @Test fun continueLessonProgressAndUnlock() {
        val engine = CourseEngine()
        val c = course("k1", chapterCount = 2, lessonsPerChapter = 2)
        assertEquals("k1-c0l0", engine.continueLesson(c)!!.id)
        assertFalse(engine.isUnlocked(c, c.lessons[1]))
        clock.tick(10)
        engine.complete(c.lessons[0], clock.nowMs)
        assertEquals("k1-c0l1", engine.continueLesson(c)!!.id)
        assertEquals(1, engine.completedCount(c))
        assertEquals(25, engine.progressPercent(c))
        assertTrue(engine.isUnlocked(c, c.lessons[1]))
        assertTrue(engine.isUnlocked(c, c.lessons[0]))
        engine.complete(c.lessons[1], clock.nowMs)
        assertTrue(engine.isUnlocked(c, c.lessons[2]))
        engine.complete(c.lessons[2], clock.nowMs)
        engine.complete(c.lessons[3], clock.nowMs)
        assertEquals("k1-c1l1", engine.continueLesson(c)!!.id)
        assertEquals(100, engine.progressPercent(c))
    }

    @Test fun completeMarksAllSentencesAndKeepsFurthest() {
        val engine = CourseEngine()
        val lesson = lesson("l1", "ch", 3)
        engine.advance(lesson, 1, clock.nowMs)
        clock.tick(10)
        engine.complete(lesson, clock.nowMs)
        val p = engine.positionOf("l1")!!
        assertEquals(LessonPhase.Completed, p.phase)
        assertEquals(1, p.sentenceIndex)
    }
}
