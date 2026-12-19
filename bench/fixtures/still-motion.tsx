// A bench fixture (docs/BENCH.md): a spinner that turns forever, written with its own CSS animation rather than the
// motion tokens, so it keeps turning in a still look (Daylight) where every token is 0ms.
import { Page } from "parachute";

export default function StillMotion() {
  return (
    <Page title="Still motion">
      <style>{"@keyframes bench-spin { to { transform: rotate(1turn); } }"}</style>
      <p>Waiting <span aria-hidden="true" style={{ display: "inline-block", animation: "bench-spin 1s linear infinite" }}>◐</span></p>
    </Page>
  );
}
