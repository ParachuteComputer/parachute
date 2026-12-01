package computer.parachute.app

// Hand-written. The Rust side's way to the long recorder (src-tauri/src/recorder.rs; RecorderService.kt records,
// Recordings keeps the folder). Start asks Android for the microphone the first time (and, on Android 13+, for
// notifications, so the recording's own notification shows; it records without). Every call names the applet it is
// for (`subject`): an applet sees and touches only the recordings it made. Registered from Rust; no JavaScript-facing
// permission.

import android.Manifest
import android.app.Activity
import android.content.pm.PackageManager
import android.os.Build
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
import java.util.concurrent.TimeUnit

@InvokeArg
class RecStartArgs {
  lateinit var subject: String
  var name: String = ""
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
  private fun js(meta: JSONObject): JSObject = JSObject(meta.toString())

  /** Whether this phone records here: Android 10 or newer (the Opus encoder). Older ones use the web recorder. */
  @Command
  fun available(invoke: Invoke) {
    invoke.resolve(JSObject().put("available", Build.VERSION.SDK_INT >= 29))
  }

  @Command
  fun start(invoke: Invoke) {
    if (Build.VERSION.SDK_INT < 29) { invoke.reject("This phone can't record in the background."); return }
    if (RecorderService.live != null) { invoke.reject("A recording is going already."); return }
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
    if (RecorderService.live != null) { invoke.reject("A recording is going already."); return }
    if (Recordings.root(activity).usableSpace < Recordings.MIN_FREE * 2) { invoke.reject("This phone's storage is nearly full: there isn't room to record."); return }
    val id = Recordings.newId()
    val dir = Recordings.dir(activity, id)
    val name = args.name.trim().take(100)
    if (dir == null) { invoke.reject("The recording couldn't be started."); return }
    // the place is taken before its folder is made: a list read meanwhile leaves the new folder alone
    val live = RecorderService.Live(id, args.subject, name, dir)
    if (!RecorderService.claim(live)) { invoke.reject("A recording is going already."); return }
    val undo = { RecorderService.release(live); dir.deleteRecursively() }
    if (!dir.mkdirs()) { undo(); invoke.reject("The recording couldn't be started."); return }
    try {
      Recordings.write(dir, JSONObject().put("id", id).put("subject", args.subject).put("name", name).put("state", "recording")
        .put("started", System.currentTimeMillis()).put("seconds", 0).put("parts", 0).put("bytes", 0).put("type", "audio/ogg"))
    } catch (e: Exception) { undo(); invoke.reject("The recording couldn't be started."); return }
    try { RecorderService.start(activity) } catch (e: Exception) {
      undo()
      invoke.reject("Android didn't let the recording start.")
      return
    }
    Thread {
      val began = live.began.await(8, TimeUnit.SECONDS)
      if (!began || live.failed.isNotEmpty()) {
        if (!began) RecorderService.stop()
        invoke.reject(live.failed.ifEmpty { "The recording couldn't start." })
      } else invoke.resolve(status(0))
    }.start()
  }

  /** The one going now (for any applet: only one records at a time), with the levels after `since`. */
  private fun status(since: Long): JSObject {
    val l = RecorderService.live ?: return JSObject().put("live", false)
    val (seq, levels) = l.levelsSince(since)
    val arr = JSArray()
    for (v in levels) arr.put(Math.round(v * 100) / 100.0)
    return JSObject().put("live", true).put("id", l.id).put("subject", l.subject).put("name", l.name).put("state", l.state)
      .put("held", l.held).put("seconds", l.seconds()).put("bytes", l.bytes).put("seq", seq).put("levels", arr)
  }

  @Command
  fun status(invoke: Invoke) {
    val args = try { invoke.parseArgs(RecStatusArgs::class.java) } catch (e: Exception) { RecStatusArgs() }
    invoke.resolve(status(args.since))
  }

  @Command
  fun pause(invoke: Invoke) { RecorderService.pause(); invoke.resolve(status(Long.MAX_VALUE)) }

  @Command
  fun resume(invoke: Invoke) { RecorderService.resume(); invoke.resolve(status(Long.MAX_VALUE)) }

  /** Ends it; answers once its last page is on disk, with the recording as kept (null when nothing was heard). */
  @Command
  fun stop(invoke: Invoke) {
    val l = RecorderService.live
    if (l == null) { invoke.resolve(JSObject().put("recording", JSONObject.NULL)); return }
    Thread {
      RecorderService.stop()
      val meta = Recordings.read(l.dir)
      invoke.resolve(JSObject().put("recording", if (meta == null) JSONObject.NULL else js(meta)))
    }.start()
  }

  @Command
  fun list(invoke: Invoke) {
    val args = try { invoke.parseArgs(RecOneArgs::class.java) } catch (e: Exception) { invoke.reject("bad request"); return }
    // measuring a recovered recording reads its files: not on the caller's thread
    Thread {
      val arr = JSArray()
      for (m in Recordings.list(activity, args.subject)) arr.put(js(m))
      invoke.resolve(JSObject().put("recordings", arr))
    }.start()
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
    val meta = dir?.let { Recordings.read(it) }
    if (dir == null || meta == null) { invoke.reject("no such recording"); return }
    try { Recordings.write(dir, meta.put("name", args.name.trim().take(100))); invoke.resolve() } catch (e: Exception) { invoke.reject("The name couldn't be kept.") }
  }

  /** What the app notes on a recording (where it was sent): kept beside it, so it is there after a restart. */
  @Command
  fun note(invoke: Invoke) {
    val args = try { invoke.parseArgs(RecOneArgs::class.java) } catch (e: Exception) { invoke.reject("bad request"); return }
    val dir = Recordings.owned(activity, args.subject, args.id)
    val meta = dir?.let { Recordings.read(it) }
    if (dir == null || meta == null || args.json.length > 4000) { invoke.reject("no such recording"); return }
    try { Recordings.write(dir, meta.put("sent", JSONObject(args.json))); invoke.resolve() } catch (e: Exception) { invoke.reject("It couldn't be noted.") }
  }

  @Command
  fun remove(invoke: Invoke) {
    val args = try { invoke.parseArgs(RecOneArgs::class.java) } catch (e: Exception) { invoke.reject("bad request"); return }
    val dir = Recordings.owned(activity, args.subject, args.id)
    if (dir == null) { invoke.resolve(); return }
    if (RecorderService.live?.id == args.id) { invoke.reject("It is still recording."); return }
    dir.deleteRecursively()
    invoke.resolve()
  }
}
