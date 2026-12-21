package computer.parachute.app

// Hand-written. Payload v2 on the phone (T-668 1.3; packages/push/src/shape.ts is the envelope's source of truth): what a
// door or a vault home pushes, read and held here before anything is shown. Plain Kotlin and org.json only, no Android,
// so its rules are unit tests (src/test/.../PushV2Test.kt).
//
//  - The envelope: {v: 2, kind: notice | read | signal | test, subject, to, thread, id, ts, at?, from?: {name, vault?},
//    title?, body?, signal?, count?, badge?}. Ids are opaque tokens, never words. Fields it doesn't know are ignored.
//  - The senders list (notify.rs `SenderEntry`, kept apart from the relay list): a push counts only for the sender whose
//    gateway owns the instance it came in on, and only when `to` is who that sender pushes to (a door: the person's key;
//    a home: its account id). A row that doesn't read is skipped.
//  - The device's detail (none | sender | preview), capped by the sender's ceiling: none shows only the frame ("Mail ·
//    Something new"), sender the frame and who ("Mail · Ana"), preview also the title and first words. A locked screen
//    shows only "Mail · New notification".
//  - Each thread's read-up-to mark: a notice at or before it is dropped (it was read on another device).

import org.json.JSONArray
import org.json.JSONObject

object PushV2 {
  enum class Kind { NOTICE, READ, SIGNAL, TEST }

  enum class Detail(val word: String) {
    NONE("none"), SENDER("sender"), PREVIEW("preview");
    companion object {
      fun of(s: String?): Detail? = values().firstOrNull { it.word == s }
    }
  }

  /** The lesser of the device's detail and a sender's ceiling. */
  fun cap(device: Detail, ceiling: Detail): Detail = if (device.ordinal <= ceiling.ordinal) device else ceiling

  data class Envelope(
    val kind: Kind, val subject: String, val to: String, val thread: String?, val id: String, val ts: Long,
    val at: String? = null, val from: String? = null, val title: String? = null, val body: String? = null,
    val signal: String? = null, val count: Int? = null, val badge: Int? = null,
  )

  private val TOKEN = Regex("^[A-Za-z0-9_-]{1,64}$")
  private val SUBJECT = Regex("^[A-Za-z0-9_-]{1,128}$")
  private val AT = Regex("^[A-Za-z0-9_-]{1,200}$")
  private const val MAX_COUNT = 1_000_000_000L

  private fun str(o: JSONObject, k: String): String? = if (o.has(k) && !o.isNull(k)) o.opt(k) as? String else null
  private fun counter(o: JSONObject, k: String): Int? {
    if (!o.has(k)) return null
    val n = o.opt(k) as? Number ?: return -1
    val l = n.toLong()
    return if (n.toDouble() != l.toDouble() || l < 0 || l > MAX_COUNT) -1 else l.toInt()
  }

  /** The envelope, held to its shape (shape.ts `check`); null when it isn't one. `thread` may be left out only by a
   *  read (then it is for the whole subject). */
  fun parse(o: JSONObject?): Envelope? {
    if (o == null || (o.opt("v") as? Number)?.toInt() != 2 || (o.opt("v") as? Number)?.toDouble() != 2.0) return null
    val kind = when (str(o, "kind")) { "notice" -> Kind.NOTICE; "read" -> Kind.READ; "signal" -> Kind.SIGNAL; "test" -> Kind.TEST; else -> return null }
    val subject = str(o, "subject")?.takeIf { SUBJECT.matches(it) } ?: return null
    val to = str(o, "to")?.takeIf { SUBJECT.matches(it) } ?: return null
    val thread = str(o, "thread")
    if (thread != null && !TOKEN.matches(thread)) return null
    if (thread == null && (o.has("thread") || kind != Kind.READ)) return null
    val id = str(o, "id")?.takeIf { TOKEN.matches(it) } ?: return null
    val tsN = o.opt("ts") as? Number ?: return null
    val ts = tsN.toLong()
    if (tsN.toDouble() != ts.toDouble() || ts < 0) return null
    val at = if (o.has("at")) str(o, "at")?.takeIf { AT.matches(it) } ?: return null else null
    var from: String? = null
    if (o.has("from")) {
      val f = o.optJSONObject("from") ?: return null
      from = str(f, "name") ?: return null
    }
    if (o.has("title") && str(o, "title") == null) return null
    if (o.has("body") && str(o, "body") == null) return null
    val signal = if (o.has("signal")) str(o, "signal")?.takeIf { TOKEN.matches(it) } ?: return null else null
    val count = counter(o, "count")
    val badge = counter(o, "badge")
    if (count == -1 || badge == -1) return null
    if (kind == Kind.SIGNAL && (signal == null || count == null)) return null
    return Envelope(kind, subject, to, thread, id, ts, at, from, str(o, "title"), str(o, "body"), signal, count, badge)
  }

