import { useCallback, useEffect, useState } from "react";
import { Button, Field, Page, Problem, ready, techne } from "parachute";

type Post = { uri: string; record?: { text?: string } };
const CIRCLE = "{{circle}}";
const CIRCLE_NAME = "{{circleName}}";
const keyOf = (uri: string) => { const [did = "", , rkey = ""] = uri.replace(/^at:\/\//, "").split("/"); return `${did} ${rkey}`; };

export default function TechneMinimal() {
  const [name, setName] = useState("");
  const [posts, setPosts] = useState<Post[]>([]);
  const [mine, setMine] = useState<string[]>([]);
  const [draft, setDraft] = useState("");
  const [err, setErr] = useState<string | null>(null);

  const load = useCallback(async () => {
    const me = await techne.me();
    const [prof, res] = await Promise.all([
      techne.call<{ displayName?: string }>("social.scenius.getProfile", { params: { did: me.did } }),
      techne.call<{ records?: Post[] }>("social.scenius.listCirclePosts", { params: { collective: CIRCLE } }),
    ]);
    setName(prof.displayName || me.handle || me.did);
    setPosts(res.records ?? []);
  }, []);

  useEffect(() => {
    void ready().then(load).catch((e) => setErr(String(e)));
  }, [load]);

  const post = async () => {
    const text = draft.trim();
    if (!text) return;
    const made = await techne.call<{ uri?: string }>("social.scenius.createCirclePost", { input: { collective: CIRCLE, post: { text, createdAt: new Date().toISOString() } } });
    setDraft("");
    if (made.uri) setMine((prev) => [...prev, keyOf(made.uri!)]);
    await load();
  };

  const del = async (uri: string) => {
    const rkey = uri.split("/").pop() ?? "";
    await techne.call("social.scenius.deleteCirclePost", { input: { collective: CIRCLE, rkey } });
    await load();
  };

  if (err) return <Page title="Techne"><Problem error={err} /></Page>;
  return (
    <Page title={name || "Techne"}>
      <section aria-label={`In ${CIRCLE_NAME}`}>
        <Field label={`Post in ${CIRCLE_NAME}`} value={draft} onChange={setDraft} />
        <Button kind="primary" onClick={() => void post()}>Post</Button>
        {posts.map((p) => {
          const text = p.record?.text ?? "";
          return (
            <article key={p.uri || text}>
              <p>{text}</p>
              {mine.includes(keyOf(p.uri)) && <Button onClick={() => void del(p.uri)}>Delete “{text}”</Button>}
            </article>
          );
        })}
      </section>
    </Page>
  );
}
