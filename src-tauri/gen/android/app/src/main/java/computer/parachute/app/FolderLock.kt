package computer.parachute.app

// Hand-written. One writer at a time over the recordings folder, across the app's process and the recorder's own
// (`:recorder`): a JVM lock alone holds only within one process, and both write meta.json files there. A monitor for
// this process's threads, and a lock on a file beside the recordings for the other process. Plain JVM, so it is tested
// with a second process (FolderLockTest.kt).

import java.io.File
import java.io.RandomAccessFile
import java.util.concurrent.locks.ReentrantLock

class FolderLock(private val file: File) {
  /** This process's threads; reentrant (a FileLock belongs to the process, and taking it twice in one throws, so only
   *  the outermost hold takes it). */
  private val inProcess = ReentrantLock()

  fun <T> locked(block: () -> T): T {
    inProcess.lock()
    try {
      if (inProcess.holdCount > 1) return block()
      RandomAccessFile(file, "rw").use { raf -> raf.channel.lock().use { return block() } }
    } finally { inProcess.unlock() }
  }

  /** As `locked`, but only if it is free now: null (and `block` not run) when this process or the other holds it. For
   *  the capture thread, which mustn't wait on the app's process. */
  fun <T> tryLocked(block: () -> T): T? {
    if (!inProcess.tryLock()) return null
    try {
      if (inProcess.holdCount > 1) return block()
      RandomAccessFile(file, "rw").use { raf -> (raf.channel.tryLock() ?: return null).use { return block() } }
    } finally { inProcess.unlock() }
  }

  companion object {
    private val all = HashMap<String, FolderLock>()
    /** The one lock of a folder in this process. */
    fun of(dir: File): FolderLock = synchronized(all) { all.getOrPut(dir.absolutePath) { FolderLock(File(dir, ".lock")) } }

    /** For the test: holds the lock of the folder in args[0], writes args[1] once it has it, and lets go when args[2]
     *  appears. */
    @JvmStatic fun main(args: Array<String>) {
      of(File(args[0])).locked {
        File(args[1]).writeText("held")
        while (!File(args[2]).exists()) Thread.sleep(20)
      }
    }
  }
}
