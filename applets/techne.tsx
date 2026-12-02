// Techne (docs/design/TECHNE.md): your profile on Techne and one circle's posts, read as you with your key, a line to
// post there, and Delete on what this applet posted. Reading is on its card, where you tick the circle; the first post
// asks you, on Parachute's own sheet, and your yes is signed for this one thing. It can delete only what it posted.
// Install: scripts/install-applets.ts techne --set techne=<the AppView's origin> --set circle=<a circle's DID>
// --set circleName=<what to call it>.
import { useEffect, useState } from "react";
import { Empty, List, Loading, Page, Problem, ready, techne, toast, when, Write } from "parachute";

type Profile = { did: string; handle?: string; displayName?: string; bio?: string };
type Post = { uri: string; author: string; record: { text?: string; createdAt?: string } };

// the circle it works in (its card names it, and you tick it there), filled in when it is installed
const CIRCLE = "{{circle}}";
const CIRCLE_NAME = "{{circleName}}";
const rkeyOf = (uri: string) => uri.split("/").pop() ?? "";
// a post is known by its author and rkey: Techne's list names it under another collection than the create answered
// (staging, 12-02: pub.techne.draft.post on create, coop.lexicon.post in the list)
const keyOf = (uri: string) => { const [did = "", , rkey = ""] = uri.replace(/^at:\/\//, "").split("/"); return `${did} ${rkey}`; };

export default function Techne() {
  const [me, setMe] = useState<Profile | null>(null);
  const [posts, setPosts] = useState<Post[] | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  // what it posted while open: the only posts it offers to delete (the shell lets it delete no other)
  const [mine, setMine] = useState<string[]>([]);

  const load = async () => {
    try {
      const who = await techne.me();
      const [profile, circle] = await Promise.all([
        techne.call<Profile>("social.scenius.getProfile", { params: { did: who.did } }),
        techne.call<{ records: Post[] }>("social.scenius.listCirclePosts", { params: { collective: CIRCLE } }),
      ]);
      setMe(profile);
      setPosts(circle.records);
      setError(null);
    } catch (e) { setError(e); }
  };
  useEffect(() => { ready().then(load); }, []);

  const post = async () => {
    const t = text.trim();
    if (!t) return;
    setBusy(true);
    try {
      // the first time, Parachute asks you whether it may post as you; Not now leaves it unsent
      const made = await techne.call<{ uri: string }>("social.scenius.createCirclePost", { input: { collective: CIRCLE, post: { text: t, createdAt: new Date().toISOString() } } });
      setMine((m) => [...m, keyOf(made.uri)]);
      setText("");
      toast("Posted");
      await load();
    } catch (e) {
      toast(e instanceof Error ? e.message : "Not posted");
    } finally { setBusy(false); }
  };
  const remove = async (uri: string) => {
    try {
      await techne.call("social.scenius.deleteCirclePost", { input: { collective: CIRCLE, rkey: rkeyOf(uri) } });
      setMine((m) => m.filter((x) => x !== keyOf(uri)));
      toast("Deleted");
      await load();
    } catch (e) { toast(e instanceof Error ? e.message : "Not deleted"); }
  };

  const name = me?.displayName || me?.handle || "You";
  return (
    <Page kicker="Techne" title={me ? name : "Techne"} onRefresh={load}>
      {error ? <Problem error={error} onRetry={load} /> : me === null ? <Loading /> : <>
        {me.handle && <p className="quiet">@{me.handle}</p>}
        {me.bio && <p>{me.bio}</p>}
        <Write label={`Post in ${CIRCLE_NAME}`} labelled value={text} onChange={setText} onSend={post} send="Post" canSend={!!text.trim()} busy={busy} maxLength={2000} />
        {posts && posts.length
          ? <List label={`In ${CIRCLE_NAME}`} rows={posts.map((p) => ({ key: p.uri, title: p.record.text ?? "", meta: when.day(p.record.createdAt ?? ""),
              ...(mine.includes(keyOf(p.uri)) ? { aside: "Delete", label: `Delete “${(p.record.text ?? "").slice(0, 40)}”`, onPress: () => void remove(p.uri) } : {}) }))} />
          : <Empty>Nothing posted in {CIRCLE_NAME} yet.</Empty>}
      </>}
    </Page>
  );
}
