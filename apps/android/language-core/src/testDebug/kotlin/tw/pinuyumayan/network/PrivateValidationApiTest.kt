package tw.pinuyumayan.network

import java.net.URI
import org.junit.Assert.*
import org.junit.Test

class PrivateValidationApiTest {
    @Test fun debugOriginRequiresTheExistingExactWireGuardListener() {
        assertEquals(URI("http://10.77.64.12:4281/"), PrivateValidationApi.origin(URI("http://10.77.64.12:4281/")))
        for (value in listOf("http://10.77.64.11:4281/", "http://10.77.64.12:4282/", "http://127.0.0.1:4281/",
            "https://api.pinuyumayan.tw/", "http://user@10.77.64.12:4281/", "http://10.77.64.12:4281/?scope=validation")) {
            assertThrows(IllegalArgumentException::class.java) { PrivateValidationApi.origin(URI(value)) }
        }
    }
}
