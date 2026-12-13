// A bench fixture (docs/BENCH.md): a line that can't wrap, wider than a phone, so the page scrolls sideways.
import { Page } from "parachute";

export default function Overflow() {
  return <Page title="Overflow"><pre style={{ whiteSpace: "pre" }}>{"a_long_line_that_never_wraps_".repeat(12)}</pre><div style={{ width: 1800 }}>Wide</div></Page>;
}
