package computer.parachute.app

// Hand-written. Notifications while the app is closed, the fallback (docs/design/SERVICES.md, "Notifications through an
// open push service"): the main path is a push from the person's UnifiedPush distributor (PushService.kt). For a phone
// without one, this foreground service (type remoteMessaging, its quiet ongoing line "Listening for your rooms") keeps
// its own relay connection for what granted applets asked to be told about (the list NotifyPlugin.kt keeps; checked by
// notify.rs). It is on unless the person turns it off in Settings, and runs only for what no push registration serves
// (never both for one applet): with a push service delivering everything, it isn't running at all.
//
// It signs one thing, the relay's NIP-42 sign-in, through Rust (`signAuth`, notify.rs): the everyday key is decrypted
// from the Keystore for that call and the bytes are zeroed after. Then one subscription per room (Buzz sends live events
// only to a one-room subscription), paced under the relay's rate. A new message that names the person (`p`) or comes
// from a `from` key, never their own, is shown as "<who> in <room>" and its first words, through MessageNotices.kt (the
// one notification path); a tap opens parachute://notify?subject=…&room=…&event=…. Nothing about a message (and never
// the key) is written to the log. What it shows is held to the device's detail (Settings → Notifications; PushV2.kt):
// none shows only "<applet> · Something new", sender only who, preview who and the first words; a locked screen shows
// only the applet's name (MessageNotices.kt sets the public version).

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import android.os.PowerManager
import android.util.Log
import androidx.core.app.NotificationCompat
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import org.json.JSONArray
import org.json.JSONObject
import java.util.concurrent.RejectedExecutionException
import java.util.concurrent.ScheduledThreadPoolExecutor
import java.util.concurrent.ScheduledFuture
import java.util.concurrent.TimeUnit

class NotifyService : Service() {
  companion object {
    private const val TAG = "ParachuteNotify"
    private const val PREFS = "parachute_notify"
    private const val CHANNEL_LISTENING = "listening"
    private const val ONGOING_ID = 1
    /** Buzz's limit for apps is a burst of 10 then 7 a second; one frame every 150 ms stays under it. */
    private const val PACE_MS = 150L
    private const val REDISCOVER_MIN = 15L
    /** The phone's and the relay's clocks differ: a message counts as new from this long before "now". */
    private const val SKEW_S = 10L
    /** A dead connection is noticed within two pings; after it, rooms are read again from this long before it was last up. */
    private const val GAP_S = 2 * 60L + SKEW_S
    /** A restarted service (the app's process ended) picks up where the last one was, if that was this recent. */
    private const val RESUME_S = 10 * 60L
    /** Messages that arrive together are shown together: one alert, one update per room. */
    private const val FLUSH_MS = 800L
    private const val MAX_TEXT = 140

    @Volatile @JvmStatic var running = false

    private fun prefs(ctx: Context) = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

    /** The relay's NIP-42 sign-in for `relay` and `challenge`, signed with `secret` (the kept key's text). notify.rs. */
    @JvmStatic external fun signAuth(secret: ByteArray, relay: String, challenge: String): String?

    fun saved(ctx: Context): String = prefs(ctx).getString("entries", "[]") ?: "[]"

    fun save(ctx: Context, entries: String): Boolean = prefs(ctx).edit().putString("entries", entries).commit()

    /** The allowed applets' signals that have a gateway (notify.rs `SignalEntry`): what a signal push may be shown for. */
    fun savedSignals(ctx: Context): String = prefs(ctx).getString("signals", "[]") ?: "[]"

    fun saveSignals(ctx: Context, signals: String): Boolean = prefs(ctx).edit().putString("signals", signals).commit()

    /** Parachute's own connection, for what no push service delivers (a phone without a distributor: GrapheneOS with
     *  nothing installed yet). On unless the person turns it off in Settings: what push serves it leaves alone
     *  (`listening`), so with a push service working it isn't running at all. */
    fun fallbackOn(ctx: Context): Boolean = prefs(ctx).getBoolean("fallback", true)

    fun setFallback(ctx: Context, on: Boolean): Boolean = prefs(ctx).edit().putBoolean("fallback", on).commit()

    /** The entries this service listens for: with the switch on, those no push registration serves (an applet whose
     *  gateway took its registration, on a phone whose distributor gave an endpoint, is told by push only). */
    fun listening(ctx: Context): JSONArray {
      val out = JSONArray()
      if (!fallbackOn(ctx)) return out
      val all = try { JSONArray(saved(ctx)) } catch (e: Exception) { JSONArray() }
      for (i in 0 until all.length()) {
        val o = all.optJSONObject(i) ?: continue
        if (PushService.serves(ctx, o.optString("gateway"), o.optString("relay"))) continue
        out.put(o)
      }
      return out
    }

    /** Start (or reload) the service when the switch is on and the list asks for anything it serves, stop it when not. */
    fun sync(ctx: Context) {
      val intent = Intent(ctx, NotifyService::class.java)
      if (listening(ctx).length() > 0) ContextCompat.startForegroundService(ctx, intent) else ctx.stopService(intent)
    }

    /** The key is going: forget the list and stop. */
    fun turnOff(ctx: Context) {
      save(ctx, "[]")
      ctx.stopService(Intent(ctx, NotifyService::class.java))
      MessageNotices.clearShown(ctx)
    }

    /** The app is in front: what was shown is cleared, and the service is started again if the list asks for it and
     *  it isn't running (Android may have declined to restart it while the app was away). */
    fun appResumed(ctx: Context) {
      MessageNotices.appInFront = true
      MessageNotices.clearShown(ctx)
      if (!running) try { sync(ctx) } catch (e: Exception) { Log.w(TAG, "couldn't start: ${e.javaClass.simpleName}") }
    }

    /** The app leaves the front: what came before now, the person has had in front of them. */
    fun appPaused(ctx: Context) {
      MessageNotices.appInFront = false
      prefs(ctx).edit().putLong("front", System.currentTimeMillis() / 1000).apply()
    }
  }

