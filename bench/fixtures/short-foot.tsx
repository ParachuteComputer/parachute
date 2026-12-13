// A bench fixture (docs/BENCH.md): a composer pinned to the foot, but held 56px above it for a bar the frame doesn't
// have: the blank band at the foot that Daylight showed (T-683), drawn on purpose.
import { Page } from "parachute";

export default function ShortFoot() {
  return (
    <Page title="Short foot">
      <p>Messages go here.</p>
      <form style={{ position: "fixed", left: 0, right: 0, bottom: 56, display: "flex", gap: 8, padding: 12, background: "var(--surface)" }}>
        <input aria-label="Message" style={{ flex: 1 }} />
        <button>Send</button>
      </form>
    </Page>
  );
}
