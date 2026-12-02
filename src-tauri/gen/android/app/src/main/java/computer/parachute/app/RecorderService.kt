package computer.parachute.app

// Hand-written. The long recorder (docs/design/RECORDER.md): a foreground service of the microphone type, so it goes
// on with the screen off, the app in the background or swiped away. Nothing is held in memory: the microphone's sound
// is encoded to Opus (24 kbit/s, speech) and written to files in the app's own folder as it comes, a page a second and
// a new file every ten minutes, so a recording of any length is whole on disk up to its last second whatever happens
// to the app. What ends it: Stop (the app, or the notification), the storage running out, the microphone failing. A
// call or another app taking the microphone pauses it, and it goes on by itself when the microphone is back.
//
// It runs in a process of its own (`:recorder` in the manifest). The app's own process ends with its screen (Tauri
// exits when its activity is destroyed: a swipe from the recent apps, a crash of the WebView), and a recording must not
// end with it. So nothing here is shared in memory with the app: RecorderPlugin.kt (the app's process) asks by intent
// (start, pause, resume, stop, rename: each names the applet it is for) and reads the state over a Messenger it binds
// to; answers go back to the Messenger an intent carries. One recording at a time. Recordings (below) is the folder,
// which both processes read; while a recording goes, only this one writes its meta.json.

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
import android.os.Message
import android.os.Messenger
import android.os.Bundle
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
import java.util.Locale
import kotlin.math.min
import kotlin.math.sqrt

/** The recordings folder: one folder a recording, its parts (000.ogg, 001.ogg, …) and meta.json beside them. */
object Recordings {
  private const val TAG = "ParachuteRecorder"
  /** Under this much free, a recording isn't started, and one going is stopped and kept. */
  const val MIN_FREE = 16L * 1024 * 1024
  private val ID = Regex("^r[a-z0-9]{6,24}$")
  private val PART = Regex("^[0-9]{3}\\.ogg$")
  /** The folder's one lock, held across both processes (FolderLock.kt): a list (which recovers and may remove), a new
   *  recording's folder and first meta.json, and every write of a meta.json. The capture thread takes it only for its
   *  own short meta writes, and mid-recording only when it is free (`tryLocked`). `root`: the recordings folder (a
   *  recording's folder's parent). */
  fun <T> locked(root: File, block: () -> T): T = FolderLock.of(root).locked(block)
  fun <T> tryLocked(root: File, block: () -> T): T? = FolderLock.of(root).tryLocked(block)
  /** The state meta.json is given: a recording kept as done stays done (a late write of the one going, a rename that
   *  crossed its Stop, mustn't turn it back into one the next list takes as cut off), unless done was only a list's
   *  guess (`recovered`) about one that is in fact still going. */
  fun stateAfter(stored: String?, storedStopped: String?, asked: String): String = if (stored == "done" && storedStopped != "recovered") "done" else asked
  /** A part written to within this long, while the recorder's process is there, is taken as still being recorded
   *  (that process didn't answer the app's ask in time). */
  const val FRESH_MS = 15_000L
  /** Whether the recorder's own process is running now (it shares the app's user, so the app sees it). */
  fun recorderAlive(ctx: Context): Boolean = try {
    // (unsure is taken as running: then only the 15 s of a fresh part are waited out)
    ctx.getSystemService(android.app.ActivityManager::class.java)?.runningAppProcesses?.any { it.processName == "${ctx.packageName}:recorder" } ?: true
  } catch (e: Exception) { true }
  /** Whose a call is, as `read` says it: null (none said) is the shell's own line, for whichever recording is going.
   *  Arguments that can't be read are nobody's: a subject no recording can be of (never null, which would be all). */
  fun whose(read: () -> String?): String? = try { read() } catch (e: Exception) { NOBODY }
  const val NOBODY = "\u0000unreadable"

  fun root(ctx: Context): File = File(ctx.filesDir, "recordings").apply { mkdirs() }
  fun dir(ctx: Context, id: String): File? = if (ID.matches(id)) File(root(ctx), id) else null
  // (the same digits whatever the phone's language: a part written as 000 is found as 000)
  fun part(dir: File, n: Int): File = File(dir, String.format(Locale.ROOT, "%03d.ogg", n))
  fun newId(): String = "r" + java.lang.Long.toString(System.currentTimeMillis(), 36) + (1000..9999).random()

  fun read(dir: File): JSONObject? = try { JSONObject(File(dir, "meta.json").readText()) } catch (e: Exception) { null }