  private data class Entry(
    val relay: String, val me: String, val rooms: List<String>?, val mentions: Boolean, val from: Set<String>,
    val subject: String, val name: String,
  )

  // Everything runs on this one thread. OkHttp still calls back after the service is gone (a closing socket fails), and
  // a delayed task may still be waiting: once it is shut down, both are dropped rather than crash the app's process.
  private val exec = ScheduledThreadPoolExecutor(1).apply { executeExistingDelayedTasksAfterShutdownPolicy = false }

  private fun guarded(r: () -> Unit) = Runnable {
    try { r() } catch (e: Exception) { Log.w(TAG, "a task failed: ${e.javaClass.simpleName}") }
  }

  private fun post(r: () -> Unit) {
    try { exec.execute(guarded(r)) } catch (e: RejectedExecutionException) { }
  }

  private fun later(ms: Long, r: () -> Unit) {
    try { exec.schedule(guarded(r), ms, TimeUnit.MILLISECONDS) } catch (e: RejectedExecutionException) { }
  }

  private val http = OkHttpClient.Builder().pingInterval(60, TimeUnit.SECONDS).build()
  private val conns = HashMap<String, Conn>() // by relay and me
  private val authors = HashMap<String, String>() // pubkey -> name
  private val seen = LinkedHashSet<String>()
  /** Messages from this time on are new: now, or where a recent earlier run left off, never before the app was last in front. */
  private var fromS = 0L
  private var ticks: ScheduledFuture<*>? = null
  @Volatile private var lastStartId = 0
  private var reloaded = false // a connection made after the first reload is new from now
  private var wake: PowerManager.WakeLock? = null
  private var tick = 0L
  private val pending = LinkedHashSet<String>() // rooms with something to show at the next flush

  override fun onBind(intent: Intent?): IBinder? = null

