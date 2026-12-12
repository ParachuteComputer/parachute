// A small applet for e2e/attachments.spec.ts (T-684): the attachments API against a real hub. One tap runs it through:
// attach a picture and a text file by their names, list them, a thumbnail of the picture, a window of the text, the
// record with its attachments, a sound's transcript as the hub has it, and a detach. What each answered is shown as JSON for the spec to read.
import { useState } from "react";
import { Button, Page, vault, type Attachment } from "parachute";

const picture = async (): Promise<Blob> => {
  const c = document.createElement("canvas");
  c.width = 64; c.height = 48;
  const g = c.getContext("2d")!;
  g.fillStyle = "#3a7"; g.fillRect(0, 0, 64, 48);
  return new Promise((ok, no) => c.toBlob((b) => (b ? ok(b) : no(new Error("no picture"))), "image/png"));
};
const widthOf = async (b: Blob) => new DataView(await b.slice(16, 20).arrayBuffer()).getUint32(0);

export default function AttachmentsProbe() {
  const [out, setOut] = useState("");
  const run = async () => {
    try {
      const [rec] = await vault.queryRecords({ pathPrefix: "Attached/" });
      const owl = await vault.attach(rec.id, await picture(), { name: "Owl sketch" });
      const notes = await vault.attach(rec.id, { bytes: new TextEncoder().encode("abcdefghij"), type: "text/plain", name: "notes.txt" });
      const listed: Attachment[] = await vault.attachments(rec.id);
      const thumb = await vault.file(rec.id, owl, { width: 32 });
      const whole = await vault.file(rec.id, owl);
      const window = await vault.text(rec.id, notes, { offset: 2, length: 3 });
      // a sound to be transcribed: the hub marks how its transcription goes on the attachment
      const memo = await vault.attach(rec.id, { bytes: new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 1, 2, 3, 4]), type: "audio/webm", name: "memo" }, { transcribe: true });
      const transcript = await vault.text(rec.id, memo).then((t) => `read: ${t.text}`, (e: unknown) => (e instanceof Error ? e.message : String(e)));
      const withAtts = await vault.getRecord(rec.id, { includeAttachments: true });
      await vault.detach(rec.id, notes);
      const after = await vault.attachments(rec.id);
      setOut(JSON.stringify({
        owl: { name: owl.name, kind: owl.kind, width: owl.width, height: owl.height, embed: owl.embed },
        notes: { name: notes.name, kind: notes.kind },
        listed: listed.map((a) => [a.name, a.kind]).sort(),
        thumb: { type: thumb.type, width: await widthOf(thumb) },
        whole: { type: whole.type, width: await widthOf(whole) },
        window,
        memo: { name: memo.name, kind: memo.kind },
        transcript,
        included: withAtts?.attachments?.length ?? null,
        after: after.map((a) => a.name),
      }, null, 2));
    } catch (e) {
      setOut(`failed: ${e instanceof Error ? e.message : String(e)}`);
    }
  };
  return (
    <Page title="Attachments">
      <Button onClick={() => void run()}>Run</Button>
      <pre aria-label="Answers" style={{ whiteSpace: "pre-wrap", fontSize: 12 }}>{out}</pre>
    </Page>
  );
}
