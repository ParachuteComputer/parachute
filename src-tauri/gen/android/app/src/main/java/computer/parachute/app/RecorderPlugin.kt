package computer.parachute.app

// Hand-written. The Rust side's way to the long recorder (src-tauri/src/recorder.rs). The recorder itself is
// RecorderService.kt, in a process of its own, so that it outlives this one (the app's process ends with its screen).
// So this side holds nothing of a recording: it asks the service by intent (start, pause, resume, stop, rename) and
// reads its state over a Messenger bound while the app runs; when the service's process isn't running, nothing is
// being recorded. The folder (Recordings, in RecorderService.kt) is read here: list, a part's path, the name and the
// sent-note of a finished recording, remove.
//
// Start asks Android for the microphone the first time (and, on Android 13+, for notifications, so the recording's own
// notification shows; it records without). Every call names the applet it is for (`subject`): an applet sees and
// touches only the recordings it made. Registered from Rust; no JavaScript-facing permission.

import android.Manifest
import android.app.Activity
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.ServiceConnection
import android.content.pm.PackageManager
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.Message
import android.os.Messenger
import android.webkit.WebView
import androidx.core.content.ContextCompat
import app.tauri.PermissionState
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.Permission
import app.tauri.annotation.PermissionCallback
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSArray
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin
import org.json.JSONObject

@InvokeArg
class RecStartArgs {
  lateinit var subject: String
  var name: String = ""
}

@InvokeArg
class RecWhoseArgs {
  var subject: String? = null
}

@InvokeArg
class RecStatusArgs {
  var since: Long = 0
}

@InvokeArg
class RecOneArgs {
  lateinit var subject: String
  var id: String = ""
  var part: Int = 0
  var name: String = ""
  var json: String = ""
}

@TauriPlugin(
  permissions = [
    Permission(strings = [Manifest.permission.RECORD_AUDIO], alias = "microphone"),
    Permission(strings = [Manifest.permission.POST_NOTIFICATIONS], alias = "notifications"),
  ]
)
class RecorderPlugin(private val activity: Activity) : Plugin(activity) {
  private val main = Handler(Looper.getMainLooper())
  private val app: Context get() = activity.applicationContext
  /** The service's Messenger, while its process runs. */
  @Volatile private var remote: Messenger? = null
  /** A recording asked for and not yet answered: its folder is made, and a list read meanwhile leaves it alone. */
  @Volatile private var starting: String? = null
  private val link = object : ServiceConnection {
    override fun onServiceConnected(name: ComponentName?, binder: IBinder?) { remote = binder?.let { Messenger(it) } }
    // the recorder's process ended (Stop, or it was killed): nothing is being recorded
    override fun onServiceDisconnected(name: ComponentName?) { remote = null }
  }

  private fun service(action: String) = Intent(app, RecorderService::class.java).setAction(action)
  private fun js(meta: JSONObject): JSObject = JSObject(meta.toString())

  // Bound without creating it: the link comes up whenever the service starts, and says so when its process ends.
  override fun load(webView: WebView) {
    try { app.bindService(Intent(app, RecorderService::class.java), link, 0) } catch (e: Exception) { /* asked again at the next call */ }
  }

  /** What the service says is going now, with the levels after `since`; null when its process isn't running. A
   *  service linked but not answering within a second: `unanswered()` when given (a slow recorder, the screen just
   *  off, isn't one that ended), else null (it died with the question). On the main thread. */
  private fun state(since: Long, unanswered: (() -> Unit)? = null, then: (Bundle?) -> Unit) {
    val r = remote
    if (r == null) { main.post { then(null) }; return }
    var answered = false
    val once = { b: Bundle? -> if (!answered) { answered = true; then(b) } }
    val late = Runnable { if (unanswered == null) once(null) else if (!answered) { answered = true; unanswered() } }
    val to = Messenger(Handler(Looper.getMainLooper()) { m -> main.removeCallbacks(late); once(m.data?.takeIf { it.getBoolean("live") }); true })
    try {
      r.send(Message.obtain(null, RecorderService.MSG_STATUS).apply { data = Bundle().apply { putLong("since", since) }; replyTo = to })
      main.postDelayed(late, 1000)
    } catch (e: Exception) { remote = null; main.post { once(null) } }
  }

