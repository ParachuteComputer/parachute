// The code injected into every sealed frame, after the CSP meta: `window.uni`, also named `window.parachute`.
// Copied from the Uni app (src/interface/kits/frameKit.ts) so one applet note runs in both apps; chat and note.open are
// left out (this app has no rooms), and `open` is new. It runs inside the frame, so it is a string. Kept free of
// backticks and `${`.
//   uni.ready()                      → Promise of the host's context: {contract, applet: {id, name}, access, services, theme, open?, launch?}
//                                      `open`: {note: {id, path}, screen} when the app opened a note in this applet.
//                                      The Uni app never sends it: an applet must work without it.
//   uni.onOpen(cb)                   → cb({note, screen}) now (if the app opened a note) and whenever it opens another.
//   uni.shown() / uni.onShown(cb)    → whether it is on screen; cb(true|false) when that changes. The app keeps an applet
//                                      running while the person is elsewhere (shell/kept.tsx); hidden, it gets no tap,
//                                      and what only a person looking should do (mark a message read) waits.
//   uni.frameFetch(url, init)        → fetch over the frame (pfr envelope), what VaultClient uses
//   uni.onBack(cb, label)            → while held, the app's Back (its bar's ‹, the browser's and the phone's Back) calls
//                                      the newest cb rather than leaving: an applet's own screens close first, each a step
//                                      of the app's history (modules/back.ts). `label` names where that Back goes
//                                      ("Kitchen"): the app's bar says it, "‹ Kitchen". Returns off()
//   uni.onFresh(cb)                  → cb({ vaults }) when the vault's answer to a read differs from what it was answered with
//                                      (vaults: true when it is which vaults the person reaches that changed, told to
//                                      Parachute's own Vault):
//                                      while one is listening, the shell may answer a read at once from what it read
//                                      before, and ask the hub behind it (T-476). The React kit's Page listens with its
//                                      onRefresh, so a page drawn from that copy is drawn again from the hub's answer.
//   uni.reach() / uni.onReach(cb)    → {offline, at}: whether the shell can reach this applet's vaults now, and when the
//                                      oldest copy it answered this frame's reads from was read (ms; null: none). cb(it)
//                                      when that changes. The React kit's Page says it in one quiet line while offline
//                                      (T-679). An app before 12-10 has neither: check they are there
//   uni.VaultClient / uni.vault      → surface-client's VaultClient on frameFetch, with the record-worded calls
//                                      queryRecords/getRecord/createRecord/createRecords/updateRecord/updateRecords (body, fields) beside its own
//   uni.vault.watch(folder, cb)      → cb({upsert} | {remove}) as records under one of its read folders change
//   uni.vault.queue(record, {after}) → (T-679) a write kept on this device until its vault can be reached, sent by the shell:
//                                      a new record {path, body, types, tags, fields} (its id the device's) or a change
//                                      {id, body, fields, types: {add, remove}, tags, if_updated_at} to one read here.
//                                      Resolves {id, path, waiting: true} once kept on disk; getRecord(id) answers a new
//                                      one at once. uni.vault.queued() → its items [{id, record, kind, path, state, madeAt,
//                                      last}]; uni.onQueued(cb) → cb(items) as they change. An app before 12-11 has neither
//   uni.jobs.leave(o) / .watch(job, cb) → a job record for a helper the owner runs, and its progress (docs/design/JOBS.md)
//   uni.theme.get() / .on(cb)        → the app's look (src/theme): every token is also a CSS var --<key> on <html>
//   uni.signal(id, count)            → its own number for a signal its record declares: the bar's count (modules/signals.ts)
//   uni.app.recent/pins/open         → what it may ask of the app (modules/app.ts), new here: the Uni app has none
//   uni.app.open(href, launch?)      → (open) during a tap; `launch` {room?, event?, record?, thread?, at?} opens an applet
//                                      there: it hears them as its launch (an app before 12-09 refuses a launch)
//   uni.app.links(links, from)       → (open) what each note link leads to: "note", "away" or null (links/resolve.ts);
//                                      the React kit's Link, Linked, Note and `link` use it: an applet needn't
//   uni.app.follow(link, {from, choose}) → (open) open what a note link leads to, during a tap: whether it went
//   uni.app.address(noteId)          → (open) the note's address in the applet's own vault: how a link to it is written
//   uni.app.openLink(url)            → (links) an http/https/mailto address in the browser, during a tap: whether it went
//   uni.app.picture(url)             → (pictures) a web picture the shell fetched: {type, bytes}
//   uni.app.save(name, bytes, type)  → (save) a file into Downloads, during a tap: {saved: name}
//   uni.app.pick({accept, multiple}) → (attach) the shell's own picker, during a tap: [{name, type, bytes}], [] for none;
//                                    with bytes: false, [{name, type, size, file}] (`file` a handle, for vault.upload)
//                                      or when the shell makes the session again
//   uni.voice.record({max_s})        → (reach: [voice]) the shell's recorder, during a tap: {bytes, type, duration}
//                                      on Send, the whole of it (a long one also `parts`, its pieces), null on Cancel or when the
//                                      shell makes the session again. No length unless max_s says one
//   uni.voice.record({note})         → the same, made a note: note(body, at) makes the record (yours: its path, its
//                                      fields) once a part of it is whole, and each part goes onto it as it is, so its
//                                      words come while it records. On Send, however short: {note, type, duration,
//                                      parts}, the sound kept on the device until the vault has it. Refused, it rejects
//                                      with `kept: true`: the app keeps it on this screen with Send again (voice.onSent)
//                                      (docs/design/KEYRING.md "Voice, files, links, storage")
//   uni.voice.start({name}) / pause() / resume() / stop() / now() / recordings() / part(id, n) / rename(id, name) /
//   remove(id) / onLive(cb)          → the long recorder (modules/voice.ts): kept on the device as it is heard
//   uni.voice.onSent(cb)             → a voice note's recording sent again (Send again) is on its note: {note, recording, type, duration}
//   uni.vault.attachRecording(noteId, recording, {transcribe, onProgress}) → a long recording onto a note, part by part
//   uni.storage.get/set/keys         → (storage) a little JSON kept by the shell on this device for it, 256 KB in all (a
//                                      value of any size within it: set sends it as bytes)
//   uni.storage.setFile/getFile/fileKeys → (storage) files kept on this device until it lets them go (what it hasn't
//                                      sent yet: a recording, a picture), 25 MB each, 100 MB in all
//   uni.saved.get(key) / .set(key, value) / .all() / .flush() → what it saves on this device as the person goes (drafts,
//                                      the screen it was on): handed back in ready, so get() answers at once after it;
//                                      set() reaches the shell 250 ms after the last change (a second at most while
//                                      typing; at once when the applet is hidden), which writes it to disk. A null value
//                                      removes the key; keys are 1 to 100 plain characters. Where the page was scrolled
//                                      is kept by itself. The React kit's useSaved is built on it.
//   uni.vault.attach(noteId, bytes, type, {transcribe}) → a file onto a note it may change, through the hub
//   uni.vault.file(id, path)         → a picture attached to a record in its folders, as a Blob (path as its words link
//                                      it, /api/storage/…): the kit's Note asks it by itself when given the record's id
//   uni.vault.upload(noteId, file, {onProgress}) → a file picked with app.pick({bytes: false}) onto a note it may change, in
//                                    pieces, carried by the shell: the note's `upload` field {name, type, size, parts}
//   uni.vault.attachFrom(noteId, fromId, path) → a picture attached to a record it reads, attached to one it may change too
//   uni.services.*                   → the servers it declared (docs/design/SERVICES.md); card/answer/secret: Uni's
//                                      approvals, with the approval key (docs/design/KEYRING.md)
//   uni.props() / uni.onProps(cb)    → a component's props (plain data from the page's record), and later changes
// On a page with embeds (docs/design/EMBED.md), `ready` says `page: {embeds: [names]}`, and in an embedded component's
// frame `page: {sized: true}`: the kit then reports the frame's content height (`page.layout`), and nothing else. The
// shell sets the frame's height from it; the embeds sit under the host's content.
// In-page #anchor links scroll in place.
// Calls and frame-fetches wait in one line, 8 out at once (the shell's limit); a busy refusal is tried again, unseen.

