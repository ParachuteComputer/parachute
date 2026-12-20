// A bench fixture (docs/BENCH.md): a 30px button, too small for a finger on a touch screen (44px each way).
import { Page } from "parachute";

export default function SmallTarget() {
  return (
    <Page title="Small target">
      <p>One button, too small to tap.</p>
      <button aria-label="More" style={{ width: 30, height: 30, minWidth: 0, minHeight: 0, padding: 0, border: "1px solid currentColor", background: "transparent", color: "inherit" }}>…</button>
    </Page>
  );
}