  /** The state as the shell reads it. */
  private fun said(b: Bundle?): JSObject {
    if (b == null) return JSObject().put("live", false)
    val arr = JSArray()
    for (v in b.getFloatArray("levels") ?: FloatArray(0)) arr.put(Math.round(v * 100) / 100.0)
    return JSObject().put("live", true).put("id", b.getString("id")).put("subject", b.getString("subject")).put("name", b.getString("name")).put("state", b.getString("state"))
      .put("held", b.getString("held")).put("seconds", b.getDouble("seconds")).put("bytes", b.getLong("bytes")).put("seq", b.getLong("seq")).put("levels", arr)
  }

  /** The Messenger a start or a stop is answered on: `then(ok, why)` once, also when no answer comes in `ms`. */
  private fun result(ms: Long, then: (Boolean, String) -> Unit): Messenger {
    var answered = false
    val once = { ok: Boolean, why: String -> if (!answered) { answered = true; then(ok, why) } }
    val late = Runnable { once(false, "") }
    main.postDelayed(late, ms)
    return Messenger(Handler(Looper.getMainLooper()) { m -> main.removeCallbacks(late); once(m.data?.getBoolean("ok") == true, m.data?.getString("message") ?: ""); true })
  }

  /** Whether this phone records here: Android 10 or newer (the Opus encoder). Older ones use the web recorder. */
  @Command
  fun available(invoke: Invoke) {
    invoke.resolve(JSObject().put("available", Build.VERSION.SDK_INT >= 29))
  }