  /** Written beside, made durable, then renamed over: never half a file. One writer at a time. */
  fun write(dir: File, meta: JSONObject) = locked(dir.parentFile!!) {
    // (a name of this process's own: the app and the recorder are two)
    val tmp = File(dir, "meta.json.tmp.${android.os.Process.myPid()}")
    FileOutputStream(tmp).use { it.write(meta.toString().toByteArray()); it.fd.sync() }
    if (!tmp.renameTo(File(dir, "meta.json"))) throw java.io.IOException("meta.json couldn't be written")
  }

  /** What meta.json says, changed and written back in one step, so two writers (a rename, the service) don't undo
   *  each other. Null when there is none to change. */
  fun update(dir: File, change: (JSONObject) -> Unit): JSONObject? = locked(dir.parentFile!!) {
    val m = read(dir) ?: return@locked null
    change(m)
    write(dir, m)
    m
  }

  /** The parts a folder holds, in order. */
  fun parts(dir: File): List<File> = (dir.listFiles { f -> PART.matches(f.name) } ?: emptyArray()).sortedBy { it.name }

  /**
   * A recording nobody ended (the recorder's process was killed, the phone died): its parts are measured, a torn last page cut off,
   * and it is kept as `recovered`. Nothing that might hold sound is removed: only a part with nothing but its
   * headers, and the folder of a recording with no sound at all. What can't be read now is left as it is, for the next
   * look. Not for the one being recorded now. Under the folder lock.
   */
  private fun recover(dir: File, meta: JSONObject): JSONObject? {
    var samples = 0L
    var bytes = 0L
    var n = 0
    for (f in parts(dir)) {
      val scan = try { OggOpus.scan(f) } catch (e: Exception) {
        Log.w(TAG, "a part couldn't be read; the recording is left as it is: ${e.javaClass.simpleName}")
        return meta
      }
      // only its two header pages (a part begun in the moment the recorder died): not a part
      if (scan.samples <= 0 && f.length() < 4096) { f.delete(); continue }
      // a torn last page (at most one: more than that isn't a torn page, and stays)
      val torn = f.length() - scan.end
      if (scan.samples > 0 && torn in 1..65_535) try { java.io.RandomAccessFile(f, "rw").use { it.setLength(scan.end) } } catch (e: Exception) { /* plays to there anyway */ }
      // parts stay numbered without a gap, so part n is always file n
      val want = part(dir, n)
      if (f != want && !f.renameTo(want)) return meta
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

  /** Every recording kept here for `subject` (all of them for null), newest first. `live`: the one being recorded
   *  now (its id, state and seconds, as the recorder's process says them), which is left as it is. Asked by the app's
   *  process only. */
  fun list(ctx: Context, subject: String?, live: Triple<String, String, Double>?, liveName: String? = null): List<JSONObject> = locked(root(ctx)) {
    val out = ArrayList<JSONObject>()
    val alive = recorderAlive(ctx)
    for (d in root(ctx).listFiles { f -> f.isDirectory } ?: emptyArray()) {
      var meta = read(d)
      if (meta == null) {
        if (d.name != live?.first && parts(d).isEmpty()) d.deleteRecursively() else Log.w(TAG, "a recording's meta.json can't be read: ${d.name} is kept and not listed")
        continue
      }
      // (its name as the recorder holds it: a rename's write to meta.json may not have landed yet)
      if (live != null && d.name == live.first) { meta.put("state", live.second).put("seconds", live.third); if (liveName != null) meta.put("name", liveName) }
      // being written now while the recorder's process is running (it didn't answer in time): left as it is
      else if (meta.optString("state") != "done" && alive && parts(d).any { Math.abs(System.currentTimeMillis() - it.lastModified()) < FRESH_MS }) Unit
      else if (meta.optString("state") != "done") {
        meta = recover(d, meta) ?: continue
        // (left as it was because it couldn't be read just now: listed as kept all the same)
        if (meta.optString("state") != "done") meta.put("state", "done").put("stopped", "recovered")
      }
      if (subject == null || meta.optString("subject") == subject) out.add(meta)
    }
    out.sortByDescending { it.optLong("started") }
    out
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
  class Live(val id: String, val subject: String, @Volatile var name: String, val dir: File) {
    @Volatile var state = "recording"
    /** Who asked for it to start, and who waits for it to end: each is answered once. Used on the main thread. */
    var startReply: Messenger? = null
    val stopReplies = ArrayList<Messenger>()
    /** Android is handing this app silence (a call has the microphone); the microphone gave out and is being opened again. */
    @Volatile var silenced = false
    @Volatile var stalled = false
    /** Why it is waiting ("" when it isn't): "call", or "mic". */
    val held: String get() = if (silenced) "call" else if (stalled) "mic" else ""
    @Volatile var samples = 0L
    @Volatile var bytes = 0L
    @Volatile var parts = 0
    /** The parts whose files are closed: each can be read and sent while the recording goes on. */
    @Volatile var sealed = 0
    @Volatile var failed = ""
    @Volatile var began = false
    // how loud each tenth of a second was (0 to 1), the last minute of them; `seq` counts every one ever added
    private val levels = FloatArray(LEVELS)
    private var seq = 0L
    @Synchronized fun level(v: Float) { levels[(seq % LEVELS).toInt()] = v; seq++ }
    /** The levels after `since` (at most the last minute; none for a `since` at or past the count), and the count to
     *  ask from next time. */
    @Synchronized fun levelsSince(since: Long): Pair<Long, FloatArray> {
      val from = minOf(maxOf(since, seq - LEVELS, 0), seq)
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
    private const val CHANNEL_ENDED = "recording-ended"
    private const val ONGOING_ID = 7411
    private const val ENDED_ID = 7412
    const val LEVELS = 600
    /** Speech: Opus at 24 kbit/s, about 11 MB an hour. */
    const val BIT_RATE = 24000
    /** A new file every ten minutes at the most: what one transcription call takes (core's `segment_index` parts). */
    const val PART_SAMPLES = 600L * OggOpus.RATE
    /** A part ends at the first pause in its last half minute, so no word is cut at an edge (each part is transcribed
     *  by itself): three tenths of a second quieter than QUIET_LEVEL (the meter's 0 to 1). The same as the page's
     *  recorder (src/shell/recorder/types.ts QUIET_S, QUIET_LEVEL). */
    const val QUIET_FROM_SAMPLES = 570L * OggOpus.RATE
    const val QUIET_LEVEL = 0.12
    const val QUIET_TENTHS = 3
    /** A debug build mixes this file's sound (16-bit mono PCM at the recording rate) into the microphone's, when it is
     *  there: the test phone's microphone hears nothing, and a transcript needs words. Never in a release build. */
    const val TEST_VOICE = "test-voice.pcm"
    /** No sound for this long while it should be recording: the microphone is opened again. */
    private const val STALLED_MS = 4000L

    // what the app's process says to this one: the intents' extras, and the Messenger's two messages
    const val ACTION_RENAME = "computer.parachute.app.RECORD_RENAME"
    const val EXTRA_ID = "id"
    const val EXTRA_SUBJECT = "subject"
    const val EXTRA_NAME = "name"
    const val EXTRA_REPLY = "reply"
    /** Asked over the bound Messenger: what is going now, with the levels after `since`. Answered with MSG_STATE. */
    const val MSG_STATUS = 1
    const val MSG_STATE = 2
    /** The answer to a start or a stop: `ok`, and why not. */
    const val MSG_RESULT = 3
  }

  private var wake: PowerManager.WakeLock? = null
  /** The recording this service is making (null between recordings). Set and cleared on the main thread. */
  @Volatile private var own: Live? = null
  @Volatile private var running = false
  @Volatile private var paused = false
  @Volatile private var why = ""
  @Volatile private var thread: Thread? = null
  private val lock = Object()
  /** Renames, one at a time and in order, off the main thread (each waits for the folder lock). */
  private val renames = java.util.concurrent.Executors.newSingleThreadExecutor()
  private val main = Handler(Looper.getMainLooper())
  private var recordingCallback: AudioManager.AudioRecordingCallback? = null
  // the microphone as open now, and when it last gave sound: the watch below opens it again when it goes quiet
  @Volatile private var mic: AudioRecord? = null
  @Volatile private var lastSound = 0L
  @Volatile private var reopen = false
  /** The newest start Android delivered: stopping names it, so a start that came after isn't stopped with it. */
  private var lastStart = 0
  private val watch = object : Runnable {
    override fun run() {
      if (!running) return
      if (!paused && !reopen && SystemClock.elapsedRealtime() - lastSound > STALLED_MS) {
        // a read that never returns (the phone's audio went away under it: after a call, a headset pulled) is ended
        // from here; the recording thread then opens the microphone again
        reopen = true
        try { mic?.stop() } catch (e: Exception) { /* gone already */ }
      }
      main.postDelayed(this, 2000)
    }
  }

  /** What the app's process asks over the Messenger it binds to: the state now, with the levels after `since`. */
  private val asked = Messenger(Handler(Looper.getMainLooper()) { m ->
    if (m.what == MSG_STATUS) {
      val to = m.replyTo
      val since = m.data?.getLong("since") ?: 0L
      try { to?.send(Message.obtain(null, MSG_STATE).apply { data = state(since) }) } catch (e: Exception) { /* the app is gone */ }
    }
    true
  })

  /** The state as the app's process is told it. */
  private fun state(since: Long): Bundle {
    val l = own ?: return Bundle().apply { putBoolean("live", false) }
    val (seq, levels) = l.levelsSince(since)
    return Bundle().apply {
      putBoolean("live", true); putString("id", l.id); putString("subject", l.subject); putString("name", l.name); putString("state", l.state)
      putString("held", l.held); putDouble("seconds", l.seconds()); putLong("bytes", l.bytes); putLong("seq", seq); putFloatArray("levels", levels)
    }
  }

  private fun answer(to: Messenger?, ok: Boolean, message: String = "") {
    try { to?.send(Message.obtain(null, MSG_RESULT).apply { data = Bundle().apply { putBoolean("ok", ok); putString("message", message) } }) } catch (e: Exception) { /* the app is gone */ }
  }

  override fun onBind(intent: Intent?): IBinder? = asked.binder

  override fun onCreate() {
    super.onCreate()
    val nm = getSystemService(NotificationManager::class.java)
    nm.createNotificationChannel(NotificationChannel(CHANNEL, "Recording", NotificationManager.IMPORTANCE_LOW).apply {
      description = "Shown while Parachute records, with Pause and Stop"
      setShowBadge(false)
    })
    // a recording that ended by itself is the one notice to be noticed: it makes a sound
    nm.createNotificationChannel(NotificationChannel(CHANNEL_ENDED, "A recording stopped by itself", NotificationManager.IMPORTANCE_DEFAULT).apply {
      description = "When the storage filled or the microphone stopped while Parachute was recording"
    })
  }

  /** Whether a call is for the recording going: the applet it is for, or (no subject) the app's own line and the
   *  notification's buttons, for whichever is going. */
  private fun mine(intent: Intent): Live? = own?.takeIf { l -> intent.getStringExtra(EXTRA_SUBJECT).let { it == null || it == l.subject } }

  // Every call arrives here, on the main thread, one at a time.
  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    lastStart = startId
    val reply: Messenger? = intent?.let { @Suppress("DEPRECATION") it.getParcelableExtra(EXTRA_REPLY) }
    when (intent?.action) {
      ACTION_START -> begin(intent, reply)
      ACTION_PAUSE -> mine(intent)?.let { setPaused(it, true) }
      ACTION_RESUME -> mine(intent)?.let { setPaused(it, false) }
      // answered once its last page is written (at once when there is none of this applet's to stop)
      ACTION_STOP -> mine(intent)?.let { l -> reply?.let { l.stopReplies.add(it) }; end(l, "") } ?: answer(reply, true)
      ACTION_RENAME -> {
        val name = (intent.getStringExtra(EXTRA_NAME) ?: "").trim().take(100)
        val l = mine(intent)?.takeIf { it.id == intent.getStringExtra(EXTRA_ID) }
        // (the note waits for the folder lock, off this thread: a rename isn't left out as a mid-recording note may be)
        if (l != null) { l.name = name; notifyOngoing(l); renames.execute { note(l, l.state, wait = true) } }
        // it ended between the app's look and this (its meta.json is done and no longer this service's): kept there
        else intent.getStringExtra(EXTRA_ID)?.let { Recordings.dir(this, it) }?.takeIf { Recordings.read(it)?.optString("subject") == intent.getStringExtra(EXTRA_SUBJECT) }
          ?.let { d -> renames.execute { try { Recordings.update(d) { m -> m.put("name", name) } } catch (e: Exception) { Log.w(TAG, "a rename wasn't kept: ${e.javaClass.simpleName}") } } }
      }
      // brought back by Android with nothing to do (it is never sticky): a microphone service can't start from the
      // background, and what was recorded is on disk for the next open
      else -> {}
    }
    // nothing to record (a tap on a notification that outlived its recording, or Android's own restart)
    if (own == null) stopSelf(startId)
    return START_NOT_STICKY
  }

  /** Begins the recording whose folder and meta.json the app's process made, and answers whether it began. */
  private fun begin(intent: Intent, reply: Messenger?) {
    if (own != null) { answer(reply, false, "A recording is going already."); return }
    val id = intent.getStringExtra(EXTRA_ID) ?: ""
    val dir = Recordings.dir(this, id)?.takeIf { it.isDirectory }
    val subject = intent.getStringExtra(EXTRA_SUBJECT)
    if (dir == null || subject == null) { answer(reply, false, "The recording couldn't be started."); return }
    val l = Live(id, subject, (intent.getStringExtra(EXTRA_NAME) ?: "").trim().take(100), dir)
    l.startReply = reply
    // the service may be the one the last recording used (Android hadn't let it go yet): it begins clean
    synchronized(lock) { why = ""; paused = false }
    reopen = false
    try {
      ServiceCompat.startForeground(this, ONGOING_ID, ongoing(l), if (Build.VERSION.SDK_INT >= 30) ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE else 0)
    } catch (e: Exception) {
      // Android refused (the app wasn't on screen, or the microphone isn't allowed)
      Log.w(TAG, "the recording service couldn't start: ${e.javaClass.simpleName}")
      answer(reply, false, "Android didn't let the recording start.")
      return
    }
    own = l
    running = true
    wake = getSystemService(PowerManager::class.java).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "parachute:recorder").also {
      it.setReferenceCounted(false)
      it.acquire()
    }
    thread = Thread({ capture(l) }, "parachute-recorder").also { it.start() }
  }

  private fun setPaused(l: Live, now: Boolean) {
    if (own !== l || !running || paused == now) return
    if (!now) {
      // going on: awake again, and the quiet of the pause isn't taken for a microphone that stopped
      lastSound = SystemClock.elapsedRealtime()
      wake?.acquire()
    }
    synchronized(lock) { paused = now; lock.notifyAll() }
    l.state = if (now) "paused" else "recording"
    notifyOngoing(l)
  }

  /** Ends `l` if it is the one this service is making; its thread says when it is done. */
  private fun end(l: Live, reason: String) {
    if (own !== l || !running) return
    synchronized(lock) { if (why.isEmpty()) why = reason; running = false; lock.notifyAll() }
    // a read waiting on a microphone that gives nothing would keep Stop waiting with it
    try { mic?.stop() } catch (e: Exception) { /* gone already */ }
  }

  // Swiped away from the recent apps: the app's own process ends; this one, and the recording, go on (the
  // notification says so and can stop it; the app opened again finds it).
  override fun onTaskRemoved(rootIntent: Intent?) { /* keep recording */ }

  override fun onDestroy() {
    own?.let { end(it, "") }
    thread?.let { try { it.join(3000) } catch (e: InterruptedException) { /* going anyway */ } }
    recordingCallback?.let { getSystemService(AudioManager::class.java).unregisterAudioRecordingCallback(it) }
    wake?.let { if (it.isHeld) it.release() }
    // (a rename queued just before the end is written before the process may go)
    renames.shutdown()
    try { renames.awaitTermination(3, java.util.concurrent.TimeUnit.SECONDS) } catch (e: InterruptedException) { /* going anyway */ }
    super.onDestroy()
  }

  /** It records (said from the capture thread): whoever asked for the start is told. */
  private fun began(l: Live) {
    l.began = true
    main.post { answer(l.startReply, true); l.startReply = null }
  }

  /** `l` is over (ended, or never got going): tell who waits, drop the notification, stop. */
  private fun finished(l: Live) {
    main.post {
      if (own === l) {
        wake?.let { if (it.isHeld) it.release() }
        own = null
        thread = null
        ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE)
      }
      // a start that never recorded says why; then whoever waits for the end (only now is there room for the next)
      l.startReply?.let { answer(it, false, l.failed.ifEmpty { "The recording couldn't start." }) }
      l.startReply = null
      for (r in l.stopReplies) answer(r, true)
      l.stopReplies.clear()
      stopSelf(lastStart)
    }
  }

  /** What meta.json says of `l` now. Mid-recording a write that fails is logged and the recording goes on: the
   *  files say what was heard, whatever meta.json says (Recordings.recover). */
  private fun note(l: Live, state: String, stopped: String = "", gaps: JSONArray? = null, must: Boolean = false, wait: Boolean = false) {
    try {
      // mid-recording the capture thread never waits on the app's process (a list recovering another recording holds
      // the lock while it reads every part): busy, this note is left out, and the next one says it all
      val write = {
        val m = Recordings.read(l.dir) ?: JSONObject()
        // (while it goes, a rename comes through this service: the name it holds is the name. One that crossed the
        // end can't make it a recording going again)
        val now = Recordings.stateAfter(m.optString("state"), m.optString("stopped"), state)
        // (any note from this service means it wasn't cut off: a list's guess of "recovered" goes)
        if (m.optString("stopped") == "recovered") m.remove("stopped")
        m.put("id", l.id).put("subject", l.subject).put("name", l.name).put("state", now)
          .put("seconds", l.seconds()).put("parts", l.parts).put("sealed", l.sealed).put("bytes", l.bytes).put("type", "audio/ogg")
        if (!m.has("started")) m.put("started", System.currentTimeMillis())
        if (stopped.isNotEmpty()) m.put("stopped", stopped)
        if (gaps != null && gaps.length() > 0) m.put("gaps", gaps)
        Recordings.write(l.dir, m)
      }
      val root = l.dir.parentFile!!
      if (state == "done" || must || wait) Recordings.locked(root, write)
      else if (Recordings.tryLocked(root, write) == null) Log.w(TAG, "meta.json busy: this note is left to the next")
    } catch (e: Exception) {
      if (must) throw e
      Log.w(TAG, "meta.json wasn't written: ${e.javaClass.simpleName}")
    }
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

  /** Starts a microphone just opened. It is `mic` from before it starts, so Android's word on it (silenced, or
   *  not) isn't missed; what Android says of it right now is read too. */
  private fun startMic(r: AudioRecord, l: Live): Boolean {
    mic = r
    val ok = try { r.startRecording(); r.recordingState == AudioRecord.RECORDSTATE_RECORDING } catch (e: Exception) { false }
    if (ok && Build.VERSION.SDK_INT >= 29) l.silenced = try { r.activeRecordingConfiguration?.isClientSilenced == true } catch (e: Exception) { false }
    return ok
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
    var writer: OggOpus.Writer? = null
    var stream: FileOutputStream? = null
    val gaps = JSONArray()
    var stopped = ""
    var broke = false
    try {
      record = openRecord() ?: throw Refused("The microphone couldn't be opened.")
      val rate = record.sampleRate
      codec = MediaCodec.createEncoderByType(MediaFormat.MIMETYPE_AUDIO_OPUS)
      codec.configure(MediaFormat.createAudioFormat(MediaFormat.MIMETYPE_AUDIO_OPUS, rate, 1).apply {
        setInteger(MediaFormat.KEY_BIT_RATE, BIT_RATE)
        setInteger(MediaFormat.KEY_MAX_INPUT_SIZE, 8192)
      }, null, null, MediaCodec.CONFIGURE_FLAG_ENCODE)
      codec.start()
      watchSilenced(l)
      if (!startMic(record, l)) throw Refused("The microphone is in use by something else.")
      note(l, "recording", must = true)
      began(l)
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
      var quietTenths = 0 // the tenths of a second in a row quieter than QUIET_LEVEL
      var wasHeld = false
      var tries = 0 // at opening the microphone again, since it last gave sound
      val serial = (System.nanoTime() and 0x7fffffff).toInt()

      fun open(): OggOpus.Writer {
        val out = FileOutputStream(Recordings.part(l.dir, l.parts))
        stream = out
        // the encoder's lead-in is skipped once, at the recording's start: a later part begins mid-sound, and a
        // player drops nothing of it
        val h = if (l.parts == 0) head!! else OggOpus.head(0, rate)
        return OggOpus.Writer(out, h, serial + l.parts, OggOpus.RATE) { force ->
          // a page a second reaches the file; every five seconds it is made durable (the battery pulled loses that
          // much), and at once where it must not be lost (a pause, the part's end)
          val now = SystemClock.elapsedRealtime()
          if (force || now - lastSync >= 5000) { out.fd.sync(); lastSync = now }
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
          if (i == -3) continue // INFO_OUTPUT_BUFFERS_CHANGED: nothing to take, and not the end
          if (i < 0) { if (untilEnd && i == MediaCodec.INFO_TRY_AGAIN_LATER) continue; return }
          val end = info.flags and MediaCodec.BUFFER_FLAG_END_OF_STREAM != 0
          if (info.size > 0 && info.flags and MediaCodec.BUFFER_FLAG_CODEC_CONFIG == 0) {
            val packet = ByteArray(info.size)
            codec.getOutputBuffer(i)!!.apply { position(info.offset); get(packet) }
            if (head == null) head = OggOpus.head(312, rate)
            val w = writer ?: open().also { writer = it; l.parts++ }
            // the packet that fills ten minutes, or one in a pause in the last half minute, ends this file, on a page
            // of its own sound; the next one opens the next file: nothing is lost between them
            val last = w.samples + OggOpus.samplesIn(packet) >= PART_SAMPLES || (w.samples >= QUIET_FROM_SAMPLES && quietTenths >= QUIET_TENTHS)
            w.write(packet, end = last)
            l.samples = doneBefore + w.samples
            l.bytes = bytesBefore + w.bytes
            if (last) {
              quietTenths = 0
              doneBefore += w.samples; bytesBefore += w.bytes
              l.sealed = l.parts
              writer = null
              stream = null
              note(l, l.state, gaps = gaps)
            }
          }
          codec.releaseOutputBuffer(i, false)
          if (end) return
        }
      }

      while (running) {
        if (paused) {
          // nothing waits in memory through a pause; the microphone is let go (its indicator goes out), and opened
          // again on Resume
          writer?.flushPage()
          try { record?.stop() } catch (e: Exception) { /* opened again below */ }
          note(l, "paused", gaps = gaps)
          wake?.let { if (it.isHeld) it.release() }
          synchronized(lock) { while (paused && running) lock.wait() }
          if (!running) break
          wake?.acquire()
          lastSound = SystemClock.elapsedRealtime()
          if (record == null || !startMic(record, l)) reopen = true
          note(l, "recording", gaps = gaps)
          continue
        }
        if (reopen) {
          // the microphone went away under the recording (an error, or no sound for some seconds): it is opened
          // again, every few seconds for about a minute, and for as long as a call lasts. What was heard stays, the
          // stretch without sound is noted, and the recording goes on. It counts as back once it gives sound
          if (!l.stalled) {
            l.stalled = true
            writer?.flushPage()
            main.post { own?.let { notifyOngoing(it) } }
          }
          mic = null
          try { record?.release() } catch (e: Exception) { /* gone */ }
          record = null
          if (tries++ > 0) {
            val inCall = getSystemService(AudioManager::class.java).mode != AudioManager.MODE_NORMAL
            if (inCall) tries = 1 else if (tries > 20) { stopped = "mic"; break }
            synchronized(lock) { if (running && !paused) lock.wait(3000) }
            if (!running || paused) continue
          }
          val again = openRecord(rate)
          if (again != null && startMic(again, l)) {
            record = again
            reopen = false
            lastSound = SystemClock.elapsedRealtime()
          } else { mic = null; again?.release() }
          continue
        }
        val n = record!!.read(pcm, 0, frame, AudioRecord.READ_BLOCKING)
        // an error (the object is dead and must be made again), or the watch ended a read that gave nothing
        if (n < 0) { reopen = true; continue }
        if (n == 0) { if (!reopen) Thread.sleep(5); continue }
        lastSound = SystemClock.elapsedRealtime()
        if (l.stalled) {
          // it gives sound again: one note for one place in the recording, however many tries it took there
          Log.i(TAG, "the microphone is back")
          l.stalled = false
          tries = 0
          val last = if (gaps.length() > 0) gaps.getJSONObject(gaps.length() - 1) else null
          if (last == null || last.optDouble("at", -1.0) != l.seconds()) gaps.put(JSONObject().put("at", l.seconds()).put("why", "mic"))
          note(l, l.state, gaps = gaps)
          main.post { own?.let { notifyOngoing(it) } }
        }
        // a call, or another app that outranks this one: Android hands over silence. That stretch is left out, and
        // noted, and the recording goes on when the microphone is back
        val held = l.silenced
        if (held != wasHeld) {
          wasHeld = held
          if (held) {
            writer?.flushPage()
            val last = if (gaps.length() > 0) gaps.getJSONObject(gaps.length() - 1) else null
            if (last == null || last.optDouble("at", -1.0) != l.seconds()) gaps.put(JSONObject().put("at", l.seconds()).put("why", "call"))
          }
          note(l, l.state, gaps = gaps)
          main.post { own?.let { notifyOngoing(it) } }
        }
        if (held) continue
        if (voice != null) for (k in 0 until n) { pcm[k] = (pcm[k] + voice[voiceAt]).coerceIn(-32768, 32767).toShort(); voiceAt = (voiceAt + 1) % voice.size }
        for (k in 0 until n) { val s = pcm[k] / 32768.0; levelSum += s * s }
        levelN += n
        if (levelN >= rate / 10) {
          val level = min(1.0, sqrt(sqrt(levelSum / levelN) * 4))
          l.level(level.toFloat())
          quietTenths = if (level < QUIET_LEVEL) quietTenths + 1 else 0
          levelSum = 0.0; levelN = 0
        }
        ByteBuffer.wrap(bytes).order(ByteOrder.LITTLE_ENDIAN).asShortBuffer().put(pcm, 0, n)
        // every sample goes in: wait for room in the encoder, taking what it has finished meanwhile. An encoder that
        // takes nothing for five seconds has stopped: the recording ends with what it has
        val feedBy = SystemClock.elapsedRealtime() + 5000
        while (true) {
          val i = codec.dequeueInputBuffer(20_000)
          if (i >= 0) {
            codec.getInputBuffer(i)!!.apply { clear(); put(bytes, 0, n * 2) }
            codec.queueInputBuffer(i, 0, n * 2, fed * 1_000_000L / rate, 0)
            fed += n
            break
          }
          drain(false)
          if (!running) break
          if (SystemClock.elapsedRealtime() > feedBy) throw IllegalStateException("the encoder stopped taking sound")
        }
        drain(false)
        val now = SystemClock.elapsedRealtime()
        if (now - lastCheck >= 10_000) {
          lastCheck = now
          if (l.dir.usableSpace < Recordings.MIN_FREE) { stopped = "storage"; break }
        }
      }
      // what the encoder still holds, then the last page (there is room for it: the storage check stops with 16 MB free)
      try {
        val i = codec.dequeueInputBuffer(200_000)
        if (i >= 0) { codec.queueInputBuffer(i, 0, 0, fed * 1_000_000L / rate, MediaCodec.BUFFER_FLAG_END_OF_STREAM); drain(true) } else drain(false)
      } catch (e: java.io.IOException) { throw e } catch (e: Exception) { /* what was written is whole */ }
    } catch (e: Exception) {
      Log.w(TAG, "the recording stopped: ${e.javaClass.simpleName}: ${e.message}")
      // the disk refusing a write is the storage running out; anything else is the microphone or the encoder
      broke = true
      stopped = if (e is java.io.IOException) "storage" else "mic"
      if (!l.began) l.failed = if (e is Refused) e.message!! else "The recording couldn't start."
    } finally {
      running = false
      main.removeCallbacks(watch)
      try { writer?.close() } catch (e: Exception) { /* closed below */ }
      try { stream?.close() } catch (e: Exception) { /* closed */ }
      val r = record
      mic = null
      try { r?.stop() } catch (e: Exception) { /* not started */ }
      r?.release()
      try { codec?.stop() } catch (e: Exception) { /* not started */ }
      codec?.release()
      recordingCallback?.let { getSystemService(AudioManager::class.java).unregisterAudioRecordingCallback(it) }
      recordingCallback = null
      if (why.isNotEmpty()) stopped = why
      // the files say what was kept, whatever the counters said: a part with nothing but its headers isn't one, and
      // after a failed write the time is what the files hold
      val all = Recordings.parts(l.dir)
      val empty = all.isNotEmpty() && (try { OggOpus.scan(all.last()).samples } catch (e: Exception) { 1L }) <= 0L
      val files = if (empty) all.dropLast(1).also { all.last().delete() } else all
      if (broke && files.isNotEmpty()) l.samples = files.sumOf { f -> try { OggOpus.scan(f).samples } catch (e: Exception) { 0L } }
      if (l.samples == 0L || files.isEmpty()) {
        // nothing was heard: no recording is kept
        l.dir.deleteRecursively()
      } else {
        l.parts = files.size
        l.bytes = files.sumOf { it.length() }
        note(l, "done", stopped, gaps) // (if this can't be written, the next open recovers it from the files)
        if (stopped == "storage" || stopped == "mic") ended(l, stopped)
      }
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

  /** The notification while it records: its name, the running time, Pause or Resume, Stop. On a locked screen: that
   *  it records and for how long, without the name. */
  private fun ongoing(l: Live): Notification {
    val isPaused = l.state == "paused"
    val held = l.held.isNotEmpty()
    fun base(): NotificationCompat.Builder {
      val b = NotificationCompat.Builder(this, CHANNEL)
        .setSmallIcon(R.drawable.ic_notify)
        .setContentTitle(if (isPaused) "Recording paused" else if (held) "Recording is waiting" else "Recording")
        .setOngoing(true)
        .setOnlyAlertOnce(true)
        .setCategory(NotificationCompat.CATEGORY_SERVICE)
        .setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE)
        .setContentIntent(openApp())
      // Android counts the time itself from when this much was recorded
      if (!isPaused && !held) b.setUsesChronometer(true).setShowWhen(true).setWhen(System.currentTimeMillis() - (l.seconds() * 1000).toLong())
      else b.setShowWhen(false)
      return b
    }
    val b = base()
      .setContentText(if (!held || isPaused) l.name else if (l.held == "call") "A call has the microphone. It goes on when the call ends." else "Waiting for the microphone. It goes on when it is back.")
      .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
      .setPublicVersion(base().build())
    if (isPaused) b.addAction(0, "Resume", act(ACTION_RESUME, 2)) else b.addAction(0, "Pause", act(ACTION_PAUSE, 1))
    b.addAction(0, "Stop", act(ACTION_STOP, 3))
    return b.build()
  }

  private fun notifyOngoing(l: Live) {
    if (!running || own !== l) return
    try { getSystemService(NotificationManager::class.java).notify(ONGOING_ID, ongoing(l)) } catch (e: Exception) { /* not allowed to show: it records all the same */ }
  }

  /** It stopped by itself: said once, where the person will notice. */
  private fun ended(l: Live, stopped: String) {
    val text = if (stopped == "storage") "This phone's storage is full. What was recorded is kept." else "The microphone stopped. What was recorded is kept."
    try {
      getSystemService(NotificationManager::class.java).notify(ENDED_ID, NotificationCompat.Builder(this, CHANNEL_ENDED)
        .setSmallIcon(R.drawable.ic_notify).setContentTitle("Recording stopped").setContentText(text)
        .setStyle(NotificationCompat.BigTextStyle().bigText(text)).setAutoCancel(true).setContentIntent(openApp()).build())
    } catch (e: Exception) { /* not allowed to show */ }
  }
}
