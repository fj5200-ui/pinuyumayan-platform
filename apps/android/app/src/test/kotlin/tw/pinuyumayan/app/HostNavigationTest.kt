package tw.pinuyumayan.app
import org.junit.Test
import org.junit.Assert.*

class HostNavigationTest {
    private val hash = "a".repeat(64)
    @Test fun wordDetailsReturnToDictionaryAndPreviousRoute() {
        val stack = HostBackStack()
        stack.push(HostDestination(HostRoute.Settings))
        stack.push(HostDestination(HostRoute.Dictionary, hash))
        assertEquals(4, stack.size)
        assertEquals(stack.toList(), HostBackStack.restore(stack.savedValue()).toList())
        assertTrue(stack.pop())
        assertEquals(HostDestination(HostRoute.Dictionary), stack.current)
        assertTrue(stack.pop())
        assertEquals(HostRoute.Settings, stack.current.route)
    }
    @Test fun noDuplicateCurrentAndNoRootPop() {
        val stack = HostBackStack()
        assertFalse(stack.push(HostDestination(HostRoute.Search)))
        assertFalse(stack.pop())
    }
    @Test fun rejectsCorruptUnknownAndUnimplementedCourseRoutes() {
        val stack = HostBackStack.restore("app-search|app-messages:secret|bogus|app-course:k1|app-dictionary:" + hash)
        assertEquals(listOf(HostDestination(HostRoute.Search),HostDestination(HostRoute.Dictionary,hash)),stack.toList())
    }
    @Test fun savesOnlySupportedRoutesAndBoundsInput() {
        val stack=HostBackStack()
        stack.push(HostDestination(HostRoute.UnavailableLink))
        assertEquals("app-search",stack.savedValue())
        assertEquals(HostRoute.Search, HostBackStack.restore("x".repeat(7000)).current.route)
    }
    @Test fun capPreservesRootAndCurrent() {
        val stack=HostBackStack()
        repeat(40) {
            stack.push(HostDestination(HostRoute.Settings))
            stack.push(HostDestination(HostRoute.Dictionary))
        }
        assertEquals(32,stack.size)
        assertEquals(HostRoute.Search,stack.toList().first().route)
        assertEquals(HostRoute.Dictionary,stack.current.route)
    }
}