  /** The UnifiedPush instance for a gateway: its origin (scheme, host, port). The one place it is worked out
   *  (PushService.instanceFor). */
  fun instanceFor(gateway: String): String? = try {
    val u = java.net.URI(gateway)
    val scheme = u.scheme?.lowercase()
    val host = u.host?.lowercase()
    if (scheme == null || host == null) null else "$scheme://$host" + (if (u.port != -1) ":${u.port}" else "")
  } catch (e: Exception) { null }

  // ── senders ──

  data class Sender(
    val kind: String, val origin: String, val gateway: String, val name: String, val ceiling: Detail,
    /** who its pushes are for: a door's `me`, a home's `account_id` */
    val to: String,
    /** a door's opaque subject (its pushes name it); null for a home */
    val subject: String?,
    /** the applet a tap opens (a door's); null: the app's start */
    val open: String?,
    val vapid: String?,
  )

  /** The kept senders list; a row of a kind this build doesn't know, or that doesn't read, is skipped. */
  fun senders(raw: String?): List<Sender> {
    val a = try { JSONArray(raw ?: "[]") } catch (e: Exception) { return emptyList() }
    val out = ArrayList<Sender>()
    for (i in 0 until a.length()) {
      val o = a.optJSONObject(i) ?: continue
      val ceiling = Detail.of(str(o, "detail_ceiling")) ?: continue
      val gateway = str(o, "gateway") ?: continue
      val origin = str(o, "origin") ?: continue
      val name = str(o, "name")?.takeIf { it.isNotBlank() } ?: continue
      when (str(o, "kind")) {
        "door" -> out.add(Sender("door", origin, gateway, name, ceiling, str(o, "me") ?: continue, str(o, "subject") ?: continue, str(o, "open"), str(o, "vapid")))
        "hub" -> out.add(Sender("hub", origin, gateway, name, ceiling, str(o, "account_id") ?: continue, null, null, str(o, "vapid")))
        else -> continue
      }
    }
    return out
  }

  /** The sender a push is from: one whose gateway owns the instance it came in on, pushing to `to`; a door only for its
   *  own subject. Null: dropped. */
  fun senderFor(senders: List<Sender>, instance: String, env: Envelope, instanceFor: (String) -> String?): Sender? =
    senders.firstOrNull { s -> instanceFor(s.gateway) == instance && s.to == env.to && (s.subject == null || s.subject == env.subject) }

  // ── what is shown ──

  /** One line of plain words: no control or invisible format characters, whitespace as one space, at most `max`
   *  characters (whole ones) with an ellipsis. */
  fun clean(s: String?, max: Int): String? {
    if (s == null) return null
    val sb = StringBuilder()
    var space = false
    var i = 0
    while (i < s.length) {
      val cp = s.codePointAt(i)
      i += Character.charCount(cp)
      val t = Character.getType(cp)
      if (t == Character.FORMAT.toInt() || t == Character.SURROGATE.toInt() || t == Character.PRIVATE_USE.toInt()) continue
      if (Character.isWhitespace(cp) || Character.isISOControl(cp) || Character.isSpaceChar(cp)) { space = sb.isNotEmpty(); continue }
      if (space) { sb.append(' '); space = false }
      sb.appendCodePoint(cp)
    }
    val out = sb.toString()
    if (out.isEmpty()) return null
    if (out.codePointCount(0, out.length) <= max) return out
    return out.substring(0, out.offsetByCodePoints(0, max - 1)).trimEnd() + "…"
  }

  /** What a notification says: its title and text on an unlocked phone, and the title a locked screen shows. */
  data class Shown(val title: String, val text: String?, val publicTitle: String)

