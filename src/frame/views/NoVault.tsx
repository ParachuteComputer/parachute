import { useParams } from "react-router";
import NoVaultCard from "../../ui/NoVault";
import { Bar } from "../../ui/Bar";
import { useHome, useVaultsLoaded } from "../data";
import { VaultsToOpen } from "./Launcher";

/** Until the shell has said which vaults this device holds, every vault looks missing: say nothing until then. A vault
 *  the person reaches on a Parachute this device is signed in to, not opened here yet (made in the console, on another
 *  device, by an AI), is one tap away, as on the list (T-564): the address doesn't dead-end at "Not here". */
export default function NoVault() {
  const loaded = useVaultsLoaded();
  const { vault } = useParams();
  const parachutes = useHome().parachutes ?? [];
  if (!loaded) return null;
  const p = vault ? parachutes.find((x) => x.fresh?.includes(vault)) : undefined;
  if (!p || !vault) return <NoVaultCard />;
  return (
    <main className="screen">
      <Bar title={vault} back="/" deadEnd />
      <div className="card">
        <p>{vault} is on {p.name}, not open on this device yet.</p>
        <VaultsToOpen p={{ ...p, fresh: [vault] }} />
      </div>
    </main>
  );
}