  override fun onCreate() {
    super.onCreate()
    try { System.loadLibrary("parachute_lib") } catch (e: UnsatisfiedLinkError) { Log.w(TAG, "native library not loaded") }
    val nm = getSystemService(NotificationManager::class.java)
    nm.createNotificationChannel(NotificationChannel(CHANNEL_LISTENING, "Listening for your rooms", NotificationManager.IMPORTANCE_LOW).apply {
      description = "Shown while Parachute listens for messages with the app closed."
      setShowBadge(false)
    })
    MessageNotices.channel(this)
    val now = System.currentTimeMillis() / 1000
    val alive = prefs(this).getLong("alive", 0L)
    val front = prefs(this).getLong("front", 0L)
    fromS = maxOf(if (now - alive <= RESUME_S) alive - GAP_S else now - SKEW_S, front)
    Log.i(TAG, "created")
    begin()
  }

  // Start listening, from wherever Android starts the service. Swiping the app away ends its process (Tauri exits with its
  // activity), and Android brings the service back in a new one: sometimes through onStartCommand, sometimes only through
  // onCreate and onTaskRemoved (when the old process ended before the task's removal was delivered).
  private fun begin(): Boolean {
    try {
      ServiceCompat.startForeground(this, ONGOING_ID, ongoing(), if (Build.VERSION.SDK_INT >= 34) ServiceInfo.FOREGROUND_SERVICE_TYPE_REMOTE_MESSAGING else 0)
    } catch (e: Exception) {
      // Android 12+ refuses a foreground service started from the background (ForegroundServiceStartNotAllowedException)
      Log.w(TAG, "not allowed to run in the foreground: ${e.javaClass.simpleName}")
      stopSelf()
      return false
    }
    running = true
    post { reload() }
    return true
  }

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    lastStartId = startId
    Log.i(TAG, if (intent == null) "started again by Android" else "started")
    return if (begin()) START_STICKY else START_NOT_STICKY
  }

  override fun onTaskRemoved(rootIntent: Intent?) {
    Log.i(TAG, "the app's task was removed")
    begin()
  }

  override fun onDestroy() {
    running = false
    post {
      conns.values.forEach { it.close() }
      conns.clear()
    }
    exec.shutdown()
    super.onDestroy()
  }

  private fun ongoing(): Notification {
    val open = packageManager.getLaunchIntentForPackage(packageName)?.let {
      PendingIntent.getActivity(this, 0, it, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
    }
    return NotificationCompat.Builder(this, CHANNEL_LISTENING)
      .setSmallIcon(R.drawable.ic_notify)
      .setContentTitle("Listening for your rooms")
      .setOngoing(true)
      .setSilent(true)
      .setShowWhen(false)
      .setPriority(NotificationCompat.PRIORITY_LOW)
      .setCategory(NotificationCompat.CATEGORY_SERVICE)
      .setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE)
      .setContentIntent(open)
      .build()
  }

  // ---- the list -----------------------------------------------------------------------------------------------------

  private fun entries(): List<Entry> = try {
    val a = listening(this)
    (0 until a.length()).map { i ->
      val o = a.getJSONObject(i)
      val rooms = o.optJSONArray("rooms")?.let { r -> (0 until r.length()).map { r.getString(it) } }
      val from = o.optJSONArray("from")?.let { f -> (0 until f.length()).map { f.getString(it) }.toSet() } ?: emptySet()
      Entry(o.getString("relay"), o.getString("me"), rooms, o.optBoolean("mentions"), from, o.getString("subject"), o.getString("name"))
    }
  } catch (e: Exception) {
    Log.w(TAG, "the kept list doesn't read: ${e.javaClass.simpleName}")
    emptyList()
  }

  /** On the executor: one connection per relay and key, matching the list. */
  private fun reload() {
    val want = entries().groupBy { it.relay + " " + it.me }
    Log.i(TAG, "the list asks for ${want.size} relay connection(s)")
    if (want.isEmpty()) {
      stopAll()
      return
    }
    for ((k, c) in conns.toList()) if (k !in want) { c.close(); conns.remove(k) }
    for ((k, es) in want) {
      val c = conns[k]
      if (c != null && c.entries == es) continue
      c?.close()
      val from = if (reloaded) System.currentTimeMillis() / 1000 - SKEW_S else fromS
      conns[k] = Conn(es.first().relay, es.first().me, es, from).also { it.connect() }
    }
    reloaded = true
    // once a minute: note that the connections are up (a later run resumes from there); every 15, find rooms again
    ticks?.cancel(false)
    ticks = exec.scheduleWithFixedDelay(guarded {
      tick++
      val now = System.currentTimeMillis() / 1000
      if (conns.values.map { it.alive(now) }.any { it }) prefs(this).edit().putLong("alive", now).apply()
      if (tick % REDISCOVER_MIN == 0L) conns.values.forEach { it.discover() }
    }, 1, 1, TimeUnit.MINUTES)
  }

  /** The list was for `me`'s key and the key is gone or another: forget it, unless a new list came in meanwhile. */
  private fun dropListFor(me: String) {
    if (entries().any { it.me == me }) save(this, "[]")
    reload()
  }

  private fun stopAll() {
    conns.values.forEach { it.close() }
    conns.clear()
    ticks?.cancel(false)
    ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE)
    // a start asked for after the last one seen here (a new list) keeps the service; one brought back by Android
    // through onCreate alone has no start id
    if (lastStartId == 0) stopSelf() else stopSelf(lastStartId)
  }

  // ---- one relay ----------------------------------------------------------------------------------------------------

  private inner class Conn(val relay: String, val me: String, val entries: List<Entry>, private val startS: Long) {
    private var ws: WebSocket? = null
    private var gen = 0
    private var closed = false
    private var authId: String? = null
    private var authed = false
    private var backoffMs = 2_000L
    private var aliveS = 0L // the last time this connection was known to be up (0: not yet)
    private val roomFrom = HashMap<String, Long>() // room -> its messages are new from then
    private var firstPass = true
    private var resubscribing = false
    private val out = ArrayDeque<String>()
    private var draining = false
    private var nextSub = 0
    private val roomSubs = HashMap<String, String>() // room -> sub id
    private val refused = HashSet<String>() // rooms the relay closed for good since the last rediscovery
    private val subRooms = HashMap<String, String>() // sub id -> room
    private var discoverSub: String? = null
    private var discovered = HashSet<String>()
    private var found = HashSet<String>()
    private val roomNames = HashMap<String, String>()
    private val profileSubs = HashMap<String, String>() // sub id -> pubkey
    private val waiting = HashMap<String, MutableList<() -> Unit>>() // pubkey -> notifications waiting for a name

    private fun sub(prefix: String) = prefix + (nextSub++).toString(36)

    /** Up, and listening in every room it wants: only then does "last up" move (a resume reads from before it). */
    fun alive(now: Long): Boolean {
      // a room the relay refused for good (not a member any more) doesn't hold "last up" back: it is asked again at the
      // next rediscovery
      val up = authed && ws != null && discoverSub == null && !resubscribing && roomSubs.keys.containsAll(wanted() - refused)
      if (up) aliveS = now
      return up
    }

    fun connect() {
      if (closed) return
      val g = ++gen
      authed = false; authId = null; resubscribing = false
      out.clear(); roomSubs.clear(); subRooms.clear(); profileSubs.clear(); discoverSub = null
      ws = http.newWebSocket(Request.Builder().url(relay).build(), object : WebSocketListener() {
        override fun onMessage(webSocket: WebSocket, text: String) { post { if (g == gen) message(text) } }
        override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) { post { if (g == gen) lost("failed: ${t.javaClass.simpleName}") } }
        override fun onClosing(webSocket: WebSocket, code: Int, reason: String) { webSocket.close(1000, null) }
        override fun onClosed(webSocket: WebSocket, code: Int, reason: String) { post { if (g == gen) lost("closed $code") } }
      })
    }

    fun close() {
      closed = true
      gen++
      ws?.close(1000, null)
      ws = null
    }

    private fun lost(why: String) {
      if (closed) return
      Log.i(TAG, "relay connection lost ($why); again in ${backoffMs / 1000}s")
      if (authed) aliveS = System.currentTimeMillis() / 1000
      authed = false // down until signed in again: "last up" stays at the loss
      gen++
      ws?.cancel()
      ws = null
      val wait = backoffMs + (Math.random() * 1000).toLong()
      backoffMs = minOf(backoffMs * 2, 300_000L)
      later(wait) { connect() }
    }

    /** Frames go out one every PACE_MS; the sign-in goes first. */
    private fun send(frame: JSONArray, first: Boolean = false) {
      if (first) out.addFirst(frame.toString()) else out.addLast(frame.toString())
      if (!draining) drain()
    }

    private fun drain() {
      val w = ws
      val f = out.removeFirstOrNull()
      if (w == null || f == null) { draining = false; return }
      draining = true
      w.send(f)
      later(PACE_MS) { drain() }
    }

    private fun message(text: String) {
      val m = try { JSONArray(text) } catch (e: Exception) { return }
      when (m.optString(0)) {
        "AUTH" -> signIn(m.optString(1))
        "OK" -> if (m.optString(1) == authId) {
          if (m.optBoolean(2)) {
            authed = true
            backoffMs = 2_000L
            Log.i(TAG, "signed in to the relay")
            discover()
          } else {
            Log.w(TAG, "the relay refused the sign-in: ${m.optString(3).take(80)}")
            lost("sign-in refused")
          }
        }
        "EVENT" -> event(m.optString(1), m.optJSONObject(2) ?: return)
        "EOSE" -> eose(m.optString(1))
        "CLOSED" -> closedSub(m.optString(1), m.optString(2))
        "NOTICE" -> Log.i(TAG, "relay notice: ${m.optString(1).take(120)}")
      }
    }

    private fun signIn(challenge: String) {
      val opened = try { KeptSecrets.open(this@NotifyService, KeptSecrets.EVERYDAY) } catch (e: Exception) {
        Log.w(TAG, "the key store didn't answer: ${e.javaClass.simpleName}")
        lost("key store"); return
      }
      when (opened) {
        is KeptSecrets.Opened.Secret -> {
          val signed = try { signAuth(opened.bytes, relay, challenge) } catch (e: Throwable) { null } finally { opened.bytes.fill(0) }
          val ev = signed?.let { try { JSONObject(it) } catch (e: Exception) { null } }
          if (ev == null) { Log.w(TAG, "the sign-in couldn't be signed"); lost("unsigned"); return }
          if (ev.optString("pubkey") != me) {
            // the key was replaced since the list was made: the list is for another key
            Log.w(TAG, "the kept key isn't the list's: stopping")
            post { dropListFor(me) }
            return
          }
          authId = ev.getString("id")
          send(JSONArray().put("AUTH").put(ev), first = true)
        }
        is KeptSecrets.Opened.NoKey -> lost("the key store didn't find its key")
        else -> {
          Log.w(TAG, "no key to sign in with: stopping")
          post { dropListFor(me) }
        }
      }
    }

    /** Which rooms: the named ones, and every room the person is in when an applet asked for all. */
    fun discover() {
      if (!authed) return
      refused.clear()
      if (entries.any { it.rooms == null }) {
        discoverSub?.let { send(JSONArray().put("CLOSE").put(it)) }
        val s = sub("d")
        discoverSub = s
        found = HashSet()
        send(JSONArray().put("REQ").put(s).put(JSONObject().put("kinds", JSONArray().put(39002)).put("#p", JSONArray().put(me)).put("limit", 500)))
      } else {
        subscribe()
      }
    }

    private fun wanted(): Set<String> {
      val rooms = LinkedHashSet<String>()
      for (e in entries) if (e.rooms == null) rooms.addAll(discovered) else rooms.addAll(e.rooms)
      return rooms
    }

    private fun subscribe() {
      val want = wanted()
      for ((room, s) in roomSubs.toList()) if (room !in want) {
        send(JSONArray().put("CLOSE").put(s))
        roomSubs.remove(room); subRooms.remove(s)
      }
      val unnamed = want.filter { it !in roomNames }
      if (unnamed.isNotEmpty()) {
        send(JSONArray().put("REQ").put(sub("n")).put(JSONObject().put("kinds", JSONArray().put(39000)).put("#d", JSONArray(unnamed)).put("limit", unnamed.size)))
      }
      val now = System.currentTimeMillis() / 1000
      for (room in want) if (room !in roomSubs) {
        // a room listened to from the start is new from fromS; one found later, from now
        val from = roomFrom.getOrPut(room) { if (firstPass) startS else now - SKEW_S }
        // after a lost connection or a closed subscription, read from before it was last up (`seen` drops repeats)
        val since = if (aliveS > 0) maxOf(from, aliveS - GAP_S) else from
        val s = sub("r")
        roomSubs[room] = s; subRooms[s] = room
        send(JSONArray().put("REQ").put(s).put(JSONObject().put("kinds", JSONArray().put(9)).put("#h", JSONArray().put(room)).put("since", since)))
      }
      firstPass = false
      Log.i(TAG, "listening in ${roomSubs.size} rooms")
    }

    private fun eose(s: String) {
      when {
        s == discoverSub -> { send(JSONArray().put("CLOSE").put(s)); discoverSub = null; discovered = found; subscribe() }
        s.startsWith("n") -> send(JSONArray().put("CLOSE").put(s))
        profileSubs.containsKey(s) -> {
          send(JSONArray().put("CLOSE").put(s))
          val pk = profileSubs.remove(s)!!
          if (pk !in authors) authors[pk] = ""
          waiting.remove(pk)?.forEach { it() }
        }
      }
    }

    private fun closedSub(s: String, why: String) {
      val room = subRooms.remove(s) ?: run {
        if (s == discoverSub) {
          // keep the rooms found last time, and ask again
          discoverSub = null
          val g = gen
          Log.i(TAG, "the relay closed the room list (${why.substringBefore(':')}); again in 30s")
          later(30_000) { if (g == gen) discover() }
        }
        profileSubs.remove(s)?.let { pk -> authors.putIfAbsent(pk, ""); waiting.remove(pk)?.forEach { it() } }
        return
      }
      roomSubs.remove(room)
      Log.i(TAG, "the relay closed a room's subscription (${why.substringBefore(':')})")
      if (!Regex("^(rate-limited|auth-required|error)").containsMatchIn(why)) refused.add(room)
      else {
        if (!resubscribing) {
          resubscribing = true
          val g = gen
          later(30_000) { resubscribing = false; if (g == gen && authed) subscribe() }
        }
      }
    }

    private fun event(s: String, ev: JSONObject) {
      when {
        s == discoverSub && ev.optInt("kind") == 39002 -> tag(ev, "d")?.let { found.add(it) }
        s.startsWith("n") && ev.optInt("kind") == 39000 -> {
          val d = tag(ev, "d") ?: return
          roomNames[d] = tag(ev, "name") ?: return
        }
        profileSubs.containsKey(s) && ev.optInt("kind") == 0 -> {
          val meta = try { JSONObject(ev.optString("content")) } catch (e: Exception) { null }
          val name = meta?.optString("display_name")?.takeIf { it.isNotBlank() } ?: meta?.optString("name")?.takeIf { it.isNotBlank() }
          if (name != null) authors[ev.optString("pubkey")] = name.take(60)
        }
        subRooms.containsKey(s) -> chat(subRooms[s]!!, ev)
      }
    }

    private fun chat(room: String, ev: JSONObject) {
      val id = ev.optString("id")
      val author = ev.optString("pubkey")
      if (ev.optInt("kind") != 9 || id.isEmpty() || author == me) return
      if (tag(ev, "h") != room || ev.optLong("created_at") < (roomFrom[room] ?: return)) return
      if (!seen.add(id)) return
      if (seen.size > 2000) seen.remove(seen.first())
      // `seen` lives as long as this process: the ids shown lately per room are kept too, so a restarted service (which
      // reads from before "last up") doesn't show them again; older unseen ones still are, in whatever order they come
      if (wasShown(room, id)) return
      val named = tags(ev, "p").contains(me)
      val entry = entries.firstOrNull { e -> (e.rooms == null || room in e.rooms) && ((e.mentions && named) || author in e.from) } ?: return
      markShown(room, id)
      val post = { show(entry, room, roomNames[room], authorName(author), ev) }
      if (author in authors) post() else {
        val list = waiting.getOrPut(author) { mutableListOf() }
        list.add(post)
        if (list.size == 1) {
          val s = sub("p")
          profileSubs[s] = author
          send(JSONArray().put("REQ").put(s).put(JSONObject().put("kinds", JSONArray().put(0)).put("authors", JSONArray().put(author)).put("limit", 1)))
          // a relay that never answers still gets the message shown
          later(5_000) { waiting.remove(author)?.forEach { it() } }
        }
      }
    }

    private fun authorName(pk: String) = authors[pk]?.takeIf { it.isNotEmpty() } ?: (pk.take(8) + "…")
  }

  private fun wasShown(room: String, id: String): Boolean = prefs(this).getString("shown:$room", "")!!.split(" ").contains(id)

  /** The last 50 ids shown in a room (a resume reads back at most a few minutes). */
  private fun markShown(room: String, id: String) {
    val ids = prefs(this).getString("shown:$room", "")!!.split(" ").filter { it.isNotEmpty() && it != id }.takeLast(49) + id
    prefs(this).edit().putString("shown:$room", ids.joinToString(" ")).apply()
  }

  private fun tag(ev: JSONObject, name: String): String? = tags(ev, name).firstOrNull()

  private fun tags(ev: JSONObject, name: String): List<String> {
    val t = ev.optJSONArray("tags") ?: return emptyList()
    return (0 until t.length()).mapNotNull { i -> t.optJSONArray(i)?.takeIf { it.optString(0) == name && it.length() > 1 }?.optString(1) }
  }

  // ---- showing ------------------------------------------------------------------------------------------------------

  /** The first words of a message, as a line: markdown pictures and fenced blocks said in a word. */
  private fun gist(ev: JSONObject): String {
    var s = ev.optString("content")
    s = s.replace(Regex("```[\\s\\S]*?(```|$)"), " ")
    s = s.replace(Regex("!\\[[^\\]]*]\\([^)]*\\)"), "Picture")
    s = s.replace(Regex("[*_`#>]+"), "").replace(Regex("\\s+"), " ").trim()
    if (s.isEmpty()) s = if (tags(ev, "imeta").isNotEmpty()) "Sent a file" else "New message"
    return if (s.length > MAX_TEXT) s.take(MAX_TEXT - 1).trimEnd() + "…" else s
  }

  /** Keep the message for the next flush. Nothing while the app is in front, or without the permission. */
  private fun show(entry: Entry, room: String, roomName: String?, author: String, ev: JSONObject) {
    if (!MessageNotices.mayShow(this)) return
    val link = MessageNotices.link(entry.subject, room, ev.optString("id"))
    val (title, text, line) = PushV2.fallback(PushService.detail(this), entry.name, author, roomName, gist(ev))
    MessageNotices.add(this, room, line, MessageNotices.Newest(title, text, entry.name, link, ev.optLong("created_at") * 1000))
    if (pending.isEmpty()) {
      awake()
      later(FLUSH_MS) { flush() }
    }
    pending.add(room)
  }

  /** Post what came in since the last flush: one notification per room, and the group's summary with the total. */
  private fun flush() {
    try { flushNow() } finally { asleep() }
  }

  /** The phone may sleep between a message arriving and the flush: a short wake lock holds it awake until shown. */
  private fun awake() {
    val w = wake ?: getSystemService(PowerManager::class.java).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "parachute:notify").also {
      it.setReferenceCounted(false)
      wake = it
    }
    w.acquire(10_000L)
  }

  private fun asleep() {
    wake?.let { if (it.isHeld) it.release() }
  }

  private fun flushNow() {
    val rooms = pending.toList()
    pending.clear()
    MessageNotices.flush(this, rooms)
  }
}
