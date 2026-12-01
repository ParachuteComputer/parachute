package computer.parachute.app

// Hand-written. One writer at a time over the recordings folder, across the app's process and the recorder's own
// (`:recorder`): a JVM lock alone holds only within one process, and both write meta.json files there. A monitor for
// this process's threads, and a lock on a file beside the recordings for the other process. Plain JVM, so it is tested
// with a second process (FolderLockTest.kt).

import java.io.File
import java.io.RandomAccessFile

class FolderLock(private val file: File) {
  private val monitor = Any()
  /** How deep the holding thread is (a FileLock belongs to the process, and taking it twice in one throws). */
  private var depth = 0

  fun <T> locked(block: () -> T): T = synchronized(monitor) {
    if (depth > 0) {
      depth++
      try { block() } finally { depth-- }
    } else RandomAccessFile(file, "rw").use { raf ->
      raf.channel.lock().use {
        depth = 1
        try { block() } finally { depth = 0 }
      }
    }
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
