package computer.parachute.app

// Hand-written. The long recorder (docs/design/RECORDER.md): a foreground service of the microphone type, so it goes
// on with the screen off, the app in the background or swiped away. Nothing is held in memory: the microphone's sound
// is encoded to Opus (24 kbit/s, speech) and written to files in the app's own folder as it comes, a page a second and
// a new file every ten minutes, so a recording of any length is whole on disk up to its last second whatever happens
// to the app. What ends it: Stop (the app, or the notification), the storage running out, the microphone failing. A
// call or another app taking the microphone pauses it, and it goes on by itself when the microphone is back.
//
// One recording at a time. RecorderPlugin.kt starts it (the app is on screen then, as Android 14 requires of a
// microphone service) and reads `live`; Recordings (below) is the folder: list, recover, rename, remove.

import android.Manifest
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ApplicationInfo
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.media.AudioFormat
import android.media.AudioManager
import android.media.AudioRecord
import android.media.AudioRecordingConfiguration
import android.media.MediaCodec
import android.media.MediaFormat
import android.media.MediaRecorder
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager
import android.os.SystemClock
import android.util.Log
import androidx.core.app.NotificationCompat
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.FileOutputStream
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import kotlin.math.min
import kotlin.math.sqrt

/** The recordings folder: one folder a recording, its parts (000.ogg, 001.ogg, …) and meta.json beside them. */
object Recordings {
  private const val TAG = "ParachuteRecorder"
  /** Under this much free, a recording isn't started, and one going is stopped and kept. */
  const val MIN_FREE = 16L * 1024 * 1024
  private val ID = Regex("^r[a-z0-9]{6,24}$")

  fun root(ctx: Context): File = File(ctx.filesDir, "recordings").apply { mkdirs() }
  fun dir(ctx: Context, id: String): File? = if (ID.matches(id)) File(root(ctx), id) else null
  fun part(dir: File, n: Int): File = File(dir, "%03d.ogg".format(n))
  fun newId(): String = "r" + java.lang.Long.toString(System.currentTimeMillis(), 36) + (1000..9999).random()

  fun read(dir: File): JSONObject? = try { JSONObject(File(dir, "meta.json").readText()) } catch (e: Exception) { null }

  /** Written beside, made durable, then renamed over: never half a file. */
  fun write(dir: File, meta: JSONObject) {
    val tmp = File(dir, "meta.json.tmp")
    FileOutputStream(tmp).use { it.write(meta.toString().toByteArray()); it.fd.sync() }
    if (!tmp.renameTo(File(dir, "meta.json"))) throw java.io.IOException("meta.json couldn't be written")
  }

  /** The parts a folder holds, in order, empty ones left out. */
  fun parts(dir: File): List<File> =
    (dir.listFiles { f -> f.name.matches(Regex("^\\d{3}\\.ogg$")) } ?: emptyArray()).sortedBy { it.name }

  /**
   * A recording nobody ended (the app was killed, the phone died): its parts are measured, a torn last page cut off,
   * and it is kept as `recovered`. One with no sound at all is removed. Not for the one being recorded now.
   */
  private fun recover(dir: File, meta: JSONObject): JSONObject? {
    var samples = 0L
    var bytes = 0L
    var n = 0
    for (f in parts(dir)) {
      val scan = try { OggOpus.scan(f) } catch (e: Exception) { OggOpus.Scan(0, 0) }
      if (scan.samples <= 0) { f.delete(); continue }
      if (scan.end < f.length()) try { java.io.RandomAccessFile(f, "rw").use { it.setLength(scan.end) } } catch (e: Exception) { /* plays to there anyway */ }
      // parts stay numbered without a gap, so part n is always file n
      val want = part(dir, n)
      if (f != want) f.renameTo(want)
      samples += scan.samples
      bytes += want.length()
      n++
    }
    if (n == 0) { dir.deleteRecursively(); return null }
    meta.put("state", "done").put("seconds", samples.toDouble() / OggOpus.RATE).put("parts", n).put("bytes", bytes)
    if (meta.optString("stopped").isEmpty()) meta.put("stopped", "recovered")
    try { write(dir, meta) } catch (e: Exception) { Log.w(TAG, "a recovered recording's meta.json wasn't written: ${e.javaClass.simpleName}") }
    return meta
  }

