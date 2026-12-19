// The craft notes (`check-applet --craft`): each fires on what it names, and not on code that composes a screen well.
import { describe, expect, it } from "vitest";
import { craft } from "./craft.ts";

const rules = (code: string, kind?: "tsx" | "html") => craft(code, kind).map((n) => n.rule);

const GOOD = `import { Page, Lead, Section, List, Card, Empty, Button, Figure, Tag } from "parachute";
export default function App({ rows }: { rows: { key: string; title: string }[] }) {
  const [open, setOpen] = useState<Row | null>(null); // a generic, not a tag
  return (
    <Page title="Books">
      <Lead title="Reading now" value={rows.length > 0 ? rows.length : "none"} actions={<Button kind="primary" onPress={() => setOpen(null)}>Add</Button>} />
      <Section title="This week">
        <Card title="Shelf"><Section title="Next"><List rows={rows} /></Section></Card>
        <Card title="Done" />
        <Card title="Later">{rows.length > 2 && <Tag>many</Tag>}</Card>
      </Section>
      <Figure label="Read" value={3} />
      <Empty title="No books yet" action={{ label: "Add a book", onPress: () => setOpen(null) }}>Books you add show here.</Empty>
      <Button onPress={() => 1 > 0}>Plain</Button>
    </Page>
  );
}`;

describe("craft notes", () => {
  it("say nothing of a screen composed as the guide says", () => expect(craft(GOOD)).toEqual([]));

  it("see a second primary, where it is", () => {
    const notes = craft(`<Button kind="primary">A</Button>\n<Button kind={"primary"}>B</Button>`);
    expect(notes.map((n) => [n.rule, n.line])).toEqual([["primary", 2]]);
  });

  it("see a Card in a Card, not a Card after a self-closed one", () => {
    expect(rules(`<Card title="a"><div><Card title="b">x</Card></div></Card>`)).toEqual(["card-in-card"]);
    expect(rules(`<Card title="a" /><Card title="b">x</Card>`)).toEqual([]);
    expect(rules(`<Card title="a" onPress={() => go(x > 1)}>x</Card><Card title="b" />`)).toEqual([]);
  });

  it("see an Empty with no action", () => {
    expect(rules(`<Empty>Nothing yet</Empty>`)).toEqual(["empty-action"]);
    expect(rules(`<Empty title="No notes" action={{ label: "Add", onPress: add }} />`)).toEqual([]);
  });

  it("see many parts and no focal one, counting only the kit's", () => {
    const many = `import { Page, List, Button } from "parachute";\n<Page title="x">${"<List rows={r} /><Button>b</Button>".repeat(4)}</Page>`;
    expect(rules(many)).toEqual(["focal"]);
    expect(rules(many.replace("<Page title=\"x\">", "<Page title=\"x\"><Section title=\"s\">").replace("import { Page,", "import { Page, Section,"))).toEqual([]);
    expect(rules(`<Page title="x">${"<Mine /><Other />".repeat(5)}</Page>`)).toEqual([]);
  });

  it("read comments as nothing", () => expect(rules(`// <Button kind="primary"> <Button kind="primary">\n<Empty action={a} />`)).toEqual([]));

  it("read an HTML applet's primaries only", () => {
    expect(rules(`<button class="pa-button pa-primary">A</button><button class="pa-primary">B</button>`, "html")).toEqual(["primary"]);
    expect(rules(`<button class="pa-button pa-primary">A</button><div class="pa-card"><div class="pa-card">x</div></div>`, "html")).toEqual([]);
  });
});
