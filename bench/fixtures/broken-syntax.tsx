// A bench fixture (docs/BENCH.md): code that doesn't compile. The bench must report it, never pass it.
import { Page } from "parachute";

export default function Broken() {
  return <Page title="Broken">{ items.map((i) => <p key={i}>{i}</p> }</Page>;
}