export const FRAME_KIT = String.raw`(function () {
  var pending = {}, fetches = {}, n = 0, themeCbs = [], openCbs = [], propsCbs = [], theme = null, opened = null, props = {}, readyRes;
  var uploadCbs = {}, recordingCbs = {}, liveCbs = [], sentCbs = [], sentLater = [], voiceNotes = {}, noteSend = null;
  var svcSubs = {}, vaultWatches = {}, folderWatches = {}, svcStatus = [], launchCbs = [], shownNow = true, shownCbs = [], freshCbs = [], pageRefreshCbs = [], backCbs = [];
  var reachNow = { offline: false, at: null }, reachCbs = [], queuedCbs = [], vaultsQueuedCbs = [], audioNow = null, audioCbs = [];
  function applyReach(r) {
    var next = { offline: !!(r && r.offline), at: r && typeof r.at === "number" && isFinite(r.at) ? r.at : null };
    if (next.offline === reachNow.offline && next.at === reachNow.at) return;
    reachNow = next;
    reachCbs.slice().forEach(function (f) { try { f({ offline: reachNow.offline, at: reachNow.at }); } catch (e) {} });
  }
  // how many it holds Back for (onBack): the shell is told each change (modules/back.ts), once a tick, so letting go
  // and holding again in one go (an effect run again) says nothing; "again", after a new session, says it anyway
  var backSaid = 0, labelSaid = null, backSoon = false;
  function holdBack(again) {
    if (again) backSaid = -1;
    if (backSoon) return;
    backSoon = true;
    Promise.resolve().then(function () {
      backSoon = false;
      var d = Math.min(backCbs.length, 100), top = backCbs[backCbs.length - 1], l = top ? top.l : null;
      if (d === backSaid && l === labelSaid) return;
      backSaid = d; labelSaid = l;
      call("back", "hold", l ? { depth: d, label: l } : { depth: d }).catch(function () {});
    });
  }
  // saved state (docs/WRITE-AN-APPLET.md "Saved state"): what the shell handed back, and what changed since it was sent
  // savedOn: the app hands saved state to this frame (an applet's own screen; an embed's has none)
  var savedVals = {}, savedDirty = null, savedTimer = null, savedFirst = 0, savedOn = false, SAVE_MS = 250, SAVE_MAX_MS = 1000, SCROLL = "parachute:scroll";
  var measuring = false, lastHeight = -1, queued = false;
  var readyP = new Promise(function (r) { readyRes = r; });
  // a note as the record words have it (its text the body, its data the fields)
  var asRecord = function (n) { if (!n || typeof n !== "object") return n; var r = {}; Object.keys(n).forEach(function (k) { r[k === "content" ? "body" : k === "metadata" ? "fields" : k] = n[k]; }); return r; };
  var readied = false;
  // the Look's own faces sent since the document was made (the fonts event)
  var lookFontsEl = null;
  // the person may take a while: a recording for as long as the person speaks and then Send, a file being chosen; and the shell may:
  // a Notion export is chosen, then its records written and up to 150 MB of its files uploaded one at a time
  // an Attachment's path is the hub's own, as listed (a stored name may hold a % or a #): sent as a link writes it, each
  // part encoded, as the shell reads a path (decoded once); a path given as a string is sent as it is
  function fileRef(file) {
    if (!file || typeof file !== "object") return file;
    return typeof file.path === "string" ? file.path.split("/").map(encodeURIComponent).join("/") : file.path;
  }
  function amongRefs(list) {
    if (!Array.isArray(list)) return undefined;
    return list.slice(0, 100).map(function (item) {
      if (typeof item === "string") return item;
      if (!item || typeof item !== "object") return null;
      var path = fileRef(item);
      if (typeof path !== "string") return null;
      return typeof item.recordId === "string" && item.recordId ? { recordId: item.recordId, path: path } : path;
    }).filter(function (x) { return x !== null; });
  }
  var WAITS = { "storage.setFile": 120000, "storage.getFile": 120000, "voice.record": 7 * 24 * 3600000, "app.pick": 3600000, "app.save": 120000, "vault.attach": 120000, "vault.attachments": 30000, "vault.detach": 30000, "vault.text": 120000, "vault.view": 60000, "vaults.view": 60000, "vaults.attach": 120000, "audio.play": 120000, "vaults.importNotion": 3600000, "vaults.addPack": 600000, "vaults.file": 120000, "vaults.attachments": 30000, "vault.file": 120000, "vault.attachFrom": 120000,
    // a picked file carried in pieces by the shell (docs/design/UPLOADS.md): 2 GB over a slow phone line takes hours
    "vault.upload": 8 * 3600000,
    // a long recording sent part by part (hours of sound over a slow line); the microphone's first ask, a part read
    "vault.attachRecording": 8 * 3600000, "voice.start": 120000, "voice.stop": 60000, "voice.part": 120000, "voice.recordings": 60000,
    // asked on the app's own sheet first (modules/vaults.ts askFirst): the person reads it as long as they like, and the
    // answer after their yes must still land (T-476 sims: an invite sent after 20 s on the sheet showed nothing)
    "vaults.invite": 3600000, "vaults.end": 3600000, "vaults.leave": 3600000, "vaults.copy": 3600000, "vaults.publish": 3600000, "vaults.revoke": 3600000,
    "vaults.readOnly": 3600000, "vaults.manage": 3600000, "vaults.giveKey": 3600000, "vaults.endReach": 3600000, "vaults.useAsWorkingRules": 3600000 };
  // bytes as an ArrayBuffer (what the shell takes), from an ArrayBuffer or a view of one
  function buf(b) { return b instanceof ArrayBuffer ? b : b && ArrayBuffer.isView(b) ? b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) : null; }
  function post(m) { parent.postMessage(m, "*"); }
  // The shell holds 8 of a frame's calls waiting at once (src/applet/contract.ts LIMITS.maxPending) and refuses the
  // rest. So the kit sends at most 8 and keeps the others in line; a refusal for being busy (too many waiting, too many
  // in ten seconds) goes back in line after a short wait, within the call's own time. An applet never sees one.
  var MAX_OUT = 8, line = [], out = 0, seq = 0, paused = false, pauseTimer = null;
  // what the person is waiting on goes ahead of the line: a tap's call (it needs the tap still fresh: a link, a file,
  // an answer to Uni's card, trusting its key, a secret), a post, the frame's height. One of the 8 places is kept for
  // these, so a tap is sent at once however many pictures and card checks are out.
  var FIRST = { "app.openLink": 1, "app.follow": 1, "app.save": 1, "app.pick": 1, "app.open": 1, "app.yourAccount": 1, "app.signInAgain": 1, "voice.record": 1, "voice.start": 1, "vault.view": 1, "vaults.view": 1, "audio.play": 1, "audio.pause": 1, "audio.resume": 1, "audio.seek": 1, "audio.stop": 1, "services.publish": 1, "services.sign": 1, "page.layout": 1, "page.title": 1, "page.refreshable": 1,
    "services.answer": 1, "services.trust": 1, "services.secret": 1, "services.forgetSecret": 1, "back.hold": 1 };
  // what must land in the order it was asked goes one at a time, each kind in a lane of its own: what the applet keeps
  // on the device (one store: a read is in the lane too, so it sees the writes asked before it), the frame's height
  // (the last one sent is the one that counts) and its private notes on a relay. A later one is never out while an
  // earlier one may still be refused for being busy and sent again. Posts keep no lane: one waiting on a slow relay
  // would hold a tap's post (an approval) past its tap.
  var LANE = { "storage.set": "kept", "storage.get": "kept", "storage.keys": "kept", "storage.setFile": "kept", "storage.getFile": "kept", "storage.fileKeys": "kept", "saved.put": "kept", "saved.all": "kept", "page.layout": "layout", "page.title": "title", "page.refreshable": "refreshable", "services.savePrivate": "private" }, lanes = {};
  function free(j) { if (j.lane && lanes[j.lane] === j) delete lanes[j.lane]; }
  function pump() {
    for (var i = 0; i < line.length;) {
      var j = line[i];
      if (j.table[j.id] !== j) { line.splice(i, 1); continue; }
      // a tap's call goes whenever a place is free; the rest leave one place free and wait out a pause (a tap's call the
      // shell already refused for being busy waits it out too)
      var tap = j.first && !j.tries;
      if (tap ? out >= MAX_OUT : paused || out >= MAX_OUT - 1) { if (!j.first) break; i++; continue; }
      if (j.lane && lanes[j.lane] && lanes[j.lane] !== j) { i++; continue; }
      line.splice(i, 1);
      if (j.lane) lanes[j.lane] = j;
      j.out = true; out++;
      if (!j.timed) { j.timed = true; timeout(j.table, j.id, j.rej, j.ms); }
      // what can't be sent (a parameter that can't be copied to the shell) fails at once, and frees its place
      try { post(j.msg); } catch (err) { j.out = false; out--; free(j); delete j.table[j.id]; j.rej(err); }
    }
  }
  // the line in the order things were asked, what the person waits on first (its own order kept too)
  function place(j) { var k = line.length; while (k > 0 && line[k - 1].seq > j.seq) k--; line.splice(k, 0, j); }
  function send(table, id, msg, ms, res, rej, first, lane) {
    var j = { table: table, id: id, msg: msg, ms: ms, res: res, rej: rej, tries: 0, out: false, timed: false, first: !!first, lane: lane || null, seq: (first ? -1e12 : 0) + (++seq) };
    table[id] = j;
    place(j);
    pump();
  }
  // its answer came: its place is free. A busy refusal goes back in line where it was (in the order it was asked; a
  // write keeps its lane, so no later write of its kind goes before it) and the whole line waits a little, growing
  // with its tries; else the call is settled.
  function answered(j, busy) {
    if (j.out) { j.out = false; out--; }
    if (busy) {
      j.tries++;
      place(j);
      paused = true; clearTimeout(pauseTimer);
      pauseTimer = setTimeout(function () { paused = false; pump(); }, Math.min(2000, 100 * Math.pow(2, j.tries)));
      return true;
    }
    free(j);
    delete j.table[j.id];
    return false;
  }
  function timeout(table, id, rej, ms) {
    setTimeout(function () {
      var j = table[id]; if (!j) return;
      delete table[id]; free(j);
      var was = j.out;
      if (was) { j.out = false; out--; }
      rej(new Error("timeout"));
      pump();
    }, ms || 20000);
  }
  // loose: outside its lane (the last save as the frame goes: nothing of this frame comes after it)
  function call(ns, method, params, loose) {
    return new Promise(function (res, rej) {
      var id = "k" + (++n);
      // a server can take a while (an upload, a relay's history): services calls wait longer; so do the person (a
      // recording for as long as the person speaks, a file being chosen) and a file going out
      var longAttach = (ns === "vault" && method === "attach" && params && (params.file || params.recording)) || (ns === "vaults" && method === "attach" && params && params.file);
      // (cleanImage longest: a voice note in Opus is converted to AAC there, and three hours of it take minutes on a phone)
      var ms = ns === "services" ? (method === "cleanImage" ? 3600000 : 120000) : longAttach ? 8 * 3600000 : WAITS[ns + "." + method] || 20000;
      send(pending, id, { uni: 1, id: id, ns: ns, method: method, params: params || {} }, ms, res, rej, FIRST[ns + "." + method] === 1, loose ? null : LANE[ns + "." + method]);
    });
  }
  function applyTheme(t) {
    theme = t; var r = document.documentElement.style;
    if (t && typeof t === "object") Object.keys(t).forEach(function (k) { if (/^[a-z][a-z-]*$/.test(k) && k !== "scheme" && k !== "density" && k !== "motion" && k !== "look" && k !== "corners" && k !== "daylight" && k !== "hour" && typeof t[k] === "string") r.setProperty("--" + k, t[k]); });
    if (t && (t.scheme === "light" || t.scheme === "dark")) r.setProperty("color-scheme", t.scheme);
    // the look by name, as on the shell's root
    if (t && typeof t.look === "string" && /^[a-z]+$/.test(t.look)) document.documentElement.setAttribute("data-look", t.look);
    if (t && (t.daylight === true || t.daylight === "true" || t.daylight === false || t.daylight === "false")) document.documentElement.setAttribute("data-daylight", (t.daylight === true || t.daylight === "true") ? "true" : "false");
    if (t && typeof t.corners === "string" && /^[a-z]+$/.test(t.corners)) document.documentElement.setAttribute("data-corners", t.corners);
    // still: nothing in the kit moves (theme.ts MOTION_CSS reads this mark)
    if (t && (t.motion === "flowing" || t.motion === "still")) document.documentElement.setAttribute("data-motion", t.motion);
    themeCbs.forEach(function (f) { try { f(t); } catch (e) {} });
  }
  function applyOpen(o) {
    if (!o || !o.note) return;
    opened = o;
    openCbs.slice().forEach(function (f) { try { f(o); } catch (e) {} });
  }
  function applyProps(p) {
    props = p && typeof p === "object" ? p : {};
    propsCbs.slice().forEach(function (f) { try { f(props); } catch (e) {} });
  }
  // the frame's content height, sent when it changes (at most once a frame)
  function measure() {
    queued = false;
    var b = document.body; if (!b) return;
    var cs = getComputedStyle(b);
    var height = Math.ceil(Math.max(b.scrollHeight, b.getBoundingClientRect().height) + (parseFloat(cs.marginTop) || 0) + (parseFloat(cs.marginBottom) || 0));
    if (height === lastHeight) return;
    lastHeight = height;
    call("page", "layout", { height: height }).catch(function () {});
  }
  function queue() { if (!queued) { queued = true; requestAnimationFrame(measure); } }
  function startMeasuring() {
    if (measuring) return; measuring = true;
    // the page is drawn at its content's height: the kit's parts read this (a Drawer opens in place)
    document.documentElement.setAttribute("data-sized", "");
    var st = document.createElement("style");
    st.textContent = "html,body{height:auto!important;min-height:0!important;overflow:hidden!important}";
    document.head.appendChild(st);
    var go = function () {
      if (!document.body) { setTimeout(go, 20); return; }
      try { new ResizeObserver(queue).observe(document.body); } catch (e) {}
      try { new MutationObserver(queue).observe(document.body, { childList: true, subtree: true, attributes: true }); } catch (e) {}
      addEventListener("load", queue, true);
      queue();
    };
    go();
  }
  // what changed goes in batches of at most 64 keys; the keys of a batch that failed to be written go back in line, each
  // with the value it holds now (never the one the failed batch carried: a newer one may have been kept since), so a
  // draft is never dropped by one failed write and never put back by one
  // leaving: the frame is going (pagehide): what changed is sent now, not behind a save still out, since a frame
  // that is gone sends nothing later
  function savedFlush(leaving) {
    if (savedTimer) { clearTimeout(savedTimer); savedTimer = null; }
    savedFirst = 0;
    if (!savedDirty || !savedOn) return Promise.resolve(null);
    var all = savedDirty, keys = Object.keys(all); savedDirty = null;
    var sends = [];
    for (var i = 0; i < keys.length; i += 64) {
      var part = {}; keys.slice(i, i + 64).forEach(function (k) { part[k] = all[k]; });
      sends.push(call("saved", "put", { bytes: new TextEncoder().encode(JSON.stringify(part)).buffer }, leaving === true).then(null, (function (part) { return function (e) {
        try { console.warn("saved: " + (e && e.message)); } catch (x) {}
        // only what may pass next time goes back in line (the disk, a busy shell, no answer); a refusal for what it is
        // (a bad key or value, a full store) would block every later save, so it is dropped, said once in the console
        var code = e && e.code;
        if (code && code !== "failed" && code !== "rate_limited" && code !== "too_many_pending") return null;
        savedDirty = savedDirty || {};
        Object.keys(part).forEach(function (k) { if (!Object.prototype.hasOwnProperty.call(savedDirty, k)) savedDirty[k] = Object.prototype.hasOwnProperty.call(savedVals, k) ? savedVals[k] : null; });
        if (!savedTimer) savedTimer = setTimeout(savedFlush, SAVE_MAX_MS);
        return null;
      }; })(part)));
    }
    return Promise.all(sends).then(function () { return null; });
  }
  function savedSet(key, value) {
    if (typeof key !== "string" || !key || key.length > 100 || /[\u0000-\u001f\u007f\u2028\u2029]/.test(key)) throw new TypeError("saved needs a key of 1 to 100 plain characters");
    // the kit holds what is saved in plain objects, where this one name would be the object's own workings, not a key
    if (key === "__proto__") throw new TypeError("saved can't keep a key named __proto__");
    var v = value === undefined ? null : value;
    if (v !== null) { var text = JSON.stringify(v); if (text === undefined) throw new TypeError("saved keeps JSON"); v = JSON.parse(text); }
    if (v === null) delete savedVals[key]; else savedVals[key] = v;
    (savedDirty = savedDirty || {})[key] = v;
    // 250 ms after the last change, and never more than a second after the first: one call while typing, not four
    var now = Date.now(); if (!savedFirst) savedFirst = now;
    if (savedTimer) clearTimeout(savedTimer);
    savedTimer = setTimeout(savedFlush, Math.max(0, Math.min(SAVE_MS, savedFirst + SAVE_MAX_MS - now)));
  }
  // where the page was scrolled: kept as the person scrolls, put back once when the page is tall enough again
  var scrollBack = null;
  function restoreScroll() {
    var want = savedVals[SCROLL]; if (typeof want !== "number" || want <= 0) return;
    var until = Date.now() + 4000, done = false;
    function tryIt() {
      if (done || Date.now() > until) return;
      // a page that says where it opens (the kit Page with a start: Home at its top) opens there, not where it was left
      if (document.querySelector(".pa-page[data-start]")) { done = true; return; }
      if (document.documentElement.scrollHeight - innerHeight >= want) { scrollTo(0, want); done = true; return; }
      setTimeout(tryIt, 100);
    }
    scrollBack = function () { done = true; };
    tryIt();
  }
  addEventListener("scroll", function () { if (savedOn) savedSet(SCROLL, Math.round(scrollY) || null); }, { passive: true });
  // the person scrolling first wins over putting the old place back
  addEventListener("wheel", function () { if (scrollBack) scrollBack(); }, { passive: true });
  addEventListener("touchstart", function () { if (scrollBack) scrollBack(); }, { passive: true });
  // nothing waits on a way out, but where there is a moment, what changed goes now
  addEventListener("visibilitychange", function () { if (document.visibilityState === "hidden") savedFlush(); });
  addEventListener("pagehide", function () { savedFlush(true); });
  // words the person typed that are still in a field: the shell is told when that changes (modules/editing.ts), so a
  // newer version of this applet waits for their tap instead of taking the words away. Only on an applet's own screen
  // (savedOn); judged again after anything that could change it, once a tick
  var typedIn = [], editingSaid = false, editingSoon = false;
  // looked at on every key, so it stops at the first word: a long journal costs what a short one does
  function holdsWords(el) {
    if (!el.isConnected) return false;
    if (el.isContentEditable) {
      var w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT), t;
      while ((t = w.nextNode())) if (/\S/.test(t.data)) return true;
      return false;
    }
    return typeof el.value === "string" && /\S/.test(el.value);
  }
  function tellEditing() {
    if (editingSoon) return;
    editingSoon = true;
    setTimeout(function () {
      editingSoon = false;
      typedIn = typedIn.filter(function (el) { return el.isConnected; });
      var now = savedOn && typedIn.some(holdsWords);
      if (now === editingSaid) return;
      editingSaid = now;
      call("editing", "now", { editing: now }).catch(function () {});
    }, 0);
  }
  addEventListener("input", function (e) {
    var el = e.target;
    if (el && typedIn.indexOf(el) < 0 && (el.isContentEditable || el.tagName === "TEXTAREA" || (el.tagName === "INPUT" && !/^(checkbox|radio|range|color|file|button|submit|reset|image|hidden)$/i.test(el.type || "")))) typedIn.push(el);
    tellEditing();
  }, true);
  ["change", "focusout", "click", "submit", "keyup"].forEach(function (k) { addEventListener(k, tellEditing, true); });
  addEventListener("blur", tellEditing);
  addEventListener("visibilitychange", tellEditing);
  addEventListener("message", function (e) {
    if (e.source !== parent) return;
    var m = e.data; if (!m || typeof m !== "object") return;
    if (m.pfr === 1) {
      var f = fetches[m.id]; if (!f) return;
      if (!answered(f, m.status === 429 && (m.statusText === "too_many_pending" || m.statusText === "rate_limited"))) {
        try { f.res(new Response(m.body, { status: m.status, statusText: m.statusText, headers: m.headers })); } catch (err) { f.rej(err); }
      }
      pump();
      return;
    }
    if (m.uni !== 1) return;
    if (m.event === "ready") {
      // a session made again under this page: the shell closed the old one's recorder or picker with it and drops its
      // replies, so a recording or a pick it held is settled now as "none" (a Cancel), not at its own timeout (an hour,
      // with Record held pressed meanwhile). Nothing else is touched: a write or a subscription may have reached the
      // shell, and keeps its own timeout and retry
      if (readied) {
        Object.keys(pending).forEach(function (id) {
          var j = pending[id], what = j.msg.ns + "." + j.msg.method;
          var isFileUpload = what === "vault.upload" || ((what === "vault.attach" || what === "vaults.attach") && j.msg.params && j.msg.params.file);
          if (!j.out || (what !== "voice.record" && what !== "app.pick" && !isFileUpload)) return;
          delete pending[id]; free(j); j.out = false; out--;
          // an upload the old session was carrying stopped with it: what landed is on the record, for a resume
          if (isFileUpload) { j.rej(new Error("the upload stopped: pick the file again to go on")); return; }
          j.res(what === "app.pick" ? [] : null);
        });
        pump();
      }
      readied = true;
      if (m.data && m.data.saved && typeof m.data.saved === "object") { savedOn = true; savedVals = m.data.saved; restoreScroll(); }
      if (m.data && m.data.theme) applyTheme(m.data.theme);
      if (m.data && m.data.props) applyProps(m.data.props);
      if (m.data && m.data.reach) applyReach(m.data.reach);
      // booted while hidden: what read shown() before ready (a component's first render) hears the change
      if (m.data && typeof m.data.shown === "boolean" && m.data.shown !== shownNow) { shownNow = m.data.shown; shownCbs.slice().forEach(function (f) { try { f(shownNow); } catch (e) {} }); }
      // a session made again while it holds Back: the new one is told
      if (backCbs.length) holdBack(true);
      readyRes(m.data);
      if (m.data && m.data.open) applyOpen(m.data.open);
      if (m.data && m.data.page && (m.data.page.sized || m.data.page.embeds)) startMeasuring();
      return;
    }
    if (m.event === "props") { applyProps(m.data); return; }
    if (m.event === "theme") { applyTheme(m.data); return; }
    // the person's stylesheet (checked by the shell, in @layer parachute.theme): set again in its element, or emptied.
    // Only a frame the shell gave one has the element (an applet's own screen); any other leaves this unheard
    if (m.event === "sheet") { var sh = document.getElementById("pa-sheet"); if (sh && typeof m.data === "string" && sh.textContent !== m.data) sh.textContent = m.data; return; }
    // the look's own faces beyond those the document was made with (applet/frame.tsx sendFonts): another Look's, or its
    // chunk just loaded; "" when they are the document's again. In the kit's own element (never one of the applet's with
    // the id), ahead of every style in the head, so a face the applet defines under the same name still wins (and the
    // document's own faces over these: a family two Looks share is one module, theme/fonts/, so the same either way)
    if (m.event === "fonts") { if (!lookFontsEl) { lookFontsEl = document.createElement("style"); lookFontsEl.id = "pa-look-fonts"; } if (!lookFontsEl.isConnected) document.head.insertBefore(lookFontsEl, document.head.querySelector("style")); if (typeof m.data === "string" && lookFontsEl.textContent !== m.data) lookFontsEl.textContent = m.data; return; }
    if (m.event === "open") { applyOpen(m.data); return; }
    if (m.event === "back") { var b = backCbs[backCbs.length - 1]; if (b) { try { b.f(); } catch (e) {} } return; }
    // a tap on its place on the bar while it is in front: its top (its own screens were closed by Back first)
    if (m.event === "top") { try { window.scrollTo(0, 0); } catch (e) {} return; }
    if (m.event === "vault.reach") { applyReach(m.data); return; }
    if (m.event === "vault.queued") { var ql = Array.isArray(m.data) ? m.data : []; queuedCbs.slice().forEach(function (f) { try { f(ql); } catch (e) {} }); return; }
    if (m.event === "vault.fresh") { var fw = { vaults: !!(m.data && m.data.vaults) }; freshCbs.slice().forEach(function (f) { try { f(fw); } catch (e) {} }); return; }
    if (m.event === "page.refresh") { pageRefreshCbs.slice().forEach(function (f) { try { f(); } catch (e) {} }); return; }
    if (m.event === "launch") { launchCbs.slice().forEach(function (f) { try { f(m.data); } catch (e) {} }); return; }
    if (m.event === "shown") { shownNow = !!(m.data && m.data.shown); if (!shownNow) savedFlush(); shownCbs.slice().forEach(function (f) { try { f(shownNow); } catch (e) {} }); return; }
    if (m.event === "services.events") {
      var d = m.data || {}, h = svcSubs[d.service + "|" + d.sub];
      if (h) { if (d.events && d.events.length) { h.tries = 0; try { h.onEvents(d.events); } catch (e) {} } if (d.eose && h.onEose) { try { h.onEose(); } catch (e) {} } }
      return;
    }
    if (m.event === "voice.part") {
      var vp = m.data || {}, vn = voiceNotes[vp.id];
      if (vn && noteSend && typeof vp.recording === "string") { vn.rec = vp.recording; noteSend(vn).catch(function () {}); }
      return;
    }
    if (m.event === "voice.live") { liveCbs.slice().forEach(function (f) { try { f(m.data || null); } catch (e) {} }); return; }
    // a voice note's recording the person sent again from where the app kept it, now on its note: {note, recording, type, duration}
    // (none listening now, as when its Record isn't on screen: kept for the first that listens)
    if (m.event === "voice.sent") { var vs = m.data || {}; if (typeof vs.note === "string") { if (sentCbs.length) sentCbs.slice().forEach(function (f) { try { f(vs); } catch (e) {} }); else if (sentLater.push(vs) > 20) sentLater.shift(); } return; }
    if (m.event === "audio.state") { audioNow = m.data || null; audioCbs.slice().forEach(function (f) { try { f(audioNow); } catch (e) {} }); return; }
    if (m.event === "vault.recording") {
      var rd = m.data || {}, rc = recordingCbs[rd.id];
      if (rc) { try { rc({ sent: rd.sent, parts: rd.parts }); } catch (e) {} }
      return;
    }
    if (m.event === "vault.upload" || m.event === "vaults.upload") {
      var ud = m.data || {}, uc = uploadCbs[ud.id];
      if (uc) { try { uc({ sent: ud.sent, size: ud.size }); } catch (e) {} }
      return;
    }
    if (m.event === "vault.events") {
      // a change under a folder it watches (vault.watch), in the record words: body, fields
      var fd = m.data || {}, fw = folderWatches[fd.id];
      if (fw) { try { fw(fd.upsert ? { upsert: asRecord(fd.upsert) } : { remove: fd.remove }); } catch (e) {} }
      return;
    }
    if (m.event === "vaults.events") {
      var vd = m.data || {}, vw = vaultWatches[vd.id];
      if (vw) { try { vw(vd.upsert ? { upsert: vd.upsert } : { remove: vd.remove }); } catch (e) {} }
      return;
    }
    if (m.event === "vaults.queued") {
      var vql = Array.isArray(m.data) ? m.data : [];
      vaultsQueuedCbs.slice().forEach(function (f) { try { f(vql); } catch (e) {} });
      return;
    }
    if (m.event === "services.status") {
      // a subscription the relay or the shell closed is made again (the kit holds its filters); the applet hears it too
      var st = m.data || {};
      // made again only when it is worth it: the shell let it go (too many at once), or the relay asks a sign-in or had
      // an error; a relay's other refusal (not a member, say) stands
      if (st.sub && st.status === "closed" && st.retry === true && svcSubs[st.service + "|" + st.sub]) again(st.service, st.sub, st.after);
      svcStatus.slice().forEach(function (f) { try { f(st); } catch (e) {} });
      return;
    }
    var p = pending[m.id]; if (!p) return;
    // the shell's own refusals carry only their code; a module's (one file a second) carries its words and stands
    if (!answered(p, !!m.error && (m.error.code === "too_many_pending" || (m.error.code === "rate_limited" && (m.error.message || "rate_limited") === "rate_limited")))) {
      if (m.error) { var er = new Error(m.error.message || m.error.code); er.code = m.error.code; p.rej(er); } else p.res(m.result);
    }
    // a field cleared by the applet once a call it waited on came back (a note sent, then its draft emptied) is seen
    // a moment after, with no tap of the person's needed
    if (editingSaid) setTimeout(tellEditing, 100);
    pump();
  });
  function frameFetch(input, init) {
    init = init || {};
    return new Promise(function (res, rej) {
      var url = typeof input === "string" ? input : String(input && input.url ? input.url : input);
      var u; try { u = new URL(url); } catch (e) { rej(new TypeError("bad url")); return; }
      var headers = {};
      var h = init.headers;
      if (h && typeof h.forEach === "function") h.forEach(function (v, k) { headers[k] = String(v); });
      else if (h) Object.keys(h).forEach(function (k) { headers[k] = String(h[k]); });
      delete headers.Authorization; delete headers.authorization;
      // a read while something draws again on onFresh may be answered from what the shell read before
      if (freshCbs.length && String(init.method || "GET").toUpperCase() === "GET") headers["x-parachute-redraws"] = "1";
      var id = "f" + (++n);
      var msg = { pfr: 1, channel: "vault", id: id, method: String(init.method || "GET"), path: u.pathname + u.search, headers: headers, body: typeof init.body === "string" ? init.body : null };
      // a long body (a long note written or a batch) goes as bytes beside the request, past the 8 KB a request carries (its path and
      // headers take some of those); batch writes get a longer timeout in case the shell falls back to sequential hub writes
      if (msg.body !== null && msg.body.length > 4000) { msg.bytes = new TextEncoder().encode(msg.body).buffer; msg.body = null; }
      var wait = (msg.method === "POST" || msg.method === "PATCH") && u.pathname === "/api/notes" ? 120000 : 20000;
      send(fetches, id, msg, wait, res, rej, false);
    });
  }
  // In a srcdoc frame a bare "#section" link resolves against the *host's* URL, so the browser would navigate the
  // frame away (the host CSP blocks it, and the host would stop the applet). Scroll in place instead.
  document.addEventListener("click", function (e) {
    var a = e.target && e.target.closest ? e.target.closest("a[href]") : null;
    var h = a && a.getAttribute("href");
    if (typeof h !== "string" || h.charAt(0) !== "#") return;
    e.preventDefault();
    var id = h.slice(1); try { id = decodeURIComponent(id); } catch (err) {}
    var t = id ? document.getElementById(id) || document.getElementsByName(id)[0] : null;
    if (t) t.scrollIntoView(); else if (!id) window.scrollTo(0, 0);
  }, true);
  // A sealed frame has no allow-forms, so the browser drops a form's submit before any handler hears it. A form written
  // the plain way (a submit button, Enter in a field) still reaches its onSubmit: the kit sends the submit event itself,
  // as a browser would: after the applet's own handlers (bubbling, on window, so their preventDefault still stops it),
  // and only when the form's fields are valid (required, pattern, type=email, unless noValidate).
  // (Found on the cold walk, T-476: an AI's reading tracker added nothing on its Add button.)
  function submitForm(form, by) {
    if (!form.noValidate && !(by && by.formNoValidate) && typeof form.reportValidity === "function" && !form.reportValidity()) return;
    var ev;
    try { ev = new SubmitEvent("submit", { bubbles: true, cancelable: true, submitter: by || null }); } catch (err) { ev = new Event("submit", { bubbles: true, cancelable: true }); }
    form.dispatchEvent(ev);
  }
  /** A submit button (or input), disabled or not; null for anything else. */
  function submitControl(el) {
    if (!el || !el.form || (el.tagName !== "BUTTON" && el.tagName !== "INPUT")) return null;
    var kind = (el.getAttribute("type") || (el.tagName === "BUTTON" ? "submit" : "")).toLowerCase();
    return kind === "submit" || kind === "image" ? el : null;
  }
  var TEXTLIKE = /^(|text|search|email|url|tel|password|number|date|time|datetime-local|month|week)$/i;
  addEventListener("click", function (e) {
    if (e.defaultPrevented) return;
    var b = submitControl(e.target && e.target.closest ? e.target.closest("button, input") : null);
    if (!b || b.disabled) return;
    e.preventDefault();
    submitForm(b.form, b);
  });
  addEventListener("keydown", function (e) {
    var f = e.target;
    if (e.key !== "Enter" || e.isComposing || e.defaultPrevented || !f || f.tagName !== "INPUT" || !f.form || !TEXTLIKE.test(f.getAttribute("type") || "")) return;
    var form = f.form, by = null, fields = 0, i, el;
    for (i = 0; i < form.elements.length; i++) {
      el = form.elements[i];
      if (!by && submitControl(el)) by = el;
      if (el.tagName === "INPUT" && TEXTLIKE.test(el.getAttribute("type") || "")) fields++;
    }
    // as a browser does: Enter submits through the form's first submit control (nothing when that one is disabled), or
    // a form with one text field and none
    if (by ? by.disabled : fields !== 1) return;
    e.preventDefault();
    submitForm(form, by);
  });
  // subscriptions, sent a few dozen to a request (a rooms applet holds one a room), each made again after a timeout or
  // a relay's CLOSED with a growing wait while its handler is still there
  function sendSubs(service, list) {
    for (var i = 0; i < list.length; i += 25) (function (part) {
      call("services", "subscribe", { service: service, subs: part.map(function (x) { return { sub: x, filters: svcSubs[service + "|" + x].filters }; }) })
        .catch(function (e) {
          // a timeout is tried again (the kit already waits out a busy shell); a refusal is the applet's to hear
          var transient = e && e.message === "timeout";
          part.forEach(function (x) {
            if (transient) { again(service, x); return; }
            delete svcSubs[service + "|" + x];
            svcStatus.slice().forEach(function (f) { try { f({ service: service, sub: x, status: "closed", why: (e && (e.code || e.message)) || "refused" }); } catch (y) {} });
          });
        });
    })(list.slice(i, i + 25));
  }
  function again(service, sub, after) {
    var h = svcSubs[service + "|" + sub]; if (!h || h.waiting) return;
    h.waiting = true; h.tries = (h.tries || 0) + 1;
    // the longer of a growing wait and the one the relay named
    var wait = Math.max(Math.min(30000, 2000 * h.tries), typeof after === "number" ? after * 1000 + 250 : 0);
    setTimeout(function () { if (svcSubs[service + "|" + sub] !== h) return; h.waiting = false; sendSubs(service, [sub]); }, wait);
  }
  var uni = {
    contract: 1,
    ready: function () { return readyP; },
    // what the app opened it for, from a notification's tap or another applet's app.open: {room?, event?, record?,
    // thread?} (or a vault's {vault, record?, show?}), or null; and each later one
    launch: function () { return readyP.then(function (d) { return (d && d.launch) || null; }); },
    onLaunch: function (cb) {
      launchCbs.push(cb);
      readyP.then(function (d) { if (d && d.launch) { try { cb(d.launch); } catch (e) {} } });
      return function () { var i = launchCbs.indexOf(cb); if (i >= 0) launchCbs.splice(i, 1); };
    },
    shown: function () { return shownNow; },
    onShown: function (cb) {
      if (typeof cb !== "function") throw new TypeError("onShown needs a function");
      shownCbs.push(cb);
      return function () { var i = shownCbs.indexOf(cb); if (i >= 0) shownCbs.splice(i, 1); };
    },
    // Back closes its own screen first: the newest cb is called (and the person stays)
    onBack: function (cb, label) {
      if (typeof cb !== "function") throw new TypeError("onBack needs a function");
      var held = { f: cb, l: typeof label === "string" && label.trim() ? label.trim().slice(0, 80) : null };
      backCbs.push(held); holdBack();
      return function () { var i = backCbs.indexOf(held); if (i >= 0) { backCbs.splice(i, 1); holdBack(); } };
    },
    onFresh: function (cb) {
      if (typeof cb !== "function") throw new TypeError("onFresh needs a function");
      freshCbs.push(cb);
      return function () { var i = freshCbs.indexOf(cb); if (i >= 0) freshCbs.splice(i, 1); };
    },
    onPageRefresh: function (cb) {
      if (typeof cb !== "function") throw new TypeError("onPageRefresh needs a function");
      pageRefreshCbs.push(cb);
      return function () { var i = pageRefreshCbs.indexOf(cb); if (i >= 0) pageRefreshCbs.splice(i, 1); };
    },
    onQueued: function (cb) {
      if (typeof cb !== "function") throw new TypeError("onQueued needs a function");
      queuedCbs.push(cb);
      return function () { var i = queuedCbs.indexOf(cb); if (i >= 0) queuedCbs.splice(i, 1); };
    },
    reach: function () { return { offline: reachNow.offline, at: reachNow.at }; },
    onReach: function (cb) {
      if (typeof cb !== "function") throw new TypeError("onReach needs a function");
      reachCbs.push(cb);
      return function () { var i = reachCbs.indexOf(cb); if (i >= 0) reachCbs.splice(i, 1); };
    },
    onOpen: function (cb) {
      if (typeof cb !== "function") throw new TypeError("onOpen needs a function");
      openCbs.push(cb); if (opened) { try { cb(opened); } catch (e) {} }
      return function () { var i = openCbs.indexOf(cb); if (i >= 0) openCbs.splice(i, 1); };
    },
    frameFetch: frameFetch,
    call: call,
    props: function () { return props; },
    onProps: function (cb) {
      if (typeof cb !== "function") throw new TypeError("onProps needs a function");
      propsCbs.push(cb);
      return function () { var i = propsCbs.indexOf(cb); if (i >= 0) propsCbs.splice(i, 1); };
    },
    app: Object.freeze({
      recent: function (o) { return call("app", "recent", o || {}); },
      pins: function () { return call("app", "pins", {}); },
      // with app: [changes] (level 5): what others changed today, how many and by whom; {count, names, more, href}
      changes: function () { return call("app", "changes", {}); },
      open: function (href, launch) { return call("app", "open", launch == null ? { href: href } : { href: href, launch: launch }); },
      yourAccount: function () { return call("app", "yourAccount", {}); },
      signInAgain: function (o) { return call("app", "signInAgain", o || {}); },
      copy: function (text) { return call("app", "copy", { text: text }); },
      links: function (links, from) { var p = { links: links }; if (typeof from === "string") p.from = from; return call("app", "links", p); },
      follow: function (link, o) {
        var p = { link: link };
        if (o && typeof o.from === "string") p.from = o.from;
        if (o && o.choose === true) p.choose = true;
        return call("app", "follow", p);
      },
      address: function (note) { return call("app", "address", { note: note }); },
      openLink: function (url) { return call("app", "openLink", { url: url }); },
      picture: function (url) { return call("app", "picture", { url: url }); },
      save: function (name, bytes, type) {
        var b = buf(bytes);
        if (!b) return Promise.reject(new TypeError("save takes bytes (an ArrayBuffer)"));
        return call("app", "save", { name: name, bytes: b, type: type });
      },
      pick: function (o) { return call("app", "pick", o || {}); }
    }),
    voice: Object.freeze({
      record: function (o) {
        o = o || {};
        if (typeof o.note !== "function") return call("voice", "record", o);
        if (!noteSend) return Promise.reject(new TypeError("a voice note needs the vault: this applet has none"));
        var vid = "v" + Math.random().toString(36).slice(2, 12);
        // (the note is made when a part of it is whole, or on Send: it is named for when the recording began)
        var st = { make: o.note, at: new Date(), rec: null, note: null, transcribe: o.transcribe !== false, diarize: o.diarize, dz: undefined, chain: Promise.resolve() };
        voiceNotes[vid] = st;
        var p = { id: vid };
        if (o.max_s !== undefined) p.max_s = o.max_s;
        var done = function () { delete voiceNotes[vid]; };
        return call("voice", "record", p).then(function (r) {
          // one part (or nothing): as ever, the bytes. Longer: what wasn't sent while it was heard goes now
          if (!r || typeof r.recording !== "string") { done(); return r; }
          st.rec = r.recording;
          // (once sent, the app lets the recording go from the device itself)
          return noteSend(st, true).then(function (rec) {
            done();
            return { note: rec, type: r.type, duration: r.duration, parts: r.parts };
          }, function (e) {
            // not sent: the app keeps it for this screen again (Send again, or save a copy); said so (kept)
            done(); call("voice", "unsent", { id: r.recording }).catch(function () {});
            if (e && typeof e === "object") { try { e.kept = true; e.sendAgain = !!st.note; } catch (err) {} }
            throw e;
          });
        }, function (e) { done(); throw e; });
      },
      // the long recorder (docs/design/RECORDER.md): kept on this device as it is heard, any length; the app shows its
      // own line with the time and Stop meanwhile. start needs the person's tap
      start: function (o) { return call("voice", "start", o || {}); },
      pause: function () { return call("voice", "pause", {}); },
      resume: function () { return call("voice", "resume", {}); },
      stop: function () { return call("voice", "stop", {}); },
      now: function () { return call("voice", "now", {}); },
      recordings: function () { return call("voice", "recordings", {}); },
      part: function (id, n) { return call("voice", "part", { id: id, n: n }); },
      rename: function (id, name) { return call("voice", "rename", { id: id, name: name }); },
      remove: function (id) { return call("voice", "remove", { id: id }); },
      // cb({note, recording, type, duration}) when a voice note's recording that couldn't be sent at first (kept on the
      // device, Send again) is on its note now; returns a function that stops telling
      onSent: function (cb) {
        if (typeof cb !== "function") throw new TypeError("onSent needs a function");
        sentCbs.push(cb);
        sentLater.splice(0).forEach(function (vs) { try { cb(vs); } catch (e) {} });
        return function () { var i = sentCbs.indexOf(cb); if (i >= 0) sentCbs.splice(i, 1); };
      },
      // cb(going | null) as its own recording goes on (about four times a second) and once when it ends; returns a
      // function that stops telling
      onLive: function (cb) {
        if (typeof cb !== "function") throw new TypeError("onLive needs a function");
        liveCbs.push(cb);
        return function () { var i = liveCbs.indexOf(cb); if (i >= 0) liveCbs.splice(i, 1); };
      }
    }),
    saved: Object.freeze({
      get: function (key) { return Object.prototype.hasOwnProperty.call(savedVals, key) ? savedVals[key] : null; },
      set: savedSet,
      all: function () { return JSON.parse(JSON.stringify(savedVals)); },
      flush: function () { return savedFlush(); }
    }),
    storage: Object.freeze({
      get: function (key) { return call("storage", "get", { key: key }); },
      // a value goes as JSON text in bytes, so it may be any size within its 256 KB (a call's parameters are 8 KB at most)
      set: function (key, value) {
        if (value === undefined || value === null) return call("storage", "set", { key: key, value: null });
        var text;
        try { text = JSON.stringify(value); } catch (e) { return Promise.reject(e); }
        if (text === undefined) return Promise.reject(new TypeError("storage keeps JSON"));
        return call("storage", "set", { key: key, bytes: new TextEncoder().encode(text).buffer });
      },
      keys: function () { return call("storage", "keys", {}); },
      // a file kept on this device until it lets it go (what it hasn't sent yet: a recording, a picture), 25 MB each,
      // 100 MB in all; null removes it
      setFile: function (key, bytes) {
        if (bytes === null || bytes === undefined) return call("storage", "setFile", { key: key, bytes: null });
        var b = buf(bytes);
        if (!b) return Promise.reject(new TypeError("setFile takes bytes (an ArrayBuffer)"));
        return call("storage", "setFile", { key: key, bytes: b });
      },
      getFile: function (key) { return call("storage", "getFile", { key: key }); },
      fileKeys: function () { return call("storage", "fileKeys", {}); }
    }),
    // the servers it declared (docs/design/SERVICES.md): the shell talks to them for it, and signs as the person
    services: Object.freeze({
      me: function () { return call("services", "me", {}); },
      fetch: function (service, path, init) {
        init = init || {};
        var p = { service: service, path: path };
        if (init.method) p.method = String(init.method);
        if (init.headers) p.headers = init.headers;
        if (init.as) p.as = init.as;
        var b = init.body;
        if (b instanceof ArrayBuffer) p.bytes = b;
        else if (b && ArrayBuffer.isView(b)) p.bytes = b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength);
        // text goes as bytes too: a long mail or a big JSON body rides outside the request's 8 KB
        else if (typeof b === "string") p.bytes = new TextEncoder().encode(b).buffer;
        else if (b !== undefined && b !== null) p.bytes = new TextEncoder().encode(JSON.stringify(b)).buffer;
        return call("services", "fetch", p);
      },
      relay: function (service) {
        // several subscriptions (one a room, say), the same handlers; returns a function that stops them all
        function many(filterSets, onEvents, onEose) {
            if (typeof onEvents !== "function") throw new TypeError("subscribe needs a function for the events");
            var subs = filterSets.map(function (filters) { var sub = "s" + (++n); svcSubs[service + "|" + sub] = { onEvents: onEvents, onEose: onEose, filters: filters }; return sub; }), on = true;
            sendSubs(service, subs);
            return function () {
              if (!on) return; on = false;
              subs.forEach(function (sub) { delete svcSubs[service + "|" + sub]; });
              // stopped in a few requests, not one each (the frame's rate limit would drop most of them)
              for (var i = 0; i < subs.length; i += 100) call("services", "unsubscribe", { service: service, subs: subs.slice(i, i + 100) }).catch(function () {});
            };
        }
        return Object.freeze({
          subscribe: function (filters, onEvents, onEose) { return many([filters], onEvents, onEose); },
          subscribeMany: many,
          query: function (filters) { return call("services", "query", { service: service, filters: filters }); },
          // an event it signed before (sign, or a publish's answer) is sent as it is: a retry, never a second copy
          publish: function (ev) { return call("services", "publish", { service: service, event: ev }); },
          sign: function (ev) { return call("services", "sign", { service: service, event: ev }); },
          loadPrivate: function (d) { return call("services", "loadPrivate", { service: service, d: d }); },
          savePrivate: function (d, text) { return call("services", "savePrivate", { service: service, d: d, text: text }); },
          onStatus: function (cb) { var f = function (s) { if (s && s.service === service) cb(s); }; svcStatus.push(f); return function () { var i = svcStatus.indexOf(f); if (i >= 0) svcStatus.splice(i, 1); }; }
        });
      },
      // the bytes as given; { fitToServer: true } asks the server first and shrinks a picture only as far as it says
      upload: function (service, bytes, type, opts) {
        var b = buf(bytes);
        if (!b) return Promise.reject(new TypeError("upload takes bytes (an ArrayBuffer)"));
        var p = { service: service, bytes: b, type: type };
        if (opts && opts.fitToServer) p.fit = true;
        return call("services", "upload", p);
      },
      // a picture without its hidden metadata (where, when, which phone), before it goes to other people: the applet's call
      cleanImage: function (bytes) {
        var b = buf(bytes);
        if (!b) return Promise.reject(new TypeError("cleanImage takes bytes (an ArrayBuffer)"));
        return call("services", "cleanImage", { bytes: b });
      },
      media: function (service, sha256, ext) { return call("services", "media", { service: service, sha256: sha256, ext: ext }); },
      // Uni's cards and secret requests (docs/design/KEYRING.md): hand the signed message over; the shell checks it,
      // asks for the device unlock when it must, seals the answer with the approval key and sends it
      card: function (service, event) { return call("services", "card", { service: service, event: event }); },
      answer: function (service, event, decision, rids) { return call("services", "answer", { service: service, event: event, decision: decision, rids: rids }); },
      secret: function (service, event) { return call("services", "secret", { service: service, event: event }); },
      // a card from a key the grant names that this device doesn't trust yet: the shell asks the person (its own sheet,
      // the name theirs), then the device unlock; the card as it now reads
      trust: function (service, event) { return call("services", "trust", { service: service, event: event }); },
      forgetSecret: function (service, event) { return call("services", "forgetSecret", { service: service, event: event }); }
    }),
    // with fields.techne (docs/design/TECHNE.md, level 8): as you on Techne, one capability at a time; the shell signs,
    // and asks you the first time a write is used. call(method, { params, input }) answers the method's output
    techne: Object.freeze({
      me: function () { return call("techne", "me", {}); },
      call: function (method, o) { o = o || {}; var p = { method: method }; if (o.params) p.params = o.params; if (o.input !== undefined) p.input = o.input; return call("techne", "call", p); }
    }),
    // its own number for a signal its record declares (docs/design/APP-RECORD.md "Signals"): the bar's count
    signal: function (id, count) { return call("signals", "set", { id: id, count: count }); },
    // with app: [vaults] (the Vault applet's): the vaults the person gave it; a change goes as JSON text in bytes
    vaults: Object.freeze({
      list: function () { return call("vaults", "list", {}); },
      // T-476: each hub the vaults are on and its one address for an AI (an older app has no hubs: a caller checks)
      hubs: function () { return call("vaults", "hubs", {}); },
      // the shell's own sheet, during a tap: which vaults it may reach (docs/ACCESS.md proposal 5); {changed}
      ask: function () { return call("vaults", "ask", {}); },
      // T-476, Parachute's own Vault only: the vaults the person reaches that this device doesn't hold; hide one from its
      // list or show it again; open one for reading (the page leaves for the hub). An older app has none: a caller checks
      others: function () { return call("vaults", "others", {}); },
      settled: function () { return call("vaults", "settled", {}).then(function (r) { return !!r.changed; }); },
      hide: function (ref, hidden) { return call("vaults", "hide", { ref: ref, hidden: hidden }); },
      openOther: function (ref) { return call("vaults", "openOther", { ref: ref }); },
      newVault: function (share) { return call("vaults", "newVault", share && share.vault ? { vault: share.vault, folder: String(share.folder || "") } : {}); },
      move: function (vault, id, ifUpdatedAt, to, folder, name) { var p = { vault: vault, id: id, if_updated_at: ifUpdatedAt, to: to, folder: folder || "" }; if (typeof name === "string") p.name = name; return call("vaults", "move", p); },
      // T-476, Parachute's own Vault only: the person's line on what a vault is for, told to their AI by its door
      words: function (vault) { return call("vaults", "words", { vault: vault }).then(function (r) { return r.words; }); },
      say: function (vault, line) { return call("vaults", "say", { vault: vault, line: line }).then(function (r) { return r.words; }); },
      types: function (vault) { return call("vaults", "types", { vault: vault }); },
      // T-476: the folders that hold notes of no type, from one read of the vault: [{ name, count }] (an older app has none: check);
      // under a folder ("Notion/"): the folders in it, by their full names
      folders: function (vault, under) { return call("vaults", "folders", under ? { vault: vault, under: under } : { vault: vault }); },
      query: function (vault, q) { var p = { vault: vault }; Object.keys(q || {}).forEach(function (k) { if (q[k] !== undefined) p[k] = q[k]; }); return call("vaults", "query", p); },
      get: function (vault, id) { return call("vaults", "get", { vault: vault, id: id }); },
      history: function (vault, id) { return call("vaults", "history", { vault: vault, id: id }); },
      version: function (vault, id, ix) { return call("vaults", "version", { vault: vault, id: id, ix: ix }); },
      // what changed since an ISO time, by whom (newest first); a change's two sides; putting one back (level 5)
      changes: function (vault, since, offset) { return call("vaults", "changes", offset ? { vault: vault, since: since, offset: offset } : { vault: vault, since: since }); },
      compare: function (vault, id, before, after) { return call("vaults", "compare", { vault: vault, id: id, before: before === undefined ? null : before, after: after === undefined ? null : after }); },
      restore: function (vault, id, ix, ifUpdatedAt) { return call("vaults", "restore", ifUpdatedAt ? { vault: vault, id: id, ix: ix, if_updated_at: ifUpdatedAt } : { vault: vault, id: id, ix: ix }); },
      // (o.ask: the person's own Delete, which asks on the app's own sheet whoever made it)
      remove: function (vault, id, ifUpdatedAt, o) { return call("vaults", "remove", o && o.ask ? { vault: vault, id: id, if_updated_at: ifUpdatedAt, ask: true } : { vault: vault, id: id, if_updated_at: ifUpdatedAt }); },
      update: function (vault, id, change) { return call("vaults", "update", { vault: vault, id: id, bytes: new TextEncoder().encode(JSON.stringify(change)).buffer }); },
      create: function (vault, rec) { return call("vaults", "create", { vault: vault, bytes: new TextEncoder().encode(JSON.stringify(rec)).buffer }); },
      queue: function (vault, r, o) {
        if (!r || typeof r !== "object") return Promise.reject(new TypeError("queue takes a record"));
        var p = { record: r };
        if (o && o.after !== undefined) p.after = Array.isArray(o.after) ? o.after : [o.after];
        if (o && typeof o.madeAt === "string") p.madeAt = o.madeAt;
        return call("vaults", "queue", { vault: vault, bytes: new TextEncoder().encode(JSON.stringify(p)).buffer });
      },
      queued: function (vault) { return call("vaults", "queued", vault ? { vault: vault } : {}); },
      onQueued: function (cb) {
        if (typeof cb !== "function") throw new TypeError("onQueued needs a function");
        vaultsQueuedCbs.push(cb);
        return function () { var i = vaultsQueuedCbs.indexOf(cb); if (i >= 0) vaultsQueuedCbs.splice(i, 1); };
      },
      openCompare: function (vault, id) { return call("vaults", "openCompare", { vault: vault, id: id }); },
      // cb({upsert: record} | {remove: id}) as changes land; returns a function that stops it
      watch: function (vault, type, cb) {
        if (typeof cb !== "function") throw new TypeError("watch needs a function");
        var id = null, stopped = false;
        call("vaults", "watch", type ? { vault: vault, type: type } : { vault: vault }).then(function (r) {
          if (stopped) { call("vaults", "unwatch", { id: r.id }).catch(function () {}); return; }
          id = r.id; vaultWatches[id] = cb;
        }, function () {});
        return function () { stopped = true; if (id) { delete vaultWatches[id]; call("vaults", "unwatch", { id: id }).catch(function () {}); } };
      },
      // attachments listed on a record (collapsing legacy .part upload manifests into one entry)
      attachments: function (vault, id) { return call("vaults", "attachments", { vault: vault, id: id }); },
      // attach a picked file handle (app.pick({ bytes: false })) onto a record in vault (queues offline via outbox)
      attach: function (vault, id, file, o) {
        var handle = typeof file === "string" ? file : (file && typeof file === "object" && typeof file.file === "string" ? file.file : "");
        if (!handle) return Promise.reject(new TypeError("vaults.attach takes a file handle from app.pick({ bytes: false })"));
        var p = { vault: vault, id: id, file: handle };
        var upId = o && typeof o.onProgress === "function" ? "v" + (++n) : null;
        if (upId) { p.uploadId = upId; uploadCbs[upId] = o.onProgress; }
        var done = function () { if (upId) delete uploadCbs[upId]; };
        return call("vaults", "attach", p).then(function (r) { done(); return r; }, function (e) { done(); throw e; });
      },
      // a file attached to the record, as a Blob (to draw its pictures: the kit's Note takes it as fetchBlob);
      // accepts an Attachment or storage path, and optional { width } for on-device thumbnails
      file: function (vault, id, file, o) {
        var path = fileRef(file);
        var p = { vault: vault, id: id, path: path };
        if (o && o.width !== undefined) p.width = o.width;
        return call("vaults", "file", p).then(function (r) { return new Blob([r.bytes], { type: r.type }); });
      },
      // open the shared app-level full-screen Media Viewer for an attachment on this record
      view: function (vault, id, file, o) {
        var path = fileRef(file);
        var p = { vault: vault, id: id, path: path };
        var among = o && o.among ? amongRefs(o.among) : undefined;
        if (among && among.length) p.among = among;
        return call("vaults", "view", p);
      },
      applets: function (vault) { return call("vaults", "applets", { vault: vault }); },
      packs: function (vault) { return call("vaults", "packs", { vault: vault }); },
      addPack: function (vault, id) { return call("vaults", "addPack", { vault: vault, id: id }); },
      // during a tap: the app's own picker for a Notion export, brought in as a pack (docs/PACKS.md "From Notion")
      importNotion: function (vault) { return call("vaults", "importNotion", { vault: vault }); },
      // with app: [sharing]
      access: function (vault) { return call("vaults", "access", { vault: vault }); },
      publish: function (vault, id, on) { return call("vaults", "publish", { vault: vault, id: id, on: on !== false }); },
      revoke: function (vault, noteId) { return call("vaults", "revoke", { vault: vault, noteId: noteId }); },
      readOnly: function (vault) { return call("vaults", "readOnly", { vault: vault }); },
      people: function (vault) { return call("vaults", "people", { vault: vault }); },
      // by, on Parachute Cloud: {email, can}, an invite mailed to that address (T-476)
      invite: function (vault, name, from, by) { return call("vaults", "invite", Object.assign({ vault: vault, name: name, from: from || null }, by && by.email ? { email: by.email, can: by.can || "write" } : {})); },
      leave: function (vault) { return call("vaults", "leave", { vault: vault }); },
      copy: function (vault) { return call("vaults", "copy", { vault: vault }); },
      takeBack: function (vault, id) { return call("vaults", "takeBack", { vault: vault, id: id }); },
      end: function (vault, key, name) { return call("vaults", "end", { vault: vault, key: key, name: name || "" }); },
      // who reaches a vault, a key for an AI, ending one (level 6, T-476); working rules (T-641 A2)
      reach: function (vault) { return call("vaults", "reach", { vault: vault }); },
      manage: function (vault, record) { return call("vaults", "manage", record ? { vault: vault, record: record } : { vault: vault }); },
      workingRules: function (vault, id) { return call("vaults", "workingRules", id ? { vault: vault, id: id } : { vault: vault }); },
      useAsWorkingRules: function (vault, id, o) { return call("vaults", "useAsWorkingRules", { vault: vault, id: id, bytes: new TextEncoder().encode(JSON.stringify(o || {})).buffer }); },
      giveKey: function (vault, k) { return call("vaults", "giveKey", { vault: vault, name: k && k.name, can: k && k.can, types: k && k.types ? k.types : null }); },
      endReach: function (vault, id) { return call("vaults", "endReach", { vault: vault, id: id }); },
      stopManaging: function (vault) { return call("vaults", "stopManaging", { vault: vault }); }
    }),
    theme: {
      get: function () { return call("theme", "get", {}); },
      now: function () { return theme; },
      on: function (cb) { themeCbs.push(cb); if (theme) cb(theme); return function () { var i = themeCbs.indexOf(cb); if (i >= 0) themeCbs.splice(i, 1); }; }
    },
    // app-owned shell audio player (used by the kit's <Player> part)
    audio: Object.freeze({
      play: function (id, file, o) {
        var path = fileRef(file);
        var p = { id: id, path: path };
        if (o && typeof o.vault === "string" && o.vault) p.vault = o.vault;
        return call("audio", "play", p).then(function (s) { audioNow = s || null; return audioNow; });
      },
      pause: function () { return call("audio", "pause", {}).then(function (s) { audioNow = s || null; return audioNow; }); },
      resume: function () { return call("audio", "resume", {}).then(function (s) { audioNow = s || null; return audioNow; }); },
      seek: function (seconds) { return call("audio", "seek", { seconds: seconds }).then(function (s) { audioNow = s || null; return audioNow; }); },
      stop: function () { return call("audio", "stop", {}).then(function () { audioNow = null; return null; }); },
      state: function () { return call("audio", "state", {}).then(function (s) { audioNow = s || null; return audioNow; }); },
      now: function () { return audioNow; },
      onState: function (cb) {
        if (typeof cb !== "function") throw new TypeError("onState needs a function");
        audioCbs.push(cb);
        return function () { var i = audioCbs.indexOf(cb); if (i >= 0) audioCbs.splice(i, 1); };
      }
    })
  };
  var VC = window.__UniVC && window.__UniVC.VaultClient;
  if (VC) {
    uni.VaultClient = VC;
    var vc = new VC({ vaultUrl: "https://vault.invalid", accessToken: "frame", fetchImpl: frameFetch });
    // A 403 here is the app's own refusal (the hub's answers reach the frame as the shell's), never a token's, but the
    // client words every 403 "Vault rejected the token". Where the shell says why (a write's card doesn't name a type,
    // a folder it may not add to), that is the message, so the AI that wrote the applet can mend it; the error's status
    // and kind stay, and its code is the shell's (not_granted, out_of_scope).
    var said = function (e) {
      if (e && (e.status === 403 || e.status === 502 || e.status === 503) && typeof e.body === "string") {
        try { var b = JSON.parse(e.body); if (b && typeof b.error === "string" && typeof b.message === "string" && b.message) { e.message = b.message; e.code = b.error; } } catch (err) {}
      } else if (e && typeof e.message === "string") {
        var m = /\bfailed \((400|413|422)\):\s*(\{[\s\S]*\})\s*$/.exec(e.message);
        if (m) {
          try {
            var b4 = JSON.parse(m[2]);
            if (b4 && typeof b4.error === "string" && typeof b4.message === "string" && b4.message) {
              e.message = b4.message;
              e.code = b4.error;
              if (e.status === undefined) e.status = Number(m[1]);
            }
          } catch (err) {}
        }
      }
      throw e;
    };
    ["vaultInfo", "queryNotes", "queryNotesCursor", "getNote", "createNote", "createNotes", "updateNote", "deleteNote", "listTags", "getTag", "updateTag", "deleteTag"].forEach(function (k) {
      var f = vc[k];
      if (typeof f === "function") vc[k] = function () { var r = f.apply(vc, arguments); return r && typeof r.then === "function" ? r.then(null, said) : r; };
    });
    // The record words (core 0.9's record door): a record's text is its body and its data its fields. The note-named
    // calls stay, for applets written before (and for the Uni app, which has only those).
    var renamed = function (o, map) { if (!o || typeof o !== "object") return o; var r = {}; Object.keys(o).forEach(function (k) { r[map[k] || k] = o[k]; }); return r; };
    var IN = { body: "content", fields: "metadata", includeBody: "includeContent", includeFields: "includeMetadata" };
    var OUT = { content: "body", metadata: "fields" };
    // a link's ends are records too (includeLinks): their metadata is their fields
    var end = function (e) { return e && typeof e === "object" ? renamed(e, OUT) : e; };
    var rec = function (n) {
      var r = renamed(n, OUT);
      if (r && Array.isArray(r.links)) r.links = r.links.map(function (l) { return l && typeof l === "object" ? Object.assign(renamed(l, OUT), { sourceNote: end(l.sourceNote), targetNote: end(l.targetNote) }) : l; });
      return r;
    };
    // orderBy, sort, offset, fields: {name: value | {op: value}} and includeLinks are the hub's own words, the folder kept
    // type (query-records' word): a type and its subtypes, several meaning any of them. The client doesn't know it (a typed
    // query dropped it, a plain one sent it alone), so it is added to the words the client writes, once for each type
    var toParams = window.__UniVC && window.__UniVC.toNotesSearchParams;
    var withType = function (o) {
      var q = renamed(o, IN);
      if (q.type === undefined || q.type === null || typeof toParams !== "function") return q;
      var t = q.type, p; delete q.type;
      p = toParams(q);
      (Array.isArray(t) ? t : [t]).forEach(function (x) { p.append("type", String(x)); });
      return p;
    };
    vc.queryRecords = function (o) { return vc.queryNotes(withType(o || {})).then(function (rows) { return Array.isArray(rows) ? rows.map(rec) : rows; }); };
    vc.getRecord = function (id, o) {
      var opts = {};
      if (o && o.includeLinks) opts.includeLinks = true;
      if (o && o.includeAttachments) opts.includeAttachments = true;
      return vc.getNote(id, opts).then(rec);
    };
    vc.createRecord = function (o) { return vc.createNote(renamed(o || {}, IN)).then(rec); };
    vc.createRecords = function (list) {
      if (!Array.isArray(list)) return Promise.reject(new TypeError("createRecords takes an array"));
      return vc.createNotes(list.map(function (o) { return renamed(o || {}, IN); })).then(function (rows) { return Array.isArray(rows) ? rows.map(rec) : rows; });
    };
    vc.updateRecord = function (id, o) { return vc.updateNote(id, renamed(o || {}, IN)).then(rec); };
    // kept on this device until the vault can be reached (the shell sends it): in record words, sent as bytes (a body may be long)
    vc.queue = function (r, o) {
      if (!r || typeof r !== "object") return Promise.reject(new TypeError("queue takes a record"));
      var p = { record: r };
      if (o && o.after !== undefined) p.after = Array.isArray(o.after) ? o.after : [o.after];
      if (o && typeof o.madeAt === "string") p.madeAt = o.madeAt;
      return call("vault", "queue", { bytes: new TextEncoder().encode(JSON.stringify(p)).buffer });
    };
    vc.queueAttach = function (noteId, bytes, type, o) {
      var b = buf(bytes);
      if (!b) return Promise.reject(new TypeError("queueAttach takes bytes (an ArrayBuffer)"));
      var p = { noteId: noteId, bytes: b, type: type };
      if (o && o.transcribe !== undefined) p.transcribe = o.transcribe === true;
      if (o && (typeof o.diarize === "boolean" || o.diarize === "auto")) p.diarize = o.diarize;
      if (o && o.after !== undefined) p.after = Array.isArray(o.after) ? o.after : [o.after];
      return call("vault", "queueAttach", p);
    };
    vc.queueAttachRecording = function (noteId, recording, o) {
      var rid = recording && typeof recording === "object" ? recording.id : recording;
      var p = { noteId: noteId, recording: rid, transcribe: !!(o && o.transcribe) };
      if (o && (typeof o.diarize === "boolean" || o.diarize === "auto")) p.diarize = o.diarize;
      if (o && o.after !== undefined) p.after = Array.isArray(o.after) ? o.after : [o.after];
      return call("vault", "queueAttachRecording", p);
    };
    vc.queued = function () { return call("vault", "queued", {}); };
    // whether its settings record may be written now without asking (the person's own vault, writable here): the
    // kit's useSettings asks before it writes that record the first time; an older app has no such call (false)
    vc.mayKeepSettings = function () { return call("vault", "mayKeepSettings", {}).then(function (r) { return !!(r && r.ok); }, function () { return false; }); };
    // Tier-2 kept folders: keep/unkeep/list folders within this applet's own read grants for offline queries & files
    vc.keep = function (o) {
      var p = { pathPrefix: o && o.pathPrefix };
      if (o && o.files !== undefined) p.files = o.files;
      return call("vault", "keep", p);
    };
    vc.unkeep = function (o) {
      return call("vault", "unkeep", { pathPrefix: typeof o === "string" ? o : o && o.pathPrefix });
    };
    vc.kept = function () { return call("vault", "kept", {}); };
    vc.updateNotes = function (changes) {
      if (!Array.isArray(changes)) return Promise.reject(new TypeError("updateNotes takes an array"));
      return vc.request("/api/notes", { method: "PATCH", body: JSON.stringify({ notes: changes }) }).then(null, said);
    };
    vc.updateRecords = function (list) {
      if (!Array.isArray(list)) return Promise.reject(new TypeError("updateRecords takes an array"));
      return vc.updateNotes(list.map(function (o) { return renamed(o || {}, IN); })).then(function (rows) { return Array.isArray(rows) ? rows.map(rec) : rows; });
    };
    // Folder-scoped aggregation over records in a folder this applet may read
    vc.aggregate = function (q) {
      var p = {};
      if (q && typeof q === "object") {
        Object.keys(q).forEach(function (k) { if (q[k] !== undefined) p[k] = q[k]; });
      }
      return call("vault", "aggregate", p);
    };
    // Typed links between records (source must be writable, target must be readable)
    vc.link = function (sourceId, targetId, relationship) {
      return call("vault", "link", { sourceId: sourceId, targetId: targetId, relationship: relationship }).then(rec);
    };
    vc.unlink = function (sourceId, targetId, relationship) {
      var p = { sourceId: sourceId, targetId: targetId };
      if (relationship !== undefined) p.relationship = relationship;
      return call("vault", "unlink", p).then(rec);
    };
    // Normalized attachments on a record (collapsing legacy .part upload manifests into one entry)
    vc.attachments = function (id) { return call("vault", "attachments", { id: id }); };
    // Unified attach: accepts PickedFile (handle or bytes), Blob/File, { bytes, type, name? }, KeptRecording,
    // Attachment (re-attach from another readable record), OR the legacy 4-arg (noteId, bytes, type, opts?) overload.
    vc.attach = function (noteId, source, optsOrType, legacyOpts) {
      // Legacy 4-arg: attach(noteId, bytes, type, opts?)
      var rawBuf = buf(source);
      if (rawBuf && typeof optsOrType === "string") {
        var lp = { noteId: noteId, bytes: rawBuf, type: optsOrType };
        if (legacyOpts && legacyOpts.transcribe !== undefined) lp.transcribe = legacyOpts.transcribe === true;
        if (legacyOpts && (typeof legacyOpts.diarize === "boolean" || legacyOpts.diarize === "auto")) lp.diarize = legacyOpts.diarize;
        if (legacyOpts && typeof legacyOpts.name === "string" && legacyOpts.name) lp.name = legacyOpts.name;
        if (legacyOpts && typeof legacyOpts.seconds === "number") lp.seconds = legacyOpts.seconds;
        return call("vault", "attach", lp);
      }
      // the old form with a Blob: attach(noteId, blob, type, opts?)
      var o = typeof optsOrType === "string" ? Object.assign({}, legacyOpts || {}, { type: optsOrType }) : optsOrType && typeof optsOrType === "object" ? optsOrType : {};
      // Blob / File
      if ((typeof Blob !== "undefined" && source instanceof Blob) || (source && typeof source === "object" && typeof source.arrayBuffer === "function")) {
        return source.arrayBuffer().then(function (ab) {
          var bp = { noteId: noteId, bytes: ab, type: o.type || source.type || "application/octet-stream" };
          var nm = o.name || (typeof source.name === "string" && source.name ? source.name : "");
          if (nm) bp.name = nm;
          if (o.transcribe !== undefined) bp.transcribe = o.transcribe === true;
          if (typeof o.diarize === "boolean" || o.diarize === "auto") bp.diarize = o.diarize;
          if (typeof o.seconds === "number") bp.seconds = o.seconds;
          return call("vault", "attach", bp);
        });
      }
      if (source && typeof source === "object") {
        // Picked file handle ({ file: "f..." })
        if (typeof source.file === "string") {
          var uid = "u" + Math.random().toString(36).slice(2, 12);
          if (typeof o.onProgress === "function") uploadCbs[uid] = o.onProgress;
          var doneUp = function () { delete uploadCbs[uid]; };
          return call("vault", "attach", { noteId: noteId, file: source.file, id: uid }).then(function (r) { doneUp(); return r; }, function (e) { doneUp(); throw e; });
        }
        // Raw bytes object ({ bytes, type, name? }) including PickedFile with bytes
        var objBuf = buf(source.bytes);
        if (objBuf) {
          var op = { noteId: noteId, bytes: objBuf, type: source.type || o.type || "application/octet-stream" };
          var onm = o.name || (typeof source.name === "string" && source.name ? source.name : "");
          if (onm) op.name = onm;
          if (o.transcribe !== undefined) op.transcribe = o.transcribe === true;
          if (typeof o.diarize === "boolean" || o.diarize === "auto") op.diarize = o.diarize;
          if (typeof o.seconds === "number") op.seconds = o.seconds;
          return call("vault", "attach", op);
        }
        // Kept recording ({ id: "r...", parts } or { recording: "r..." })
        if (typeof source.recording === "string" || (typeof source.id === "string" && /^r[a-z0-9]{6,24}$/.test(source.id) && typeof source.path !== "string")) {
          var rid = typeof source.recording === "string" ? source.recording : source.id;
          var ruid = "r" + Math.random().toString(36).slice(2, 12);
          if (typeof o.onProgress === "function") recordingCbs[ruid] = o.onProgress;
          var doneRec = function () { delete recordingCbs[ruid]; };
          var rp = { noteId: noteId, recording: rid, transcribe: !!o.transcribe, id: ruid };
          if (typeof o.diarize === "boolean" || o.diarize === "auto") rp.diarize = o.diarize;
          return call("vault", "attach", rp).then(function (r) { doneRec(); return r; }, function (e) { doneRec(); throw e; });
        }
        // Existing Attachment ({ path, recordId } or { from, path })
        if (typeof source.path === "string") {
          var fromId = o.from || source.from || source.recordId;
          if (!fromId) return Promise.reject(new TypeError("attaching an existing Attachment requires recordId or { from }"));
          return call("vault", "attach", { noteId: noteId, from: fromId, path: fileRef(source) });
        }
      }
      return Promise.reject(new TypeError("attach takes bytes (ArrayBuffer), a Blob, a picked file, a recording, or an attachment"));
    };
    // Detach an attachment (by Attachment or storage path) from a record it may change
    vc.detach = function (id, file) {
      var path = fileRef(file);
      return call("vault", "detach", { id: id, path: path });
    };
    // Character-windowed reading for text attachments and audio transcripts
    vc.text = function (id, file, o) {
      var path = fileRef(file);
      var p = { id: id, path: path };
      if (o && o.offset !== undefined) p.offset = o.offset;
      if (o && o.length !== undefined) p.length = o.length;
      return call("vault", "text", p);
    };
    // A picture, text file, or short sound attached to a record in its folders, as a Blob;
    // accepts an Attachment or storage path, and optional { width } for on-device thumbnails
    vc.file = function (id, file, o) {
      var path = fileRef(file);
      var p = { id: id, path: path };
      if (o && o.width !== undefined) p.width = o.width;
      return call("vault", "file", p).then(function (r) { return new Blob([r.bytes], { type: r.type }); });
    };
    // Open the shared app-level full-screen Media Viewer for an attachment on this record
    vc.view = function (id, file, o) {
      var path = fileRef(file);
      var p = { id: id, path: path };
      var among = o && o.among ? amongRefs(o.among) : undefined;
      if (among && among.length) p.among = among;
      return call("vault", "view", p);
    };
    // a picture shown on another record attached to this one too (no new bytes): Attachment
    vc.attachFrom = function (noteId, fromId, path) { return call("vault", "attachFrom", { noteId: noteId, from: fromId, path: path }); };
    // a file the person picked (app.pick({bytes: false}): its "file", or the picked object itself), carried by the shell
    // onto a note it may change, in pieces; onProgress({sent, size}) as they land. Resolves the record's "upload" field:
    // {name, type, size, parts: [{path, size, sha256, id}]}
    vc.upload = function (noteId, file, o) {
      var h = file && typeof file === "object" ? file.file : file;
      var uid = "u" + Math.random().toString(36).slice(2, 12);
      if (o && typeof o.onProgress === "function") uploadCbs[uid] = o.onProgress;
      var done = function () { delete uploadCbs[uid]; };
      return call("vault", "upload", { noteId: noteId, file: h, id: uid }).then(function (r) { done(); return r; }, function (e) { done(); throw e; });
    };
    // one of its long recordings (voice.recordings: its id, or the recording itself) sent by the shell onto a note it
    // may change, part by part; with transcribe the hub writes each part's words into the note. onProgress({sent,
    // parts}) as parts land; sending again goes on from what landed. Resolves {parts}
    vc.attachRecording = function (noteId, recording, o) {
      var rid = recording && typeof recording === "object" ? recording.id : recording;
      var uid = "r" + Math.random().toString(36).slice(2, 12);
      if (o && typeof o.onProgress === "function") recordingCbs[uid] = o.onProgress;
      var done = function () { delete recordingCbs[uid]; };
      var p = { noteId: noteId, recording: rid, transcribe: !!(o && o.transcribe), id: uid };
      if (o && (typeof o.diarize === "boolean" || o.diarize === "auto")) p.diarize = o.diarize;
      return call("vault", "attachRecording", p).then(function (r) { done(); return r; }, function (e) { done(); throw e; });
    };
    // cb({upsert: record} | {remove: id}): first the records under one of its read folders as they are, then each change
    // as it lands (the vault's live query); onError(e) if it can't be watched. Returns a function that stops it. Eight
    // at a time.
    vc.watch = function (pathPrefix, cb, onError) {
      if (typeof cb !== "function") throw new TypeError("watch needs a function");
      var id = null, stopped = false;
      call("vault", "watch", { pathPrefix: pathPrefix }).then(function (r) {
        if (stopped) { call("vault", "unwatch", { id: r.id }).catch(function () {}); return; }
        id = r.id; folderWatches[id] = cb;
      }, function (e) { if (typeof onError === "function") { try { onError(e); } catch (err) {} } });
      return function () { stopped = true; if (id) { delete folderWatches[id]; call("vault", "unwatch", { id: id }).catch(function () {}); } };
    };
    uni.vault = vc;
    // a note made of a recording on the shell's sheet (voice.record with note): made the first time a part of it is
    // whole (or on Send), with the hub's place for the first part's words; then each send carries the parts whole by
    // now (vault.attachRecording on one still going), one send at a time. A send that fails is tried with the next
    // one, and the last (after Send) carries the rest
    noteSend = function (st, final) {
      var ask = st.transcribe !== false;
      st.chain = st.chain.catch(function () {}).then(function () {
        // the speakers hint is read as the note is made, so it follows what the note is made for (Record passes a
        // function: Capture's mode may change while it records)
        if (!st.note) { var dz = typeof st.diarize === "function" ? st.diarize() : st.diarize; st.dz = typeof dz === "boolean" || dz === "auto" ? dz : undefined; }
        var recOpts = { transcribe: ask };
        if (st.dz !== undefined) recOpts.diarize = st.dz;
        if (!st.note) { st.note = Promise.resolve().then(function () { return st.make(ask ? "_Transcript pending (part 1)._" : "", st.at); }); st.note.catch(function () { st.note = null; }); }
        return st.note.then(function (rec) {
          if (!rec || typeof rec.id !== "string") throw new Error("note() must make a record");
          if (rec.waiting) {
            if (!final) return rec;
            var after = rec.queuedId ? [rec.queuedId] : undefined;
            return vc.queueAttachRecording(rec.id, st.rec, Object.assign({}, recOpts, after ? { after: after } : {})).then(function () { return rec; });
          }
          return vc.attachRecording(rec.id, st.rec, recOpts).then(function () { return rec; }, function (e) {
            if (final && typeof vc.queueAttachRecording === "function" && ((typeof navigator !== "undefined" && navigator.onLine === false) || /\b50[234]\b|failed to fetch|networkerror|network error|offline|timed? ?out|unreachable|load failed|couldn't be read/i.test(String(e && e.message || e)))) {
              return vc.queueAttachRecording(rec.id, st.rec, recOpts).then(function () { return Object.assign({}, rec, { waiting: true }); });
            }
            throw e;
          });
        });
      });
      return st.chain;
    };
    // Jobs (docs/design/JOBS.md): work left as a record for a helper the owner runs (a word's sound, a book's summary).
    //   jobs.leave({kind, target, input, name, do, folder}) -> the job record, waiting, in its Jobs/ folder (the first its
    //     card lets it add to, or folder): "target" the id of the record the result goes on, "input" text
    //   jobs.watch(job, cb, onError) -> cb(job as it is now), then at each change (status, note, result), cb(null) if it
    //     is removed; one watch of the vault for every job in a folder. Returns a function that stops it.
    var two = function (n) { return (n < 10 ? "0" : "") + n; };
    var jobFolders = {};
    uni.jobs = {
      leave: function (o) {
        o = o || {};
        if (typeof o.kind !== "string" || !/^[a-z][a-z0-9-]{0,62}$/.test(o.kind)) return Promise.reject(new TypeError("a job needs a kind, like word-sound"));
        if (o.input !== undefined && typeof o.input !== "string") return Promise.reject(new TypeError("a job's input is text"));
        return readyP.then(function (d) {
          var folder = o.folder || ((d && d.access) || []).filter(function (a) { return a && typeof a.path === "string" && a.path.indexOf("Jobs/") === 0 && (a.verbs || []).indexOf("create") >= 0; }).map(function (a) { return a.path; })[0];
          if (!folder) throw new Error("its card names no Jobs/ folder it may add to");
          var t = new Date();
          var stamp = t.getFullYear() + "-" + two(t.getMonth() + 1) + "-" + two(t.getDate()) + " " + two(t.getHours()) + "." + two(t.getMinutes()) + "." + two(t.getSeconds());
          var name = String(o.name || o.kind).replace(/[\/\u0000-\u001f]/g, " ").trim().slice(0, 80) || o.kind;
          var fields = { kind: o.kind, status: "waiting" };
          if (o.target) fields.target = o.target;
          if (o.input !== undefined) fields.input = o.input;
          if (typeof o["do"] === "string" && o["do"]) fields["do"] = o["do"];
          return vc.createRecord({ path: folder + stamp + " " + name, body: "", types: ["job"], fields: fields });
        });
      },
      watch: function (job, cb, onError) {
        if (!job || typeof job.id !== "string" || typeof job.path !== "string") throw new TypeError("watch takes a job record");
        var folder = job.path.slice(0, job.path.lastIndexOf("/") + 1), f = jobFolders[folder], live = true;
        if (!f) {
          f = jobFolders[folder] = { cbs: [], stop: null };
          f.stop = vc.watch(folder, function (e) {
            f.cbs.slice().forEach(function (w) {
              if (e.upsert && e.upsert.id === w.id) w.cb(e.upsert);
              else if (e.remove === w.id) w.cb(null);
            });
          }, function (e) {
            // a watch that couldn't open isn't kept: the next jobs.watch on the folder tries again
            if (jobFolders[folder] === f) delete jobFolders[folder];
            f.cbs.slice().forEach(function (w) { if (w.onError) { try { w.onError(e); } catch (err) {} } });
          });
        }
        // never a version older than one already handed on (the read on joining can answer after a newer change)
        var last = 0;
        var mine = { id: job.id, onError: onError, cb: function (j) {
          if (!live) return;
          var at = j && typeof j.updatedAt === "string" ? Date.parse(j.updatedAt) : NaN;
          if (at === at) { if (at < last) return; last = at; }
          try { cb(j); } catch (e) {}
        } };
        f.cbs.push(mine);
        // as it is now: a watch already open for this folder sent its first records before this job was watched
        vc.getRecord(job.id).then(function (j) { mine.cb(j); }, function () {});
        return function () {
          live = false;
          var i = f.cbs.indexOf(mine);
          if (i >= 0) f.cbs.splice(i, 1);
          if (!f.cbs.length && jobFolders[folder] === f) { delete jobFolders[folder]; f.stop(); }
        };
      }
    };
  }
  // ── a failure the person sees (T-476 gptsim: an applet left on "Reading…" while its AI said it was ready) ──
  // the HTTP status of a refused call: the client's errors carry it, but not a 400's, which says it in its message
  var statusOf = function (e) {
    if (e && typeof e.status === "number") return e.status;
    var m = /\bfailed \((\d{3})\)/.exec(String(e && e.message));
    return m ? Number(m[1]) : null;
  };
  var isGrantRefusal = function (e) {
    return !!(e && (e.code === "not_granted" || e.code === "out_of_scope"));
  };
  // why(e): what went wrong in plain words, and the error's own first line (never a stack) for the AI that wrote it
  var why = function (e) {
    var status = statusOf(e);
    var raw = String(e && e.message ? e.message : e).replace(/^\s+/, "").split("\n")[0];
    if (raw.length > 300) raw = raw.slice(0, 299).replace(/[\uD800-\uDBFF]$/, "") + "…";
    // a refusal the app words itself (a card that doesn't name a type, or app.* naming the missing grant) is already plain: kept as it is
    var plain = status === 400 ? "Parachute didn't take how it asked your vault for something."
      : (status === 403 && /^Vault rejected/.test(raw)) || (isGrantRefusal(e) && raw === e.code) ? "It asked for something its card doesn't allow."
      : status === 404 ? "Something it asked your vault for isn't there."
      : status === 0 ? "It couldn't reach your vault." : raw;
    return { plain: plain, raw: plain === raw ? "" : raw };
  };
  var para = function (box, text, quiet) { var p = document.createElement("p"); p.textContent = text; p.style.margin = "0 0 4px"; if (quiet) p.style.color = "var(--muted)"; box.appendChild(p); return p; };
  var HINT = "Tell the AI that made it what this says, so it can fix it.";
  Object.defineProperty(window, "__parachuteWhy", { value: function (box, e) { var w = why(e); para(box, w.plain); if (w.raw) para(box, w.raw, true); para(box, HINT, true); } });
  // a call the app or the hub refused (HTTP >= 400, or a missing grant / out-of-scope refusal), that the applet didn't
  // catch: at the foot of the frame, over whatever it drew (or nothing, while it draws nothing), until closed. Not a
  // dropped network, nor any other rejection: the applet says those itself, and a throw while it draws stops it (code.ts)
  var notice = null;
  addEventListener("unhandledrejection", function (ev) {
    var e = ev.reason;
    if (!(statusOf(e) >= 400 || isGrantRefusal(e)) || !document.body) return;
    if (!notice) {
      notice = document.createElement("div");
      notice.setAttribute("role", "alert");
      notice.className = "parachute-notice";
      notice.style.cssText = "position:fixed;left:8px;right:8px;bottom:8px;z-index:2147483647;padding:10px 40px 8px 12px;border-radius:10px;border:1px solid var(--danger);background:var(--surface);color:var(--text);font:var(--size)/var(--leading) var(--sans);overflow-wrap:anywhere;box-shadow:0 2px 12px rgba(0,0,0,.18)";
    }
    notice.textContent = "";
    var head = para(notice, ""), b = document.createElement("strong"); b.textContent = "This applet couldn't do something."; head.appendChild(b);
    window.__parachuteWhy(notice, e);
    var x = document.createElement("button");
    x.type = "button"; x.textContent = "×"; x.setAttribute("aria-label", "Hide");
    x.style.cssText = "position:absolute;top:4px;right:4px;width:32px;height:32px;border:0;background:none;color:var(--muted);font:20px/1 var(--sans);cursor:pointer";
    x.onclick = function () { if (notice && notice.parentNode) notice.parentNode.removeChild(notice); };
    notice.appendChild(x);
    if (!notice.parentNode) document.body.appendChild(notice);
  });
  // ── what happened when it ran, for the shell's report on this device (src/applet/report.ts, T-721) ──
  // It stopped (compile: its module didn't load; render: a throw while it drew; runtime: an uncaught error; call: a call
  // refused that it didn't catch), or it drew and a moment later nothing had gone wrong. Only the error's first line,
  // a short stack and the frame's size: nothing it read. A few at most per run; the shell checks and throttles them.
  var reports = 0, stopped = false, okTimer = null;
  function firstLine(e) { var m = String(e && e.message ? e.message : e == null ? "" : e).replace(/^\s+/, "").split("\n")[0]; return m.length > 300 ? m.slice(0, 299) + "…" : m; }
  function reportNow(status, phase, e) {
    if (reports >= 5 || (status === "ok" && stopped)) return;
    if (status === "error") { stopped = true; if (okTimer) { clearTimeout(okTimer); okTimer = null; } }
    reports++;
    var stack = e && typeof e.stack === "string" ? e.stack.slice(0, 1024) : "";
    try { post({ uni: 1, type: "applet-report", report: { status: status, phase: phase || null, message: status === "error" ? firstLine(e) : null, stack: status === "error" ? stack : null, viewport: { w: innerWidth || 0, h: innerHeight || 0 }, layout: status === "ok" ? layoutNow() : null } }); } catch (x) { /* nothing to say it with */ }
  }
  // How the screen it drew is laid out (docs/WRITE-AN-APPLET.md "See it before you hand it over"), as numbers and yes/no
  // only, never a word of it: whether it scrolls sideways, its content's height, how many surfaces deep it goes (a
  // Card in a Card is 2), and whether its first screen has a focal part (a Lead, a Section, a StatGrid or a Figure).
  function layoutNow() {
    try {
      var root = document.documentElement, body = document.body;
      if (!root || !body || typeof document.querySelectorAll !== "function") return null;
      var SURFACE = ".pa-card, .pa-lead, .pa-callout, .pa-figure:not(.pa-figure-plain)";
      var surfaces = document.querySelectorAll(SURFACE), depth = 0;
      for (var i = 0; i < surfaces.length && i < 500; i++) {
        var d = 1, up = surfaces[i].parentElement;
        while (up && d < 20) { if (up.matches && up.matches(SURFACE)) d++; up = up.parentElement; }
        if (d > depth) depth = d;
      }
      var focal = false, first = document.querySelectorAll(".pa-lead, .pa-section, .pa-stat-grid, .pa-figure");
      for (var j = 0; j < first.length && j < 200 && !focal; j++) { var r = first[j].getBoundingClientRect(); focal = r.height > 0 && r.top < (innerHeight || 0); }
      return { sideways: Math.max(root.scrollWidth, body.scrollWidth) > (innerWidth || 0) + 1, height: Math.max(root.scrollHeight, body.scrollHeight), depth: depth, focal: focal };
    } catch (x) { return null; }
  }
  function drewOk() { if (!okTimer && !stopped) okTimer = setTimeout(function () { okTimer = null; reportNow("ok"); }, 1500); }
  Object.defineProperty(window, "__parachuteReport", { value: function (phase, e) { reportNow("error", phase, e); } });
  Object.defineProperty(window, "__parachuteMounted", { value: drewOk });
  addEventListener("error", function (ev) {
    if (!ev || (!ev.error && !ev.message)) return;
    // the browser's note that a size watcher (the kit's own, for the frame's height) took two passes: nothing stopped
    if (!ev.error && /ResizeObserver loop/.test(String(ev.message))) return;
    // a module page that drew nothing yet: its loader's line reports it (code.ts, "compile")
    var root = typeof document.getElementById === "function" ? document.getElementById("root") : null;
    if (window.__parachuteModule && root && !root.firstChild) return;
    reportNow("error", "runtime", ev.error || ev.message);
  });
  addEventListener("unhandledrejection", function (ev) { if (!ev || !("reason" in ev)) return; var e = ev.reason; reportNow("error", statusOf(e) >= 400 || isGrantRefusal(e) ? "call" : "runtime", e); });
  // plain HTML: drawn once it has loaded. A module page says so itself once React has it (code.ts)
  addEventListener("load", function (ev) { if (ev && "data" in ev) return; if (!window.__parachuteModule) drewOk(); });
  // What the kit's CSS would read with :has(), marked as classes for HTML the kit's parts didn't draw (List and Page mark
  // their own): <html> holds a .pa-page (no frame column then, on any browser), and, on a WebView without :has() (the
  // Daylight DC-1), a row with a mark and its list take the marks' columns. Kept as the page changes, as :has() was.
  (function () {
    try {
      var root = document.documentElement;
      if (!root || !root.classList || typeof document.getElementsByClassName !== "function" || typeof MutationObserver !== "function") return;
      var pages = document.getElementsByClassName("pa-page"), marks = document.getElementsByClassName("pa-row-mark");
      var noHas = !(window.CSS && CSS.supports && CSS.supports("selector(:has(a))"));
      // the rows and lists this frame marked itself: only these are ever let go (a class the applet set at the start stays
      // its own; one it sets again later on a row the frame marked is taken as the frame's)
      var mine = { "pa-has-mark": new Set(), "pa-has-marks": new Set() };
      var holds = function (el, cls) { return el && el.classList.contains(cls); };
      // a class change matters when the element is, or was, a row, a list or a mark
      var KIN = /(^|\s)pa-(row|list|row-mark)(\s|$)/;
      var near = function (rec) { return rec.type !== "attributes" || KIN.test(rec.oldValue || "") || KIN.test(rec.target.getAttribute("class") || ""); };
      var sync = function (records) {
        if (holds(root, "pa-has-page") !== pages.length > 0) root.classList.toggle("pa-has-page", pages.length > 0);
        if (!noHas || (records && !records.some(near))) return;
        var want = { "pa-has-mark": new Set(), "pa-has-marks": new Set() };
        for (var k = 0; k < marks.length; k++) {
          var row = marks[k].closest(".pa-row"), list = marks[k].closest(".pa-list");
          if (row) want["pa-has-mark"].add(row);
          if (list) want["pa-has-marks"].add(list);
        }
        Object.keys(want).forEach(function (cls) {
          mine[cls].forEach(function (el) { if (!want[cls].has(el)) { mine[cls].delete(el); if (holds(el, cls)) el.classList.remove(cls); } });
          want[cls].forEach(function (el) { if (!holds(el, cls)) { el.classList.add(cls); mine[cls].add(el); } });
        });
      };
      sync();
      // on the DC-1 a class an applet's own render rewrites (React setting className) is put back too
      new MutationObserver(sync).observe(root, noHas ? { childList: true, subtree: true, attributes: true, attributeOldValue: true, attributeFilter: ["class"] } : { childList: true, subtree: true });
    } catch (e) {}
  })();
  Object.freeze(uni.theme);
  var kit = Object.freeze(uni);
  Object.defineProperty(window, "uni", { value: kit, writable: false, configurable: false });
  // configurable, so an applet written for the Uni app that declares its own top-level "parachute" still loads
  Object.defineProperty(window, "parachute", { value: kit, writable: false, configurable: true });
})();`;
