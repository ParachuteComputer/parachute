// A bench fixture (docs/BENCH.md): words in a pale grey on the page, under the 4.5:1 a reader needs. The large heading
// in the same grey passes, as large text needs only 3:1.
import { Page } from "parachute";

export default function LowContrast() {
  return (
    <Page title="Low contrast">
      <p>These words are plain ink.</p>
      <p style={{ color: "#aaa" }}>Faint words</p>
      <p style={{ color: "#888", fontSize: 28 }}>Large grey</p>
    </Page>
  );
}
