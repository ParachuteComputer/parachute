package computer.parachute.app

// The file format the long recorder writes (OggOpus.kt), on a plain JVM: what a recording promises is that a file cut
// off anywhere is whole up to its last page, so these cut files and look at what is read back.
//   (in src-tauri/gen/android)  ./gradlew :app:testDebugUnitTest --tests '*OggOpusTest*'

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import java.io.FileOutputStream

class OggOpusTest {
  /** A 20 ms packet as the encoder gives them: its first byte says so (CELT, fullband, one frame). */
  private fun packet(size: Int = 60, fill: Int = 7) = ByteArray(size) { if (it == 0) 0xF8.toByte() else fill.toByte() }

  private fun write(file: File, packets: Int, close: Boolean = true): OggOpus.Writer {
    val w = OggOpus.Writer(FileOutputStream(file), OggOpus.head(312, 48000), 99)
    repeat(packets) { w.write(packet()) }
    if (close) w.close()
    return w
  }

  private fun tmp() = File.createTempFile("oggopus", ".ogg").apply { deleteOnExit() }

  @Test fun aPacketsLengthIsReadFromItsFirstByte() {
    assertEquals(960, OggOpus.samplesIn(byteArrayOf(0xF8.toByte(), 1)))            // CELT 20 ms
    assertEquals(480, OggOpus.samplesIn(byteArrayOf(0xF0.toByte(), 1)))            // CELT 10 ms
    assertEquals(960, OggOpus.samplesIn(byteArrayOf(0x08, 1)))                     // SILK 20 ms
    assertEquals(2880, OggOpus.samplesIn(byteArrayOf(0x18, 1)))                    // SILK 60 ms
    assertEquals(1920, OggOpus.samplesIn(byteArrayOf(0xF9.toByte(), 1)))           // two frames
    assertEquals(2880, OggOpus.samplesIn(byteArrayOf(0xFB.toByte(), 3, 1)))        // three, counted in the second byte
    assertEquals(0, OggOpus.samplesIn(ByteArray(0)))
  }

  @Test fun theChecksumIsOggs() {
    val page = OggOpus.page(1, 0, 0, 0x02, listOf(OggOpus.head(312, 48000)))
    assertEquals("OggS", String(page, 0, 4, Charsets.US_ASCII))
    // a page checks out against itself with its checksum field zeroed
    val want = (page[22].toLong() and 0xff) or ((page[23].toLong() and 0xff) shl 8) or ((page[24].toLong() and 0xff) shl 16) or ((page[25].toLong() and 0xff) shl 24)
    val zeroed = page.copyOf().also { for (i in 22..25) it[i] = 0 }
    assertEquals(want, OggOpus.crc(zeroed).toLong() and 0xffffffffL)
    // CRC-32/MPEG-2 without the initial ones: "123456789" gives 0x89A1897F
    assertEquals(0x89A1897FL, OggOpus.crc("123456789".toByteArray()).toLong() and 0xffffffffL)
  }

  @Test fun aClosedFileSaysAllItsSound() {
    val f = tmp()
    val w = write(f, 175) // 3.5 s
    val scan = OggOpus.scan(f)
    assertEquals(175L * 960, scan.samples)
    assertEquals(f.length(), scan.end)
    assertEquals(175L * 960, w.samples)
    assertEquals(f.length(), w.bytes)
  }

  @Test fun aPageASecondReachesTheFileWhileItRecords() {
    val f = tmp()
    val w = write(f, 175, close = false)
    // three whole seconds are in the file; the half second gathered since isn't yet
    assertEquals(150L * 960, OggOpus.scan(f).samples)
    assertEquals(175L * 960, w.samples)
    w.close()
  }

  @Test fun aFileCutOffMidPageIsWholeUpToTheLastPage() {
    val f = tmp()
    write(f, 500) // 10 s
    val whole = OggOpus.scan(f)
    // the process killed while the tenth second's page was being written
    val cut = tmp()
    cut.writeBytes(f.readBytes().copyOf((whole.end - 700).toInt()))
    val scan = OggOpus.scan(cut)
    assertEquals(9L * 48000, scan.samples)
    assertTrue(scan.end < cut.length())
    // cut to there, it reads the same and has no torn end
    cut.writeBytes(cut.readBytes().copyOf(scan.end.toInt()))
    assertEquals(9L * 48000, OggOpus.scan(cut).samples)
    assertEquals(cut.length(), OggOpus.scan(cut).end)
  }

  @Test fun aDamagedPageEndsTheReadThere() {
    val f = tmp()
    write(f, 500)
    val bytes = f.readBytes()
    // one byte wrong in the sixth second's page
    val at = (bytes.size * 0.55).toInt()
    bytes[at] = (bytes[at] + 1).toByte()
    f.writeBytes(bytes)
    val scan = OggOpus.scan(f)
    assertTrue(scan.samples in (4L * 48000)..(6L * 48000))
  }

  @Test fun aFileWithOnlyItsHeadersHoldsNoSound() {
    val f = tmp()
    FileOutputStream(f).use { out -> OggOpus.Writer(out, OggOpus.head(312, 48000), 1) }
    assertEquals(0L, OggOpus.scan(f).samples)
    assertEquals(0L, OggOpus.scan(tmp()).samples)
  }

  @Test fun largePacketsAreLacedAndNeverSplitAcrossPages() {
    val f = tmp()
    val w = OggOpus.Writer(FileOutputStream(f), OggOpus.head(312, 48000), 5)
    // 300 packets of 600 bytes: three lacing values each, so a page takes 85 at most
    repeat(300) { w.write(packet(600)) }
    w.close()
    assertEquals(300L * 960, OggOpus.scan(f).samples)
    assertEquals(f.length(), OggOpus.scan(f).end)
  }
}