  /** Every recording kept here for `subject` (all of them for null), newest first. */
  fun list(ctx: Context, subject: String?): List<JSONObject> {
    val liveId = RecorderService.live?.id
    val out = ArrayList<JSONObject>()
    for (d in root(ctx).listFiles { f -> f.isDirectory } ?: emptyArray()) {
      var meta = read(d)
      if (meta == null) { if (parts(d).isEmpty()) d.deleteRecursively(); continue }
      if (d.name == liveId) {
        RecorderService.live?.let { meta!!.put("state", it.state).put("seconds", it.seconds()) }
      } else if (meta.optString("state") != "done") {
        meta = recover(d, meta) ?: continue
      }
      if (subject == null || meta!!.optString("subject") == subject) out.add(meta!!)
    }
    out.sortByDescending { it.optLong("started") }
    return out
  }

  /** A recording's folder, only for the applet it was made by. */
  fun owned(ctx: Context, subject: String, id: String): File? {
    val d = dir(ctx, id) ?: return null
    return d.takeIf { read(it)?.optString("subject") == subject }
  }
}

class RecorderService : Service() {
  /** Why it couldn't begin, in words for the person. */
  private class Refused(message: String) : Exception(message)

  /** The recording going now, read by RecorderPlugin.kt from any thread. */
  class Live(val id: String, val subject: String, val name: String, val dir: File) {
    @Volatile var state = "recording"
    /** Android is handing this app silence (a call has the microphone); the microphone gave out and is being opened again. */
    @Volatile var silenced = false
    @Volatile var stalled = false
    /** Why it is waiting ("" when it isn't): "call", or "mic". */
    val held: String get() = if (silenced) "call" else if (stalled) "mic" else ""
    @Volatile var samples = 0L
    @Volatile var bytes = 0L
    @Volatile var parts = 0
    @Volatile var failed = ""
    val began = CountDownLatch(1)
    val ended = CountDownLatch(1)
    // how loud each tenth of a second was (0 to 1), the last minute of them; `seq` counts every one ever added
    private val levels = FloatArray(LEVELS)
    private var seq = 0L
    @Synchronized fun level(v: Float) { levels[(seq % LEVELS).toInt()] = v; seq++ }
    /** The levels after `since` (at most the last minute), and the count to ask from next time. */
    @Synchronized fun levelsSince(since: Long): Pair<Long, FloatArray> {
      val from = maxOf(since, seq - LEVELS, 0)
      return Pair(seq, FloatArray((seq - from).toInt()) { levels[((from + it) % LEVELS).toInt()] })
    }
    fun seconds(): Double = samples.toDouble() / OggOpus.RATE
  }

  companion object {
    private const val TAG = "ParachuteRecorder"
    const val ACTION_START = "computer.parachute.app.RECORD_START"
    const val ACTION_PAUSE = "computer.parachute.app.RECORD_PAUSE"
    const val ACTION_RESUME = "computer.parachute.app.RECORD_RESUME"
    const val ACTION_STOP = "computer.parachute.app.RECORD_STOP"
    private const val CHANNEL = "recording"
    private const val ONGOING_ID = 7411
    private const val ENDED_ID = 7412
    const val LEVELS = 600
    /** Speech: Opus at 24 kbit/s, about 11 MB an hour. */
    const val BIT_RATE = 24000
    /** A new file every ten minutes: what one transcription call takes (core's `segment_index` parts). */
    const val PART_SAMPLES = 600L * OggOpus.RATE
    /** A debug build mixes this file's sound (16-bit mono PCM at the recording rate) into the microphone's, when it is
     *  there: the test phone's microphone hears nothing, and a transcript needs words. Never in a release build. */
    const val TEST_VOICE = "test-voice.pcm"

    @Volatile var live: Live? = null
      private set
    @Volatile private var instance: RecorderService? = null

    /** Takes the one place there is for a recording: false when another is going. From then on `live` is this one,
     *  so the folder made for it next isn't taken for a recording nobody ended (Recordings.list). */
    @Synchronized fun claim(next: Live): Boolean {
      if (live != null) return false
      live = next
      return true
    }

    /** Lets the place go again when the recording never began. */
    @Synchronized fun release(l: Live) { if (live === l) live = null }

    /** Starts it for the recording that holds the place, its folder and meta.json made. The app must be on screen. */
    fun start(ctx: Context) {
      ContextCompat.startForegroundService(ctx, Intent(ctx, RecorderService::class.java).setAction(ACTION_START))
    }

    fun pause() { instance?.setPaused(true) }
    fun resume() { instance?.setPaused(false) }

    /** Ends the recording and waits until its last page is written. */
    fun stop(why: String = ""): Boolean {
      val l = live ?: return true
      instance?.end(why) ?: run { l.ended.countDown(); release(l) }
      return l.ended.await(10, TimeUnit.SECONDS)
    }
  }