  const val MAX_NAME = 64
  const val MAX_TITLE = 80
  const val MAX_TEXT = 140

  fun frame(name: String) = clean(name, MAX_NAME) ?: "Parachute"
  fun publicTitle(name: String) = "${frame(name)} · New notification"

  /** A notice as the detail lets it say: none, the frame alone; sender, the frame and who; preview, also the title and
   *  the first words of the body. */
  fun shown(name: String, env: Envelope, detail: Detail): Shown {
    val f = frame(name)
    val who = clean(env.from, MAX_NAME)
    val title = when {
      detail == Detail.NONE || who == null -> "$f · Something new"
      else -> "$f · $who"
    }
    val text = if (detail != Detail.PREVIEW) null else listOfNotNull(clean(env.title, MAX_TITLE), clean(env.body, MAX_TEXT)).joinToString(": ").takeIf { it.isNotEmpty() }?.let { clean(it, MAX_TEXT) }
    return Shown(title, text, publicTitle(name))
  }

  /** A message the fallback listener heard (NotifyService.kt), as the device's detail lets it say: its title, text and
   *  inbox line. None: the applet and "Something new"; sender: who; preview: who, where and the first words. */
  fun fallback(detail: Detail, app: String, author: String, roomName: String?, gist: String): Triple<String, String, String> = when (detail) {
    Detail.NONE -> Triple("${frame(app)} · Something new", "New message", "New message")
    Detail.SENDER -> Triple(author, "New message", author)
    Detail.PREVIEW -> Triple("$author in ${roomName ?: "a room"}", gist, "$author: $gist")
  }

  /** A gateway's message (payload v1, kind 9) as the detail lets it say: its title and text. None: the applet and
   *  "Something new", no room; else the room's name, when known, and why it came. */
  fun gatewayShown(detail: Detail, app: String, roomName: String?, mention: Boolean): Pair<String, String> =
    if (detail == Detail.NONE) Pair("${frame(app)} · Something new", "New message")
    else Pair(if (roomName != null) "A message for you in $roomName" else "A message for you", if (mention) "It names you" else "From someone you listen for")

  /** A count changed (a signal) as the detail lets it say: its title and text. None: the applet and "Something new",
   *  with neither the count nor the signal's own words; else "Ideas · 2 new" over those words. */
  fun signalShown(detail: Detail, name: String, count: Int, label: String?): Pair<String, String?> =
    if (detail == Detail.NONE) Pair("${frame(name)} · Something new", null) else Pair("$name · $count new", label)

  fun testShown(name: String) = Shown("${frame(name)} · Test notification", "It reached this phone.", publicTitle(name))

  /** The notification's tag: `<subject>/<thread>`. */
  fun tag(env: Envelope): String = if (env.thread != null) "${env.subject}/${env.thread}" else env.subject

  /** Read on another device already: at or before its thread's mark, or its whole subject's (a read without a thread). */
  fun readAlready(marks: Marks, env: Envelope): Boolean = marks.stale(tag(env), env.ts) || marks.stale(env.subject, env.ts)

  /** A notice that waited more than five minutes on its way: shown without a sound. */
  const val LATE_S = 300L
  fun late(ts: Long, nowS: Long): Boolean = nowS - ts > LATE_S

  // ── read-up-to marks ──

  /** Each thread's read-up-to time (seconds), the newest MAX kept. */
  class Marks(raw: String?) {
    companion object { const val MAX = 200 }
    private val m = LinkedHashMap<String, Long>()
    init {
      try {
        val o = JSONObject(raw ?: "{}")
        val keys = o.keys()
        while (keys.hasNext()) { val k = keys.next(); val v = o.opt(k) as? Number ?: continue; m[k] = v.toLong() }
      } catch (e: Exception) { }
      trim()
    }
    private fun trim() { while (m.size > MAX) m.remove(m.keys.first()) }
    /** Read on another device already: at or before the thread's mark. */
    fun stale(tag: String, ts: Long): Boolean { val at = m[tag] ?: return false; return at >= ts }
    fun mark(tag: String, ts: Long) {
      val was = m.remove(tag)
      m[tag] = maxOf(was ?: ts, ts)
      trim()
    }
    fun json(): String = JSONObject(m as Map<*, *>).toString()
    val size get() = m.size
  }
}
