// A bench fixture (docs/BENCH.md): compiles, then throws the moment it draws (a field read off undefined).
import { Page } from "parachute";

type Rec = { fields: { title: string } };

export default function Throws() {
  const missing = undefined as unknown as Rec;
  return <Page title="Throws"><p>{missing.fields.title}</p></Page>;
}