  private var wake: PowerManager.WakeLock? = null
  @Volatile private var running = false
  @Volatile private var paused = false
  @Volatile private var why = ""
  private var thread: Thread? = null
  private val lock = Object()
  private val main = Handler(Looper.getMainLooper())
  private var recordingCallback: AudioManager.AudioRecordingCallback? = null
  // the microphone as open now, and when it last gave sound: the watch below opens it again when it goes quiet
  @Volatile private var mic: AudioRecord? = null
  @Volatile private var lastSound = 0L
  @Volatile private var reopen = false
  /** The newest start Android delivered: stopping names it, so a start that came after isn't stopped with it. */
  private var lastStart = 0
  /** No sound for this long while it should be recording: the microphone is opened again. */
  private val stalledAfterMs = 4000L
  private val watch = object : Runnable {
    override fun run() {
      if (!running) return
      if (!paused && !reopen && SystemClock.elapsedRealtime() - lastSound > stalledAfterMs) {
        // a read that never returns (the phone's audio went away under it: after a call, a headset pulled) is ended
        // from here; the recording thread then opens the microphone again
        reopen = true
        try { mic?.stop() } catch (e: Exception) { /* gone already */ }
      }
      main.postDelayed(this, 2000)
    }
  }

  override fun onBind(intent: Intent?): IBinder? = null

