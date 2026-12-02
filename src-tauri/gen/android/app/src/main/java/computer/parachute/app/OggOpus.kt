package computer.parachute.app

// Hand-written. Ogg Opus (RFC 7845) as RecorderService.kt writes it and reads it back: a page of audio about every
// second, each page whole and checksummed, so a file cut off anywhere (the app killed, the battery gone) plays up to
// its last whole page. No Android in here: the tests run on a plain JVM (src/test/.../OggOpusTest.kt).

import java.io.File
import java.io.OutputStream
import java.io.RandomAccessFile

object OggOpus {
  /** Opus counts time at 48 kHz whatever was recorded. */
  const val RATE = 48000

  private val CRC = IntArray(256).also { t ->
    for (i in 0 until 256) {
      var r = i shl 24
      repeat(8) { r = if (r and 0x80000000.toInt() != 0) (r shl 1) xor 0x04c11db7 else r shl 1 }
      t[i] = r
    }
  }

  /** Ogg's checksum: CRC-32 with polynomial 0x04c11db7, no reflection, from zero. */
  fun crc(bytes: ByteArray, from: Int = 0, to: Int = bytes.size, start: Int = 0): Int {
    var c = start
    for (i in from until to) c = (c shl 8) xor CRC[((c ushr 24) xor (bytes[i].toInt() and 0xff)) and 0xff]
    return c
  }

  /** The samples (at 48 kHz) one Opus packet holds, from its first byte (RFC 6716 3.1); 0 for one that can't be read. */
  fun samplesIn(packet: ByteArray, offset: Int = 0, size: Int = packet.size): Int {
    if (size < 1) return 0
    val toc = packet[offset].toInt() and 0xff
    val config = toc ushr 3
    val frame = when {
      config < 12 -> intArrayOf(480, 960, 1920, 2880)[config and 3]
      config < 16 -> intArrayOf(480, 960)[config and 1]
      else -> intArrayOf(120, 240, 480, 960)[config and 3]
    }
    val frames = when (toc and 3) {
      0 -> 1
      1, 2 -> 2
      else -> if (size < 2) 0 else packet[offset + 1].toInt() and 0x3f
    }
    return frame * frames
  }

  /** The identification header: one channel, what the encoder skips at the start, the rate it was recorded at. */
  fun head(preSkip: Int, inputRate: Int): ByteArray {
    val h = ByteArray(19)
    "OpusHead".toByteArray(Charsets.US_ASCII).copyInto(h)
    h[8] = 1
    h[9] = 1
    le(h, 10, preSkip.toLong(), 2)
    le(h, 12, inputRate.toLong(), 4)
    return h
  }

  private fun tags(): ByteArray {
    val vendor = "Parachute".toByteArray(Charsets.US_ASCII)
    val t = ByteArray(8 + 4 + vendor.size + 4)
    "OpusTags".toByteArray(Charsets.US_ASCII).copyInto(t)
    le(t, 8, vendor.size.toLong(), 4)
    vendor.copyInto(t, 12)
    return t
  }

  private fun le(into: ByteArray, at: Int, value: Long, bytes: Int) {
    for (i in 0 until bytes) into[at + i] = (value ushr (8 * i)).toByte()
  }

  private fun leAt(from: ByteArray, at: Int, bytes: Int): Long {
    var v = 0L
    for (i in 0 until bytes) v = v or ((from[at + i].toLong() and 0xff) shl (8 * i))
    return v
  }

  /** One page: the packets given, whole (none runs over into the next page). */
  internal fun page(serial: Int, sequence: Int, granule: Long, flags: Int, packets: List<ByteArray>): ByteArray {
    val lacing = ArrayList<Int>()
    var body = 0
    for (p in packets) {
      var left = p.size
      while (left >= 255) { lacing.add(255); left -= 255 }
      lacing.add(left)
      body += p.size
    }
    require(lacing.size <= 255) { "too much for one page" }
    val out = ByteArray(27 + lacing.size + body)
    "OggS".toByteArray(Charsets.US_ASCII).copyInto(out)
    out[5] = flags.toByte()
    le(out, 6, granule, 8)
    le(out, 14, serial.toLong(), 4)
    le(out, 18, sequence.toLong(), 4)
    out[26] = lacing.size.toByte()
    for (i in lacing.indices) out[27 + i] = lacing[i].toByte()
    var at = 27 + lacing.size
    for (p in packets) { p.copyInto(out, at); at += p.size }
    le(out, 22, crc(out).toLong() and 0xffffffffL, 4)
    return out
  }

