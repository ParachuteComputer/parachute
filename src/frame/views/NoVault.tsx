import { useParams } from "react-router";
import NoVaultCard from "../../ui/NoVault";
import { Bar } from "../../ui/Bar";
import { useHome, useHomeLoaded, useVaultsLoaded } from "../data";
import { VaultsToOpen } from "./Launcher";

/** Until the shell has said which vaults this device holds, every vault looks missing: say nothing until then. A vault
 *  the person reaches on a Parachute this device is signed in to, not opened here yet (made in the console, on another
 *  device, by an AI), is one tap away, as on the list (T-564): the address doesn't dead-end at "Not here". */
export default function NoVault() {
  const vaultsLoaded = useVaultsLoaded(), homeLoaded = useHomeLoaded();
  const { vault: key } = useParams();
  const parachutes = useHome().parachutes ?? [];
  if (!vaultsLoaded || !homeLoaded) return null;
  // the address names a vault by its name, or `name@host` where two Parachutes have one of that name (store.ts keyFor)
  const at = (key ?? "").lastIndexOf("@");
  const name = at > 0 ? key!.slice(0, at) : key ?? "";
  const host = at > 0 ? key!.slice(at + 1) : null;
  const offers = name ? parachutes.filter((p) => p.fresh?.includes(name) && (host === null || p.host === host)) : [];
  if (!offers.length) return <NoVaultCard />;
  return (
    <main className="screen">
      <Bar title={name} back="/" deadEnd />
      <div className="card">
        <p>{offers.length === 1 ? `${name} is on ${offers[0].name}, not open on this device yet.` : `${name} is on ${offers.length} of your Parachutes, not open on this device yet.`}</p>
        {offers.map((p) => <VaultsToOpen key={p.hub} p={{ ...p, fresh: [name] }} />)}
      </div>
    </main>
  );
}
