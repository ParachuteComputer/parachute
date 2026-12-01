package computer.parachute.app

// The recordings folder's lock across two processes (FolderLock.kt): the app's process and the recorder's own both
// write meta.json files, so a write in one must wait for the other. The other process here is a second JVM.
//   (in src-tauri/gen/android)  ./gradlew :app:testUniversalDebugUnitTest --tests '*FolderLockTest*'

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import java.nio.file.Files
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

class FolderLockTest {
  @Test fun aWriteInOneProcessWaitsForTheOther() {
    val dir = Files.createTempDirectory("recordings").toFile()
    val held = File(dir, "held.flag")
    val letGo = File(dir, "letgo.flag")
    val java = File(System.getProperty("java.home"), "bin/java").path
    val other = ProcessBuilder(java, "-cp", System.getProperty("java.class.path"), FolderLock::class.java.name, dir.path, held.path, letGo.path)
      .redirectErrorStream(true).start()
    try {
      val until = System.currentTimeMillis() + 30_000
      while (!held.exists() && other.isAlive && System.currentTimeMillis() < until) Thread.sleep(20)
      assertTrue("the other process took the lock", held.exists())
      val inside = CountDownLatch(1)
      Thread { FolderLock.of(dir).locked { inside.countDown() } }.start()
      // while the other process holds it, this one waits
      assertFalse("entered while the other process held the lock", inside.await(700, TimeUnit.MILLISECONDS))
      letGo.writeText("go")
      assertTrue("entered once the other let go", inside.await(10, TimeUnit.SECONDS))
    } finally {
      letGo.writeText("go")
      other.waitFor(10, TimeUnit.SECONDS)
      other.destroy()
      dir.deleteRecursively()
    }
  }

  @Test fun theSameThreadCanTakeItAgain() {
    val dir = Files.createTempDirectory("recordings").toFile()
    try {
      assertEquals(2, FolderLock.of(dir).locked { FolderLock.of(dir).locked { 2 } })
    } finally { dir.deleteRecursively() }
  }

  @Test fun aRecordingKeptAsDoneStaysDone() {
    // a rename that crossed Stop writes the one going's state late: it mustn't make the kept one "going" again
    assertEquals("done", Recordings.stateAfter("done", "recording"))
    assertEquals("done", Recordings.stateAfter("done", "paused"))
    assertEquals("paused", Recordings.stateAfter("recording", "paused"))
    assertEquals("recording", Recordings.stateAfter(null, "recording"))
  }

  @Test fun aCallWhoseArgumentsCantBeReadIsNobodys() {
    // null would be the shell's own line, which may pause or stop whichever recording is going: it fails closed
    assertEquals(Recordings.NOBODY, Recordings.whose { throw IllegalArgumentException("unreadable") })
    assertEquals(null, Recordings.whose { null })
    assertEquals("home | n1", Recordings.whose { "home | n1" })
  }
}
