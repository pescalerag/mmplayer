package expo.modules.nativeaudioscanner

import org.junit.Assert.*
import org.junit.Test
import java.util.concurrent.CyclicBarrier
import java.util.concurrent.Executors

class ScanCompletionTest {
    @Test fun timeoutAndFailureIgnoreLateCallbacks() {
        val scan = ScanCompletion(2)
        assertFalse(scan.fileScanned())
        assertTrue(scan.finish())
        assertFalse(scan.fileScanned())
        assertFalse(scan.finish())
    }

    @Test fun lastFileAndTimeoutCompeteForOneResponse() {
        val pool = Executors.newFixedThreadPool(2)
        try {
            repeat(100) {
                val scan = ScanCompletion(1)
                val start = CyclicBarrier(2)
                val last = pool.submit<Boolean> { start.await(); scan.fileScanned() }
                val timeout = pool.submit<Boolean> { start.await(); scan.finish() }
                assertNotEquals(last.get(), timeout.get())
                assertFalse(scan.finish())
            }
        } finally {
            pool.shutdownNow()
        }
    }
}
