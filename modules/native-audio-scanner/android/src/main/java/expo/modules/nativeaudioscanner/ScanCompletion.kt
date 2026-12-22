package expo.modules.nativeaudioscanner

import java.util.concurrent.atomic.AtomicInteger

// The last media callback, timeout and synchronous failure share one terminal state.
internal class ScanCompletion(count: Int) {
    private val remaining = AtomicInteger(count)

    fun fileScanned(): Boolean = remaining.decrementAndGet() == 0

    fun finish(): Boolean = remaining.getAndSet(0) > 0
}