  /** How many lacing values a packet takes on a page. */
  private fun laces(size: Int) = size / 255 + 1

  /**
   * Writes one file: the two headers, then audio, a page each time `pageSamples` of it has gathered. `sync(force)` is
   * called after a page is written: the service makes the file durable there every few seconds, and at once when
   * `force` says the page must not be lost (a pause, the file's end).
   *
   * A page's position is the sound decoded up to its end, the encoder's lead-in (the header's pre-skip) included, as
   * RFC 7845 counts it; what is heard is that less the pre-skip (`samples`).
   */
  class Writer(
    private val out: OutputStream,
    private val headBytes: ByteArray,
    private val serial: Int,
    private val pageSamples: Int = RATE,
    private val sync: (force: Boolean) -> Unit = {},
  ) {
    private val skip = preSkip(headBytes)
    private var sequence = 0
    private var pending = ArrayList<ByteArray>()
    private var pendingLaces = 0
    private var pendingSamples = 0
    /** What the packets written to the file so far decode to (whole pages only). */
    var written = 0L; private set
    var bytes = 0L; private set
    private var closed = false
    /** The sound it holds, as heard: written and gathered, less what a player skips at the start. */
    val samples: Long get() = maxOf(0L, written + pendingSamples - skip)

    init {
      emit(page(serial, sequence++, 0, 0x02, listOf(headBytes)))
      emit(page(serial, sequence++, 0, 0, listOf(tags())))
    }

    private fun emit(p: ByteArray) { out.write(p); bytes += p.size }

    private fun flush(flags: Int, force: Boolean = false) {
      written += pendingSamples
      emit(page(serial, sequence++, written, flags, pending))
      pending = ArrayList()
      pendingLaces = 0
      pendingSamples = 0
      out.flush()
      sync(force)
    }

    /** One Opus packet, as the encoder gave it. `end`: it is this file's last, and its page says so. */
    fun write(packet: ByteArray, end: Boolean = false) {
      check(!closed) { "closed" }
      val n = laces(packet.size)
      require(n <= 255) { "a packet too large for a page" }
      if (pendingLaces + n > 255) flush(0)
      pending.add(packet)
      pendingLaces += n
      pendingSamples += samplesIn(packet)
      if (end) { closed = true; try { flush(0x04, force = true) } finally { out.close() } }
      else if (pendingSamples >= pageSamples) flush(0)
    }

    /** What has gathered goes to the file now and is made durable (before a pause: nothing waits in memory). */
    fun flushPage() { if (!closed && pending.isNotEmpty()) flush(0, force = true) }

    /** The last page, marked as the end, made durable; the stream is closed. */
    fun close() {
      if (closed) return
      closed = true
      try { flush(0x04, force = true) } finally { out.close() }
    }
  }

  fun preSkip(headBytes: ByteArray): Int = if (headBytes.size >= 12) leAt(headBytes, 10, 2).toInt() else 0

  /** What a file on disk holds: its audio in samples at 48 kHz, and where its last whole page ends. */
  class Scan(val samples: Long, val end: Long)

  /**
   * Reads a file's pages from the start, checking each one's checksum, up to the last whole one. A file cut off
   * mid-page (the process was killed) is whole up to `end`. `samples`: what is heard (the last position, less the
   * pre-skip its header names).
   */
  fun scan(file: File): Scan {
    RandomAccessFile(file, "r").use { f ->
      val size = f.length()
      var at = 0L
      var granule = 0L
      var skip = 0
      var pages = 0
      val header = ByteArray(27)
      while (at + 27 <= size) {
        f.seek(at)
        f.readFully(header)
        if (header[0] != 'O'.code.toByte() || header[1] != 'g'.code.toByte() || header[2] != 'g'.code.toByte() || header[3] != 'S'.code.toByte()) break
        val segs = header[26].toInt() and 0xff
        if (at + 27 + segs > size) break
        val table = ByteArray(segs)
        f.readFully(table)
        val body = table.sumOf { it.toInt() and 0xff }
        if (at + 27 + segs + body > size) break
        val data = ByteArray(body)
        f.readFully(data)
        val want = leAt(header, 22, 4).toInt()
        for (i in 22..25) header[i] = 0
        if (crc(data, start = crc(table, start = crc(header))) != want) break
        if (pages == 0 && body >= 12) skip = leAt(data, 10, 2).toInt()
        val g = leAt(header, 6, 8)
        if (g > 0) granule = g
        pages++
        at += 27 + segs + body
      }
      return Scan(maxOf(0L, granule - skip), at)
    }
  }
}