  @Command
  fun start(invoke: Invoke) {
    if (Build.VERSION.SDK_INT < 29) { invoke.reject("This phone can't record in the background."); return }
    val asks = ArrayList<String>()
    if (ContextCompat.checkSelfPermission(activity, Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) asks.add("microphone")
    if (Build.VERSION.SDK_INT >= 33 && ContextCompat.checkSelfPermission(activity, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED &&
      !activity.getPreferences(Activity.MODE_PRIVATE).getBoolean("recorder.asked-notifications", false)
    ) asks.add("notifications")
    if (asks.isEmpty()) begin(invoke) else requestPermissionForAliases(asks.toTypedArray(), invoke, "answered")
  }

  @PermissionCallback
  fun answered(invoke: Invoke) {
    // notifications are asked for once: Android itself stops asking after a second No
    activity.getPreferences(Activity.MODE_PRIVATE).edit().putBoolean("recorder.asked-notifications", true).apply()
    if (getPermissionState("microphone") != PermissionState.GRANTED) {
      invoke.reject("Parachute isn't allowed to use the microphone. Allow it in this phone's settings, then try again.")
      return
    }
    begin(invoke)
  }

  private fun begin(invoke: Invoke) {
    val args = try { invoke.parseArgs(RecStartArgs::class.java) } catch (e: Exception) { invoke.reject("bad request"); return }
    state(Long.MAX_VALUE) { going ->
      if (going != null || starting != null) { invoke.reject("A recording is going already."); return@state }
      if (Recordings.root(activity).usableSpace < Recordings.MIN_FREE * 2) { invoke.reject("This phone's storage is nearly full: there isn't room to record."); return@state }
      val id = Recordings.newId()
      val dir = Recordings.dir(activity, id)
      val name = args.name.trim().take(100)
      if (dir == null) { invoke.reject("The recording couldn't be started."); return@state }
      // its place is taken before its folder is made: a list read meanwhile leaves the new folder alone
      starting = id
      val undo = { Recordings.locked(dir.parentFile!!) { dir.deleteRecursively() }; starting = null }
      try {
        Recordings.locked(dir.parentFile!!) {
          if (!dir.mkdirs()) throw java.io.IOException("no folder")
          Recordings.write(dir, JSONObject().put("id", id).put("subject", args.subject).put("name", name).put("state", "recording")
            .put("started", System.currentTimeMillis()).put("seconds", 0).put("parts", 0).put("bytes", 0).put("type", "audio/ogg"))
        }
      } catch (e: Exception) { undo(); invoke.reject("The recording couldn't be started."); return@state }
      // the service says whether it began (the microphone opened, the first file made). The app is on screen (the
      // person just tapped), so a plain start is allowed; the service puts itself in the foreground as it begins
      val reply = result(12_000) { ok, why ->
        if (ok) { starting = null; state(0) { invoke.resolve(said(it)) } }
        else { undo(); invoke.reject(why.ifEmpty { "The recording couldn't start." }) }
      }
      try {
        app.startService(service(RecorderService.ACTION_START).putExtra(RecorderService.EXTRA_ID, id).putExtra(RecorderService.EXTRA_SUBJECT, args.subject)
          .putExtra(RecorderService.EXTRA_NAME, name).putExtra(RecorderService.EXTRA_REPLY, reply))
        // (bound again in case the first bind was refused: the link is how its state is read)
        if (remote == null) app.bindService(Intent(app, RecorderService::class.java), link, 0)
      } catch (e: Exception) {
        undo()
        invoke.reject("Android didn't let the recording start.")
      }
    }
  }

  @Command
  fun status(invoke: Invoke) {
    val args = try { invoke.parseArgs(RecStatusArgs::class.java) } catch (e: Exception) { RecStatusArgs() }
    // (no answer in a second: said as a failed ask, which the shell asks again, and takes as gone only five times running)
    state(args.since, unanswered = { invoke.reject("The recorder didn't answer.") }) { invoke.resolve(said(it)) }
  }

  /** The applet a call is for; none said (Rust says so: `subject: null`) is the shell's own line, for whichever
   *  recording is going. Arguments that can't be read are nobody's: an applet no recording can be of. */
  private fun subjectOf(invoke: Invoke): String? = Recordings.whose { invoke.parseArgs(RecWhoseArgs::class.java).subject }

  /** Pause or Resume, said to the service (which leaves another applet's recording alone); then the state. */
  private fun say(invoke: Invoke, action: String) {
    val subject = subjectOf(invoke)
    if (remote != null) try { app.startService(service(action).putExtra(RecorderService.EXTRA_SUBJECT, subject)) } catch (e: Exception) { /* its state says what happened */ }
    // (asked a moment later: the service takes the call on its own main thread)
    main.postDelayed({ state(Long.MAX_VALUE) { invoke.resolve(said(it)) } }, 60)
  }

  @Command
  fun pause(invoke: Invoke) = say(invoke, RecorderService.ACTION_PAUSE)

  @Command
  fun resume(invoke: Invoke) = say(invoke, RecorderService.ACTION_RESUME)

  /** Ends it; answers once its last page is on disk, with the recording as kept (null when nothing was heard, or
   *  none of this applet's was going). */
  @Command
  fun stop(invoke: Invoke) {
    val subject = subjectOf(invoke)
    // (no answer in a second: refused, and asked again, rather than said as nothing going while it records on)
    state(Long.MAX_VALUE, unanswered = { invoke.reject("The recorder didn't answer.") }) { going ->
      val id = going?.getString("id")
      if (id == null || (subject != null && going.getString("subject") != subject)) { invoke.resolve(JSObject().put("recording", JSONObject.NULL)); return@state }
      val done = result(12_000) { _, _ ->
        val meta = Recordings.dir(activity, id)?.let { Recordings.read(it) }
        invoke.resolve(JSObject().put("recording", if (meta == null) JSONObject.NULL else js(meta)))
      }
      try { app.startService(service(RecorderService.ACTION_STOP).putExtra(RecorderService.EXTRA_SUBJECT, subject).putExtra(RecorderService.EXTRA_REPLY, done)) } catch (e: Exception) { invoke.reject("It couldn't be stopped.") }
    }
  }

  @Command
  fun list(invoke: Invoke) {
    val args = try { invoke.parseArgs(RecOneArgs::class.java) } catch (e: Exception) { invoke.reject("bad request"); return }
    // (no answer in a second: refused, not read as nothing going, which could recover a paused recording)
    state(Long.MAX_VALUE, unanswered = { invoke.reject("The recorder didn't answer.") }) { going ->
      // the one going (or being started) is left as it is; any other nobody ended is recovered. Measuring one reads
      // its files: not on the caller's thread
      val live = going?.let { Triple(it.getString("id") ?: "", it.getString("state") ?: "recording", it.getDouble("seconds")) } ?: starting?.let { Triple(it, "recording", 0.0) }
      Thread {
        val arr = JSArray()
        for (m in Recordings.list(activity, args.subject, live, going?.getString("name"))) arr.put(js(m))
        invoke.resolve(JSObject().put("recordings", arr))
      }.start()
    }
  }

  /** Where one part is on disk, for Rust to read (only a file in this applet's recording). */
  @Command
  fun part(invoke: Invoke) {
    val args = try { invoke.parseArgs(RecOneArgs::class.java) } catch (e: Exception) { invoke.reject("bad request"); return }
    val dir = Recordings.owned(activity, args.subject, args.id)
    val f = dir?.let { Recordings.part(it, args.part) }
    if (f == null || args.part < 0 || args.part > 999 || !f.isFile) { invoke.reject("no such part"); return }
    invoke.resolve(JSObject().put("path", f.absolutePath))
  }

  @Command
  fun rename(invoke: Invoke) {
    val args = try { invoke.parseArgs(RecOneArgs::class.java) } catch (e: Exception) { invoke.reject("bad request"); return }
    val dir = Recordings.owned(activity, args.subject, args.id)
    if (dir == null) { invoke.reject("no such recording"); return }
    val name = args.name.trim().take(100)
    state(Long.MAX_VALUE, unanswered = { invoke.reject("The recorder didn't answer.") }) { going ->
      try {
        // the one going is the service's to write (its meta.json has one writer at a time): it is told the name
        if (going?.getString("id") == args.id) app.startService(service(RecorderService.ACTION_RENAME).putExtra(RecorderService.EXTRA_ID, args.id).putExtra(RecorderService.EXTRA_SUBJECT, args.subject).putExtra(RecorderService.EXTRA_NAME, name))
        else if (Recordings.update(dir) { it.put("name", name) } == null) { invoke.reject("no such recording"); return@state }
        invoke.resolve()
      } catch (e: Exception) { invoke.reject("The name couldn't be kept.") }
    }
  }

  /** What the app notes on a finished recording (where it was sent): kept beside it, so it is there after a restart. */
  @Command
  fun note(invoke: Invoke) {
    val args = try { invoke.parseArgs(RecOneArgs::class.java) } catch (e: Exception) { invoke.reject("bad request"); return }
    val dir = Recordings.owned(activity, args.subject, args.id)
    if (dir == null || args.json.length > 64 * 1024) { invoke.reject("no such recording"); return }
    try {
      val sent = JSONObject(args.json)
      if (Recordings.update(dir) { if (it.optString("state") == "done") it.put("sent", sent) }?.has("sent") != true) invoke.reject("no such recording") else invoke.resolve()
    } catch (e: Exception) { invoke.reject("It couldn't be noted.") }
  }

  @Command
  fun remove(invoke: Invoke) {
    val args = try { invoke.parseArgs(RecOneArgs::class.java) } catch (e: Exception) { invoke.reject("bad request"); return }
    val dir = Recordings.owned(activity, args.subject, args.id)
    if (dir == null) { invoke.resolve(); return }
    state(Long.MAX_VALUE, unanswered = { invoke.reject("The recorder didn't answer.") }) { going ->
      if (going?.getString("id") == args.id || starting == args.id) { invoke.reject("It is still recording."); return@state }
      Recordings.locked(dir.parentFile!!) { dir.deleteRecursively() }
      invoke.resolve()
    }
  }
}
