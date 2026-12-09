package tw.pinuyumayan.app

import org.junit.Test
import org.junit.Assert.*

/**
 * V3.2 Batch 2 AND-01: save/restore round-trips for the added 族語學習 routes
 * (app-learn / app-courses / app-course / app-lesson / app-practice / app-review)
 * and for the HostBackStack, including a deep lesson route and back-stack order.
 * Pure JVM tests: HostNavigation has no Android dependency.
 */
class HostNavigationTest {
    private val hash = "a".repeat(64)

    @Test fun learnRoutesWithoutArgsRoundTrip() {
        listOf(HostRoute.Learn, HostRoute.Courses, HostRoute.Practice, HostRoute.Review).forEach { route ->
            val dest = HostDestination(route)
            assertEquals(dest, HostDestination.restore(dest.savedValue()))
        }
    }

    @Test fun courseRouteRoundTripsWithPublicKey() {
        val dest = HostDestination(HostRoute.Course, detailId = "k1")
        val restored = HostDestination.restore(dest.savedValue())
        assertEquals(dest, restored)
        assertEquals("k1", restored.courseId)
        assertNull(restored.lessonId)
        assertNull(restored.wordId)
    }

    @Test fun lessonDeepRouteRoundTripsWithCourseAndLessonKeys() {
        val dest = HostDestination(HostRoute.Lesson, detailId = "k1/k1-c0l0")
        val restored = HostDestination.restore(dest.savedValue())
        assertEquals(dest, restored)
        assertEquals("k1", restored.courseId)
        assertEquals("k1-c0l0", restored.lessonId)
    }

    @Test fun maxLengthLessonArgRoundTrips() {
        val dest = HostDestination(HostRoute.Lesson, detailId = "k".repeat(64) + "/" + "l".repeat(64))
        val restored = HostDestination.restore(dest.savedValue())
        assertEquals(dest, restored)
        assertEquals("k".repeat(64), restored.courseId)
        assertEquals("l".repeat(64), restored.lessonId)
    }

    @Test fun invalidDetailArgsFallBackToSearch() {
        listOf("app-course:BAD KEY", "app-course:", "app-course:k1/l2", "app-lesson:k1",
            "app-lesson:K1/l2", "app-lesson:" + "k".repeat(65) + "/l1",
            "app-course:" + "k".repeat(65), "app-search:extra",
            "app-messages:secret", "app-learn:x").forEach {
            assertEquals(it, HostRoute.Search, HostDestination.restore(it).route)
        }
    }

    @Test fun detailArgsRejectedForWrongRoute() {
        assertThrows(IllegalArgumentException::class.java) { HostDestination(HostRoute.Search, detailId = "k1") }
        assertThrows(IllegalArgumentException::class.java) { HostDestination(HostRoute.Dictionary, detailId = "k1") }
        assertThrows(IllegalArgumentException::class.java) { HostDestination(HostRoute.Course, detailId = "k1/l2") }
        assertThrows(IllegalArgumentException::class.java) { HostDestination(HostRoute.Lesson, detailId = "k1") }
        assertThrows(IllegalArgumentException::class.java) { HostDestination(HostRoute.Course, wordId = hash) }
    }

    @Test fun dictionaryWordRoundTripStillHolds() {
        val dest = HostDestination(HostRoute.Dictionary, hash)
        val restored = HostDestination.restore(dest.savedValue())
        assertEquals(dest, restored)
        assertEquals(hash, restored.wordId)
    }

    @Test fun backStackRoundTripPreservesOrderAndDeepRoute() {
        val stack = HostBackStack()
        assertTrue(stack.push(HostDestination(HostRoute.Courses)))
        assertTrue(stack.push(HostDestination(HostRoute.Course, detailId = "k1")))
        assertTrue(stack.push(HostDestination(HostRoute.Lesson, detailId = "k1/k1-c0l0")))
        assertEquals(4, stack.size)
        val restored = HostBackStack.restore(stack.savedValue())
        assertEquals(stack.toList(), restored.toList())
        assertEquals(HostRoute.Lesson, restored.current.route)
        assertEquals("k1", restored.current.courseId)
        assertEquals("k1-c0l0", restored.current.lessonId)
    }

    @Test fun backStackPopsInReverseOrderAndKeepsRoot() {
        val stack = HostBackStack()
        stack.push(HostDestination(HostRoute.Learn))
        stack.push(HostDestination(HostRoute.Courses))
        assertTrue(stack.pop())
        assertEquals(HostRoute.Learn, stack.current.route)
        assertTrue(stack.pop())
        assertEquals(HostRoute.Search, stack.current.route)
        assertFalse(stack.pop())
        assertEquals(1, stack.size)
    }

    @Test fun backStackPushIgnoresDuplicateTop() {
        val stack = HostBackStack()
        assertFalse(stack.push(HostDestination(HostRoute.Search)))
        assertEquals(1, stack.size)
    }

    @Test fun backStackRestoreDropsCorruptEntriesAndKeepsValidOrder() {
        val restored = HostBackStack.restore("app-search|bogus|app-courses|app-deep-link|app-course:k1")
        assertEquals(
            listOf(
                HostDestination(HostRoute.Search),
                HostDestination(HostRoute.Courses),
                HostDestination(HostRoute.Course, detailId = "k1"),
            ),
            restored.toList(),
        )
    }

    @Test fun backStackRestoreOfEmptyOrNullIsRootOnly() {
        assertEquals(listOf(HostDestination(HostRoute.Search)), HostBackStack.restore(null).toList())
        assertEquals(listOf(HostDestination(HostRoute.Search)), HostBackStack.restore("").toList())
        assertEquals(listOf(HostDestination(HostRoute.Search)), HostBackStack.restore("bogus").toList())
        assertEquals(listOf(HostDestination(HostRoute.Search)), HostBackStack.restore("app-deep-link").toList())
    }

    @Test fun backStackCapsAtThirtyTwoEntries() {
        val stack = HostBackStack()
        repeat(40) {
            stack.push(HostDestination(HostRoute.Courses))
            stack.push(HostDestination(HostRoute.Learn))
        }
        assertEquals(HostBackStack.MAX_ENTRIES, stack.size)
        assertEquals(HostRoute.Learn, stack.current.route)
    }
    @Test fun transientRouteNeverSavedAndOversizedInputRejected() {
        val stack = HostBackStack()
        stack.push(HostDestination(HostRoute.UnavailableLink))
        assertEquals("app-search", stack.savedValue())
        assertEquals(HostRoute.Search, HostBackStack.restore("x".repeat(7000)).current.route)
    }
}
