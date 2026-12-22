package computer.parachute.app

// Payload v2 on the phone (PushV2.kt): the envelope read as packages/push/src/shape.ts writes it, senders matched by
// instance and `to`, the device's detail capped by the sender's, what a locked screen shows, and read-up-to marks.
//   (in src-tauri/gen/android)  ./gradlew :app:testUniversalDebugUnitTest --tests '*PushV2Test*'

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class PushV2Test {
  private val me = "a".repeat(64)
  private fun env(extra: String = "") = JSONObject("""{"v":2,"kind":"notice","subject":"Z2lkLW9mLWRvb3I","to":"$me","thread":"t1","id":"m1","ts":1700000000$extra}""")

  @Test fun readsTheEnvelopeAsShapeWritesIt() {
    val e = PushV2.parse(env(""","at":"m_1","from":{"name":"Ana","vault":"uni"},"title":"Lunch?","body":"Shall we","badge":3"""))!!
    assertEquals(PushV2.Kind.NOTICE, e.kind)
    assertEquals("Z2lkLW9mLWRvb3I/t1", PushV2.tag(e))
    assertEquals("Ana", e.from)
    assertEquals("m_1", e.at)
    assertEquals(3, e.badge)
    // a field this build doesn't know rides along unread
    assertNotNull(PushV2.parse(env(""","later":{"x":1}""")))
    for (k in listOf("read", "test")) assertNotNull(k, PushV2.parse(JSONObject(env().toString().replace("notice", k))))
    assertNotNull(PushV2.parse(JSONObject(env(""","signal":"unread","count":2""").toString().replace("notice", "signal"))))
  }

  @Test fun dropsWhatIsntAnEnvelope() {
    val bad = listOf(
      """{"v":1,"kind":"notice","subject":"s","to":"$me","thread":"t","id":"i","ts":1}""",
      """{"v":2.5,"kind":"notice","subject":"s","to":"$me","thread":"t","id":"i","ts":1}""",
      """{"v":2,"kind":"shout","subject":"s","to":"$me","thread":"t","id":"i","ts":1}""",
      """{"v":2,"kind":"notice","subject":"has words","to":"$me","thread":"t","id":"i","ts":1}""",
      """{"v":2,"kind":"notice","subject":"s","to":"$me","id":"i","ts":1}""",
      """{"v":2,"kind":"notice","subject":"s","to":"$me","thread":"t","id":"i","ts":-1}""",
      """{"v":2,"kind":"notice","subject":"s","to":"$me","thread":"t","id":"i","ts":1.5}""",
      """{"v":2,"kind":"notice","subject":"s","to":"$me","thread":"t","id":"i","ts":1,"from":"Ana"}""",
      """{"v":2,"kind":"notice","subject":"s","to":"$me","thread":"t","id":"i","ts":1,"title":5}""",
      """{"v":2,"kind":"notice","subject":"s","to":"$me","thread":"t","id":"i","ts":1,"count":-2}""",
      """{"v":2,"kind":"notice","subject":"s","to":"$me","thread":"t","id":"i","ts":1,"at":"a b"}""",
      """{"v":2,"kind":"signal","subject":"s","to":"$me","thread":"t","id":"i","ts":1,"signal":"unread"}""",
    )
    for (b in bad) assertNull(b, PushV2.parse(JSONObject(b)))
    assertNull(PushV2.parse(null))
    // a read may name the whole subject
    assertEquals("s", PushV2.parse(JSONObject("""{"v":2,"kind":"read","subject":"s","to":"$me","id":"i","ts":1}"""))?.let { PushV2.tag(it) })
  }

  private val senders = JSONArray()
    .put(JSONObject().put("kind", "door").put("origin", "https://door.example").put("gateway", "https://door.example/push/").put("subject", "Z2lkLW9mLWRvb3I").put("name", "Mail").put("me", me).put("detail_ceiling", "sender").put("open", "/v/uni/a/01MAIL"))
    .put(JSONObject().put("kind", "hub").put("origin", "https://hub.example").put("gateway", "https://hub.example/account/push/").put("account_id", "acct_1").put("name", "hub.example").put("detail_ceiling", "preview").put("vapid", "B").put("key_id", "k1"))
    .put(JSONObject().put("kind", "carrier-pigeon").put("origin", "x").put("gateway", "x").put("name", "x").put("detail_ceiling", "none"))
    .put("not a row")
    .put(JSONObject().put("kind", "door").put("name", "no gateway").put("detail_ceiling", "none"))
    .toString()
  private val origin: (String) -> String? = { g -> PushV2.instanceFor(g) }

  @Test fun aPushCountsOnlyForTheSenderOwningItsInstanceAndPushingToItsKey() {
    val list = PushV2.senders(senders)
    assertEquals("a row of an unknown kind, or that doesn't read, is skipped", listOf("door", "hub"), list.map { it.kind })
    val e = PushV2.parse(env())!!
    assertEquals("Mail", PushV2.senderFor(list, "https://door.example", e, origin)?.name)
    assertNull("another sender's instance", PushV2.senderFor(list, "https://hub.example", e, origin))
    assertNull("another key's", PushV2.senderFor(list, "https://door.example", e.copy(to = "b".repeat(64)), origin))
    assertNull("another applet's subject on the door", PushV2.senderFor(list, "https://door.example", e.copy(subject = "other"), origin))
    assertEquals("hub.example", PushV2.senderFor(list, "https://hub.example", e.copy(to = "acct_1", subject = "anything"), origin)?.name)
    assertEquals(emptyList<PushV2.Sender>(), PushV2.senders("{not json"))
    assertEquals(emptyList<PushV2.Sender>(), PushV2.senders(null))
  }

  @Test fun theDeviceDetailIsCappedAndALockedScreenShowsOnlyTheFrame() {
    val e = PushV2.parse(env(""","from":{"name":"Ana"},"title":"Lunch?","body":"Shall we meet at noon\nby the river‮?""""))!!
    assertEquals(PushV2.Detail.SENDER, PushV2.cap(PushV2.Detail.PREVIEW, PushV2.Detail.SENDER))
    assertEquals(PushV2.Detail.NONE, PushV2.cap(PushV2.Detail.NONE, PushV2.Detail.PREVIEW))
    val none = PushV2.shown("Mail", e, PushV2.Detail.NONE)
    assertEquals("Mail · Something new", none.title)
    assertNull(none.text)
    val sender = PushV2.shown("Mail", e, PushV2.Detail.SENDER)
    assertEquals("Mail · Ana", sender.title)
    assertNull("no title or body words", sender.text)
    val preview = PushV2.shown("Mail", e, PushV2.Detail.PREVIEW)
    assertEquals("Mail · Ana", preview.title)
    assertEquals("Lunch?: Shall we meet at noon by the river?", preview.text)
    for (s in listOf(none, sender, preview)) assertEquals("Mail · New notification", s.publicTitle)
    // nothing from the push reaches the locked screen, whatever its words
    for (s in listOf(none, sender, preview)) assertFalse(s.publicTitle.contains("Ana") || s.publicTitle.contains("Lunch"))
    // without a sender's name, sender detail is the frame alone
    assertEquals("Mail · Something new", PushV2.shown("Mail", e.copy(from = null), PushV2.Detail.SENDER).title)
    // bounded
    val long = PushV2.shown("Mail", e.copy(body = "x".repeat(1000)), PushV2.Detail.PREVIEW).text!!
    assertTrue(long.codePointCount(0, long.length) <= PushV2.MAX_TEXT && long.endsWith("…"))
    assertEquals("Mail · Test notification", PushV2.testShown("Mail").title)
  }

  @Test fun readUpToMarksDropWhatWasReadAndStayBounded() {
    val m = PushV2.Marks(null)
    assertFalse(m.stale("s/t", 100))
    m.mark("s/t", 100)
    assertTrue("at the mark", m.stale("s/t", 100))
    assertTrue("before it", m.stale("s/t", 99))
    assertFalse("after it", m.stale("s/t", 101))
    m.mark("s/t", 50)
    assertTrue("a mark never moves back", m.stale("s/t", 100))
    val back = PushV2.Marks(m.json())
    assertTrue(back.stale("s/t", 100))
    for (i in 0 until 500) back.mark("s/$i", i.toLong())
    assertEquals(PushV2.Marks.MAX, back.size)
    assertFalse("the oldest go first", back.stale("s/0", 0))
    assertTrue(back.stale("s/499", 499))
    assertEquals(0, PushV2.Marks("{not json").size)
  }

  @Test fun aReadOfTheWholeSubjectStopsEachOfItsThreads() {
    val m = PushV2.Marks(null)
    val notice = PushV2.parse(env())!!.copy(ts = 90)
    assertFalse(PushV2.readAlready(m, notice))
    val read = PushV2.parse(JSONObject("""{"v":2,"kind":"read","subject":"Z2lkLW9mLWRvb3I","to":"$me","id":"r1","ts":100}"""))!!
    m.mark(PushV2.tag(read), read.ts)
    assertTrue("a thread's notice before the subject's read", PushV2.readAlready(m, notice))
    assertFalse("after it", PushV2.readAlready(m, notice.copy(ts = 101)))
    assertFalse("another subject", PushV2.readAlready(m, notice.copy(subject = "other")))
  }

  @Test fun aLateNoticeIsQuiet() {
    assertFalse(PushV2.late(1000, 1000 + 300))
    assertTrue(PushV2.late(1000, 1000 + 301))
  }

  @Test fun wordsAreOnePlainLine() {
    assertEquals("a b c", PushV2.clean(" a\n\tb\u0000 c ", 10))
    assertEquals("ab", PushV2.clean("a​b‮", 10))
    assertNull(PushV2.clean("​\n", 10))
    assertEquals("abcd…", PushV2.clean("abcdefgh", 5))
    // whole characters: an emoji isn't cut in half
    assertEquals("😀😀…", PushV2.clean("😀😀😀😀", 3))
  }

  @Test fun theFallbackListenerSaysOnlyWhatTheDetailLets() {
    val none = PushV2.fallback(PushV2.Detail.NONE, "Rooms", "Ana", "Garden", "Lunch at noon?")
    assertEquals(Triple("Rooms · Something new", "New message", "New message"), none)
    val sender = PushV2.fallback(PushV2.Detail.SENDER, "Rooms", "Ana", "Garden", "Lunch at noon?")
    assertEquals(Triple("Ana", "New message", "Ana"), sender)
    for (t in listOf(none, sender)) assertFalse(t.toList().any { it.contains("Lunch") || it.contains("Garden") })
    assertEquals(Triple("Ana in Garden", "Lunch at noon?", "Ana: Lunch at noon?"), PushV2.fallback(PushV2.Detail.PREVIEW, "Rooms", "Ana", "Garden", "Lunch at noon?"))
  }

  @Test fun aGatewayMessageWithDetailNoneNamesNoRoom() {
    val none = PushV2.gatewayShown(PushV2.Detail.NONE, "Rooms", "Garden", true)
    assertEquals(Pair("Rooms · Something new", "New message"), none)
    assertEquals(Pair("A message for you in Garden", "It names you"), PushV2.gatewayShown(PushV2.Detail.SENDER, "Rooms", "Garden", true))
    assertEquals(Pair("A message for you", "From someone you listen for"), PushV2.gatewayShown(PushV2.Detail.PREVIEW, "Rooms", null, false))
  }

  @Test fun aCountWithDetailNoneSaysNeitherTheCountNorItsWords() {
    val none = PushV2.signalShown(PushV2.Detail.NONE, "Ideas", 7, "Ideas to look at")
    assertEquals(Pair("Ideas · Something new", null), none)
    assertFalse(none.first.contains("7"))
    assertEquals(Pair("Ideas · 7 new", "Ideas to look at"), PushV2.signalShown(PushV2.Detail.SENDER, "Ideas", 7, "Ideas to look at"))
    // a sender's ceiling of none holds a device set to preview to none
    assertEquals("Ideas · Something new", PushV2.signalShown(PushV2.cap(PushV2.Detail.PREVIEW, PushV2.Detail.NONE), "Ideas", 7, null).first)
  }
}
