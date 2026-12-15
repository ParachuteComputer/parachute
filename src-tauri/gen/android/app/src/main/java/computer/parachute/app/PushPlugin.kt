package computer.parachute.app

// Hand-written. The Rust side's way to the UnifiedPush connector (src-tauri/src/notify.rs): which distributors are
// installed, use one (the person's pick, else the one in use or the only one), hand Rust a gateway's endpoint and push
// keys for its registration (one UnifiedPush instance per gateway, asked for when first needed and let go when no
// registration uses it), and the fallback listener's switch. Also the senders list (doors and vault homes, T-668 1.3;
// kept apart from the relay list), each sender's instance asked for with its VAPID key, the device's detail (none |
// sender | preview) and when each sender was last heard. Registered from Rust; no JavaScript-facing permission.

import android.Manifest
import android.app.Activity
import android.content.Context
import android.content.pm.PackageManager
import android.os.Build
import android.os.Handler
import android.os.Looper
import androidx.core.app.ActivityCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSArray
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin
import org.unifiedpush.android.connector.INSTANCE_DEFAULT
import org.unifiedpush.android.connector.UnifiedPush

@InvokeArg
class PushSetupArgs {
  var distributor: String? = null
  var fallback: Boolean? = null
  var detail: String? = null
}

@InvokeArg
class PushSendersArgs {
  lateinit var senders: String
  /** Rust's word that this is the one time to ask for the permission (notify.rs `take_ask`). */
  var ask: Boolean = false
}

@InvokeArg
class PushRegisteredArgs {
  lateinit var pairs: String
}

@InvokeArg
class PushEndpointArgs {
  lateinit var gateway: String
  /** The sender's VAPID public key, when it gives one: its instance is asked for with it. */
  var vapid: String? = null
}

@TauriPlugin
class PushPlugin(private val activity: Activity) : Plugin(activity) {
  companion object {
    private const val WAIT_MS = 20_000L
    private val main = Handler(Looper.getMainLooper())
    private const val ANY = "*"
    // calls waiting for the distributor's answer, by instance (ANY: whichever answers first); on the main thread
    private val waiting = HashMap<String, ArrayList<() -> Unit>>()
    // the instances asked again of the distributor in this run of the app
    private val refreshed = HashMap<String, Long>()
    // when the distributor last gave each instance an endpoint (main thread)
    private val answeredAt = HashMap<String, Long>()

    /** PushService.kt: the distributor answered for this instance (an endpoint, or none). */
    fun endpointChanged(ctx: Context, instance: String, ok: Boolean) {
      main.post {
        if (ok) answeredAt[instance] = System.currentTimeMillis()
        val w = (waiting.remove(instance) ?: arrayListOf()) + (waiting.remove(ANY) ?: arrayListOf())
        w.forEach { it() }
      }
    }
  }

  private val message = "Parachute: messages for you while it is closed"

  /** Answer when the distributor answers for `instance` (or ANY), or after a while with things as they are. */
  private fun await(instance: String, ms: Long = WAIT_MS, answer: () -> Unit) {
    var done = false
    val once = { if (!done) { done = true; answer() } }
    main.post { waiting.getOrPut(instance) { ArrayList() }.add(once) }
    main.postDelayed({ waiting[instance]?.remove(once); once() }, ms)
  }

  /** The default instance from before one per gateway: let go once. */
  private fun dropLegacy() {
    if (PushService.dropLegacy(activity)) PushService.unregister(activity, INSTANCE_DEFAULT)
  }

  private fun label(pkg: String): String = try {
    val pm = activity.packageManager
    pm.getApplicationLabel(pm.getApplicationInfo(pkg, 0)).toString()
  } catch (e: PackageManager.NameNotFoundException) { pkg }

  private fun status(): JSObject {
    val out = JSObject()
    val ds = JSArray()
    for (d in UnifiedPush.getDistributors(activity)) ds.put(JSObject().put("id", d).put("name", label(d)))
    out.put("distributors", ds)
    out.put("distributor", UnifiedPush.getAckDistributor(activity) ?: UnifiedPush.getSavedDistributor(activity))
    out.put("endpoint", PushService.anyEndpoint(activity))
    out.put("fallback", NotifyService.fallbackOn(activity))
    // what the own connection is serving now (nothing: it isn't running)
    out.put("listening", NotifyService.listening(activity).length())
    out.put("detail", PushService.detail(activity).word)
    out.put("heard", JSObject(PushService.heard(activity).toString()))
    return out
  }

  @Command
  fun status(invoke: Invoke) {
    invoke.resolve(status())
  }

  /** The (gateway, relay) pairs Rust registered: the fallback listener leaves those to push (NotifyService.listening),
   *  and an instance no pair uses any more is let go at the distributor. */
  @Command
  fun registered(invoke: Invoke) {
    try {
      val args = invoke.parseArgs(PushRegisteredArgs::class.java)
      PushService.setRegistered(activity, org.json.JSONArray(args.pairs).toString())
      val used = PushService.inUse(activity)
      for (i in PushService.instances(activity)) if (i !in used) {
        PushService.drop(activity, i)
        PushService.unregister(activity, i)
      }
      NotifyService.sync(activity)
      invoke.resolve(status())
    } catch (e: Exception) {
      invoke.reject("couldn't keep the registrations: ${e.javaClass.simpleName}")
    }
  }