  override fun onCreate() {
    super.onCreate()
    instance = this
    getSystemService(NotificationManager::class.java).createNotificationChannel(
      NotificationChannel(CHANNEL, "Recording", NotificationManager.IMPORTANCE_LOW).apply {
        description = "Shown while Parachute records, with Pause and Stop"
        setShowBadge(false)
      }
    )
  }

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    lastStart = startId
    when (intent?.action) {
      ACTION_START -> begin()
      ACTION_PAUSE -> setPaused(true)
      ACTION_RESUME -> setPaused(false)
      ACTION_STOP -> end("")
      // brought back by Android with nothing to do (it is never sticky): a microphone service can't start from the
      // background, and what was recorded is on disk for the next open
      else -> {}
    }
    // nothing to record (a tap on a notification that outlived its recording, or Android's own restart)
    if (live == null && !running) stopSelf(startId)
    return START_NOT_STICKY
  }

  private fun begin() {
    val l = live
    if (l == null || running) return
    // the service may be the one the last recording used (Android hadn't let it go yet): it begins clean
    synchronized(lock) { why = ""; paused = false }
    reopen = false
    try {
      ServiceCompat.startForeground(this, ONGOING_ID, ongoing(l), if (Build.VERSION.SDK_INT >= 30) ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE else 0)
    } catch (e: Exception) {
      // Android refused (the app wasn't on screen, or the microphone isn't allowed)
      Log.w(TAG, "the recording service couldn't start: ${e.javaClass.simpleName}")
      l.failed = "Android didn't let the recording start."
      finished(l)
      return
    }
    running = true
    wake = getSystemService(PowerManager::class.java).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "parachute:recorder").also {
      it.setReferenceCounted(false)
      it.acquire()
    }
    thread = Thread({ capture(l) }, "parachute-recorder").also { it.start() }
  }

  private fun setPaused(now: Boolean) {
    val l = live ?: return
    if (!running || paused == now) return
    synchronized(lock) { paused = now; lock.notifyAll() }
    l.state = if (now) "paused" else "recording"
    notifyOngoing(l)
  }

  private fun end(reason: String) {
    // never began (Android refused the service): let who waits go. Ending already: its thread says when it is done
    if (thread == null) { live?.let { finished(it) }; return }
    if (!running) return
    synchronized(lock) { if (why.isEmpty()) why = reason; running = false; lock.notifyAll() }
    // a read waiting on a microphone that gives nothing would keep Stop waiting with it
    try { mic?.stop() } catch (e: Exception) { /* gone already */ }
  }

  // Swiped away from the recent apps: the recording goes on (the notification says so and can stop it).
  override fun onTaskRemoved(rootIntent: Intent?) { /* keep recording */ }

  override fun onDestroy() {
    end("")
    thread?.let { try { it.join(5000) } catch (e: InterruptedException) { /* going anyway */ } }
    recordingCallback?.let { getSystemService(AudioManager::class.java).unregisterAudioRecordingCallback(it) }
    wake?.let { if (it.isHeld) it.release() }
    if (instance === this) instance = null
    super.onDestroy()
  }

  /** The recording is over (ended, or never began): tell who waits, drop the notification, stop. */
  private fun finished(l: Live) {
    l.began.countDown()
    main.post {
      wake?.let { if (it.isHeld) it.release() }
      thread = null
      ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE)
      // only now is there room for the next recording: its start can't arrive before this one let go of the
      // foreground, and stopSelf below leaves the service be if that start is already on its way
      release(l)
      l.ended.countDown()
      stopSelf(lastStart)
    }
  }

  private fun meta(l: Live, state: String, stopped: String = "", gaps: JSONArray? = null): JSONObject {
    val m = Recordings.read(l.dir) ?: JSONObject()
    m.put("id", l.id).put("subject", l.subject).put("name", m.optString("name", l.name)).put("state", state)
      .put("seconds", l.seconds()).put("parts", l.parts).put("bytes", l.bytes).put("type", "audio/ogg")
    if (!m.has("started")) m.put("started", System.currentTimeMillis())
    if (stopped.isNotEmpty()) m.put("stopped", stopped)
    if (gaps != null && gaps.length() > 0) m.put("gaps", gaps)
    return m
  }

  /** The microphone, at 48 kHz or else 16 kHz; `only`: at that rate (opened again mid-recording, the encoder's). */
  private fun openRecord(only: Int = 0): AudioRecord? {
    if (ContextCompat.checkSelfPermission(this, Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) return null
    for (rate in if (only > 0) intArrayOf(only) else intArrayOf(48000, 16000)) {
      val min = AudioRecord.getMinBufferSize(rate, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT)
      if (min <= 0) continue
      try {
        // two seconds of room: a slow moment in the encoder or the disk drops nothing
        val r = AudioRecord(MediaRecorder.AudioSource.MIC, rate, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT, maxOf(min, rate * 4))
        if (r.state == AudioRecord.STATE_INITIALIZED) return r
        r.release()
      } catch (e: Exception) { /* the next rate */ }
    }
    return null
  }

  /** The debug build's test voice, or null (see TEST_VOICE). */
  private fun testVoice(): ShortArray? {
    if (applicationInfo.flags and ApplicationInfo.FLAG_DEBUGGABLE == 0) return null
    val f = File(filesDir, TEST_VOICE)
    if (!f.isFile || f.length() < 2 || f.length() > 64L * 1024 * 1024) return null
    return try {
      val b = ByteBuffer.wrap(f.readBytes()).order(ByteOrder.LITTLE_ENDIAN).asShortBuffer()
      ShortArray(b.remaining()).also { b.get(it) }
    } catch (e: Exception) { null }
  }

  private fun capture(l: Live) {
    var record: AudioRecord? = null
    var codec: MediaCodec? = null
    var reopens = 0
    var writer: OggOpus.Writer? = null
    var stream: FileOutputStream? = null
    val gaps = JSONArray()
    var stopped = ""
    try {
      record = openRecord() ?: throw Refused("The microphone couldn't be opened.")
      mic = record
      val rate = record.sampleRate
      codec = MediaCodec.createEncoderByType(MediaFormat.MIMETYPE_AUDIO_OPUS)
      codec.configure(MediaFormat.createAudioFormat(MediaFormat.MIMETYPE_AUDIO_OPUS, rate, 1).apply {
        setInteger(MediaFormat.KEY_BIT_RATE, BIT_RATE)
        setInteger(MediaFormat.KEY_MAX_INPUT_SIZE, 8192)
      }, null, null, MediaCodec.CONFIGURE_FLAG_ENCODE)
      codec.start()
      record.startRecording()
      if (record.recordingState != AudioRecord.RECORDSTATE_RECORDING) throw Refused("The microphone is in use by something else.")
      watchSilenced(l)
      Recordings.write(l.dir, meta(l, "recording"))
      l.began.countDown()
      lastSound = SystemClock.elapsedRealtime()
      main.postDelayed(watch, 2000)

      val voice = testVoice()
      var voiceAt = 0
      val frame = rate / 50 // 20 ms
      val pcm = ShortArray(frame)
      val bytes = ByteArray(frame * 2)
      val info = MediaCodec.BufferInfo()
      var head: ByteArray? = null
      var doneBefore = 0L // samples in the parts already closed
      var bytesBefore = 0L
      var lastSync = SystemClock.elapsedRealtime()
      var lastCheck = lastSync
      var fed = 0L
      var levelSum = 0.0
      var levelN = 0
      var wasHeld = false
      val serial = (System.nanoTime() and 0x7fffffff).toInt()

      fun open(): OggOpus.Writer {
        val out = FileOutputStream(Recordings.part(l.dir, l.parts))
        stream = out
        return OggOpus.Writer(out, head!!, serial + l.parts, OggOpus.RATE) {
          // a page a second reaches the file; every five seconds it is made durable (the battery pulled loses that much)
          val now = SystemClock.elapsedRealtime()
          if (now - lastSync >= 5000) { out.fd.sync(); lastSync = now }
        }
      }
      fun drain(untilEnd: Boolean) {
        // at the end, the encoder gets three seconds to hand over what it holds: an encoder that never says it is
        // done doesn't keep the recording from being closed
        val deadline = SystemClock.elapsedRealtime() + 3000
        while (true) {
          if (untilEnd && SystemClock.elapsedRealtime() > deadline) return
          val i = codec.dequeueOutputBuffer(info, if (untilEnd) 100_000 else 0)
          if (i == MediaCodec.INFO_OUTPUT_FORMAT_CHANGED) {
            // the encoder's own header says what it skips at the start
            val csd = codec.outputFormat.getByteBuffer("csd-0")
            if (csd != null && csd.remaining() >= 19) { val h = ByteArray(csd.remaining()); csd.duplicate().get(h); if (String(h, 0, 8, Charsets.US_ASCII) == "OpusHead") head = h.copyOf(19).also { it[18] = 0 } }
            continue
          }
          if (i < 0) { if (untilEnd && i == MediaCodec.INFO_TRY_AGAIN_LATER) continue; return }
          val end = info.flags and MediaCodec.BUFFER_FLAG_END_OF_STREAM != 0
          if (info.size > 0 && info.flags and MediaCodec.BUFFER_FLAG_CODEC_CONFIG == 0) {
            val packet = ByteArray(info.size)
            codec.getOutputBuffer(i)!!.apply { position(info.offset); get(packet) }
            if (head == null) head = OggOpus.head(312, rate)
            var w = writer ?: open().also { writer = it; l.parts++ }
            // a new file at a packet's edge once this one holds ten minutes: nothing is lost between them
            if (w.samples >= PART_SAMPLES) {
              w.close()
              doneBefore += w.samples; bytesBefore += w.bytes
              w = open().also { writer = it; l.parts++ }
              Recordings.write(l.dir, meta(l, l.state, gaps = gaps))
            }
            w.write(packet)
            l.samples = doneBefore + w.samples
            l.bytes = bytesBefore + w.bytes
          }
          codec.releaseOutputBuffer(i, false)
          if (end) return
        }
      }

      while (running) {
        if (paused) {
          // the microphone is let go while paused (its indicator goes out), and opened again on Resume
          try { record?.stop() } catch (e: Exception) { /* opened again below */ }
          Recordings.write(l.dir, meta(l, "paused", gaps = gaps))
          wake?.let { if (it.isHeld) it.release() }
          synchronized(lock) { while (paused && running) lock.wait() }
          if (!running) break
          wake?.acquire()
          lastSound = SystemClock.elapsedRealtime()
          try { record?.startRecording() } catch (e: Exception) { /* opened again below */ }
          if (record?.recordingState != AudioRecord.RECORDSTATE_RECORDING) reopen = true
          Recordings.write(l.dir, meta(l, "recording", gaps = gaps))
          continue
        }
        if (reopen) {
          // the microphone went away under the recording (an error, or no sound for some seconds): it is opened
          // again, every few seconds for about a minute, and for as long as a call lasts. What was heard stays, the
          // stretch without sound is noted, and the recording goes on
          try { record?.release() } catch (e: Exception) { /* gone */ }
          record = null
          mic = null
          l.stalled = true
          val again = openRecord(rate)
          val ok = again != null && try { again.startRecording(); again.recordingState == AudioRecord.RECORDSTATE_RECORDING } catch (e: Exception) { false }
          if (!ok) {
            again?.release()
            val inCall = getSystemService(AudioManager::class.java).mode != AudioManager.MODE_NORMAL
            if (!inCall && ++reopens > 20) { stopped = "mic"; break }
            if (reopens == 1 || inCall) main.post { live?.let { notifyOngoing(it) } }
            synchronized(lock) { if (running && !paused) lock.wait(3000) }
            continue
          }
          Log.i(TAG, "the microphone was opened again")
          record = again
          mic = again
          reopens = 0
          reopen = false
          l.stalled = false
          lastSound = SystemClock.elapsedRealtime()
          // one note for one place in the recording, however many tries it took there
          val last = if (gaps.length() > 0) gaps.getJSONObject(gaps.length() - 1) else null
          if (last == null || last.optDouble("at", -1.0) != l.seconds()) gaps.put(JSONObject().put("at", l.seconds()).put("why", "mic"))
          Recordings.write(l.dir, meta(l, l.state, gaps = gaps))
          main.post { live?.let { notifyOngoing(it) } }
          continue
        }
        val n = record!!.read(pcm, 0, frame, AudioRecord.READ_BLOCKING)
        // an error (the object is dead and must be made again), or the watch ended a read that gave nothing
        if (n < 0) { reopen = true; continue }
        if (n == 0) { if (!reopen) Thread.sleep(5); continue }
        lastSound = SystemClock.elapsedRealtime()
        // a call, or another app that outranks this one: Android hands over silence. That stretch is left out, and
        // noted, and the recording goes on when the microphone is back
        val held = l.silenced
        if (held != wasHeld) {
          wasHeld = held
          if (held) {
            val last = if (gaps.length() > 0) gaps.getJSONObject(gaps.length() - 1) else null
            if (last == null || last.optDouble("at", -1.0) != l.seconds()) gaps.put(JSONObject().put("at", l.seconds()).put("why", "call"))
          }
          Recordings.write(l.dir, meta(l, l.state, gaps = gaps))
          main.post { live?.let { notifyOngoing(it) } }
        }
        if (held) continue
        if (voice != null) for (k in 0 until n) { pcm[k] = (pcm[k] + voice[voiceAt]).coerceIn(-32768, 32767).toShort(); voiceAt = (voiceAt + 1) % voice.size }
        for (k in 0 until n) { val s = pcm[k] / 32768.0; levelSum += s * s }
        levelN += n
        if (levelN >= rate / 10) { l.level(min(1.0, sqrt(sqrt(levelSum / levelN) * 4)).toFloat()); levelSum = 0.0; levelN = 0 }
        ByteBuffer.wrap(bytes).order(ByteOrder.LITTLE_ENDIAN).asShortBuffer().put(pcm, 0, n)
        // every sample goes in: wait for room in the encoder, taking what it has finished meanwhile
        while (running) {
          val i = codec.dequeueInputBuffer(20_000)
          if (i >= 0) {
            codec.getInputBuffer(i)!!.apply { clear(); put(bytes, 0, n * 2) }
            codec.queueInputBuffer(i, 0, n * 2, fed * 1_000_000L / rate, 0)
            fed += n
            break
          }
          drain(false)
        }
        drain(false)
        val now = SystemClock.elapsedRealtime()
        if (now - lastCheck >= 10_000) {
          lastCheck = now
          if (l.dir.usableSpace < Recordings.MIN_FREE) { stopped = "storage"; break }
        }
      }
      // what the encoder still holds, then the last page
      if (stopped != "storage") {
        try {
          val i = codec.dequeueInputBuffer(200_000)
          if (i >= 0) { codec.queueInputBuffer(i, 0, 0, fed * 1_000_000L / rate, MediaCodec.BUFFER_FLAG_END_OF_STREAM); drain(true) }
        } catch (e: Exception) { /* what was written is whole */ }
      }
    } catch (e: Exception) {
      Log.w(TAG, "the recording stopped: ${e.javaClass.simpleName}: ${e.message}")
      // the disk refusing a write is the storage running out; anything else is the microphone or the encoder
      stopped = if (e is java.io.IOException) "storage" else "mic"
      if (l.began.count > 0) l.failed = if (e is Refused) e.message!! else "The recording couldn't start."
    } finally {
      try { writer?.close() } catch (e: Exception) { try { stream?.close() } catch (e2: Exception) { /* closed */ } }
      try { record?.stop() } catch (e: Exception) { /* not started */ }
      record?.release()
      mic = null
      main.removeCallbacks(watch)
      try { codec?.stop() } catch (e: Exception) { /* not started */ }
      codec?.release()
      recordingCallback?.let { getSystemService(AudioManager::class.java).unregisterAudioRecordingCallback(it) }
      recordingCallback = null
      if (why.isNotEmpty()) stopped = why
      if (l.samples == 0L) {
        // nothing was heard: no recording is kept
        l.dir.deleteRecursively()
      } else {
        // the files say what was kept, whatever the counters said
        val files = Recordings.parts(l.dir)
        l.parts = files.size
        l.bytes = files.sumOf { it.length() }
        try { Recordings.write(l.dir, meta(l, "done", stopped, gaps)) } catch (e: Exception) { /* recovered on the next open */ }
        if (stopped == "storage" || stopped == "mic") ended(l, stopped)
      }
      running = false
      finished(l)
    }
  }

  /** Android says when it silences this app's microphone (a call) and when it gives it back. */
  private fun watchSilenced(l: Live) {
    if (Build.VERSION.SDK_INT < 29) return
    val cb = object : AudioManager.AudioRecordingCallback() {
      override fun onRecordingConfigChanged(configs: MutableList<AudioRecordingConfiguration>) {
        val session = mic?.audioSessionId ?: return
        val mine = configs.firstOrNull { it.clientAudioSessionId == session } ?: return
        l.silenced = mine.isClientSilenced
      }
    }
    recordingCallback = cb
    getSystemService(AudioManager::class.java).registerAudioRecordingCallback(cb, main)
  }

  private fun openApp(): PendingIntent? = packageManager.getLaunchIntentForPackage(packageName)?.let {
    it.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
    PendingIntent.getActivity(this, 0, it, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
  }

  private fun act(action: String, code: Int): PendingIntent =
    PendingIntent.getService(this, code, Intent(this, RecorderService::class.java).setAction(action), PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)

  /** The notification while it records: its name, the running time, Pause or Resume, Stop. */
  private fun ongoing(l: Live): Notification {
    val isPaused = l.state == "paused"
    val held = l.held.isNotEmpty()
    val b = NotificationCompat.Builder(this, CHANNEL)
      .setSmallIcon(R.drawable.ic_notify)
      .setContentTitle(if (isPaused) "Recording paused" else if (held) "Recording is waiting" else "Recording")
      .setContentText(if (!held || isPaused) l.name else if (l.held == "call") "A call has the microphone. It goes on when the call ends." else "Waiting for the microphone. It goes on when it is back.")
      .setOngoing(true)
      .setOnlyAlertOnce(true)
      .setCategory(NotificationCompat.CATEGORY_SERVICE)
      .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
      .setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE)
      .setContentIntent(openApp())
    if (!isPaused && !held) {
      // Android counts the time itself from when this much was recorded
      b.setUsesChronometer(true).setShowWhen(true).setWhen(System.currentTimeMillis() - (l.seconds() * 1000).toLong())
    } else b.setShowWhen(false)
    if (isPaused) b.addAction(0, "Resume", act(ACTION_RESUME, 2)) else b.addAction(0, "Pause", act(ACTION_PAUSE, 1))
    b.addAction(0, "Stop", act(ACTION_STOP, 3))
    return b.build()
  }

  private fun notifyOngoing(l: Live) {
    if (!running) return
    try { getSystemService(NotificationManager::class.java).notify(ONGOING_ID, ongoing(l)) } catch (e: Exception) { /* not allowed to show: it records all the same */ }
  }

  /** It stopped by itself: said once, where the person will see it. */
  private fun ended(l: Live, stopped: String) {
    val text = if (stopped == "storage") "This phone's storage is full. What was recorded is kept." else "The microphone stopped. What was recorded is kept."
    try {
      getSystemService(NotificationManager::class.java).notify(ENDED_ID, NotificationCompat.Builder(this, CHANNEL)
        .setSmallIcon(R.drawable.ic_notify).setContentTitle("Recording stopped").setContentText(text)
        .setStyle(NotificationCompat.BigTextStyle().bigText(text)).setAutoCancel(true).setContentIntent(openApp()).build())
    } catch (e: Exception) { /* not allowed to show */ }
  }
}