  /** The senders list Rust checked (doors and vault homes): kept apart from the relay list; an instance neither uses
   *  any more is let go. Asks for the permission when Rust says it is the one time. */
  @Command
  fun senders(invoke: Invoke) {
    try {
      val args = invoke.parseArgs(PushSendersArgs::class.java)
      if (!PushService.setSenders(activity, org.json.JSONArray(args.senders).toString())) return invoke.reject("could not keep the senders")
      val used = PushService.inUse(activity)
      for (i in PushService.instances(activity)) if (i !in used) {
        PushService.drop(activity, i)
        PushService.unregister(activity, i)
      }
      if (args.ask && Build.VERSION.SDK_INT >= 33 &&
        ContextCompat.checkSelfPermission(activity, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
      ) {
        ActivityCompat.requestPermissions(activity, arrayOf(Manifest.permission.POST_NOTIFICATIONS), 7302)
      }
      val out = status()
      out.put("permission", NotificationManagerCompat.from(activity).areNotificationsEnabled())
      invoke.resolve(out)
    } catch (e: Exception) {
      invoke.reject("couldn't keep the senders: ${e.javaClass.simpleName}")
    }
  }

  /** This gateway's endpoint and keys, for the registration Rust signs: its instance's, asked of the distributor the
   *  first time (and waited for); rejected when there is none. */
  @Command
  fun endpoint(invoke: Invoke) {
    val args = try { invoke.parseArgs(PushEndpointArgs::class.java) } catch (e: Exception) { null }
    val gateway = args?.gateway ?: ""
    val vapid = args?.vapid?.takeIf { it.isNotEmpty() }
    val instance = PushService.instanceFor(gateway) ?: return invoke.reject("not a gateway's address")
    dropLegacy()
    val saved = UnifiedPush.getSavedDistributor(activity)
    // a distributor gone since: no endpoint to hand out (the gateway's registration then lapses; the own connection serves)
    if (saved == null || saved !in UnifiedPush.getDistributors(activity)) return invoke.reject("pick a push service in Settings")
    val kept = PushService.endpoint(activity, instance)
    // asked again of the distributor once per install of it (UnifiedPush's advice): one reinstalled since doesn't know
    // the old endpoint and answers with a new one, which then goes to the gateway. With one kept, the wait is short.
    val install = try { activity.packageManager.getPackageInfo(saved, 0).firstInstallTime } catch (e: Exception) { 0L }
    // a sender's new VAPID key asks again too (the push server binds the endpoint to the key it was asked with)
    val asked = "$instance ${vapid ?: ""}"
    if (kept != null && refreshed[asked] == install) return invoke.resolve(JSObject(kept.toString()))
    val askedAt = System.currentTimeMillis()
    PushService.asked(activity, instance)
    await(instance, if (kept != null) 5_000L else WAIT_MS) {
      // counted as asked again only when the distributor answered with an endpoint: a timeout or a refusal asks again
      // at the next sync, so a reinstalled distributor that was slow still gets to give its new endpoint
      if ((answeredAt[instance] ?: 0L) >= askedAt) refreshed[asked] = install
      val e = PushService.endpoint(activity, instance)
      if (e != null) invoke.resolve(JSObject(e.toString())) else invoke.reject("no endpoint yet")
    }
    UnifiedPush.register(activity, instance, message, vapid)
  }

  @Command
  fun setup(invoke: Invoke) {
    val args = try { invoke.parseArgs(PushSetupArgs::class.java) } catch (e: Exception) { PushSetupArgs() }
    args.fallback?.let { on ->
      NotifyService.setFallback(activity, on)
      NotifyService.sync(activity)
      return invoke.resolve(status())
    }
    args.detail?.let { d ->
      val detail = PushV2.Detail.of(d) ?: return invoke.reject("detail is none, sender or preview")
      PushService.setDetail(activity, detail)
      return invoke.resolve(status())
    }
    val installed = UnifiedPush.getDistributors(activity)
    val pick = args.distributor?.takeIf { it in installed }
      ?: UnifiedPush.getAckDistributor(activity)
      ?: UnifiedPush.getSavedDistributor(activity)?.takeIf { it in installed }
      ?: installed.singleOrNull()
    if (args.distributor != null && pick != args.distributor) return invoke.reject("that push service isn't installed")
    if (pick == null) {
      // several and none chosen: the person picks one in Settings (no chooser pops up on its own)
      return invoke.reject(if (installed.isEmpty()) "no push service installed" else "pick a push service in Settings")
    }
    dropLegacy()
    val moved = pick != UnifiedPush.getSavedDistributor(activity)
    UnifiedPush.saveDistributor(activity, pick)
    val instances = PushService.instances(activity)
    if (instances.isEmpty()) return invoke.resolve(status()) // each gateway's instance is asked for when it registers
    // every gateway's instance with this distributor; a new one's endpoints replace the old (Rust registers them again)
    if (moved) instances.forEach { PushService.forget(activity, it) }
    await(ANY) { invoke.resolve(status()) }
    val senders = PushV2.senders(PushService.senders(activity))
    instances.forEach { i -> UnifiedPush.register(activity, i, message, senders.firstOrNull { PushService.instanceFor(it.gateway) == i }?.vapid) }
  }
}
