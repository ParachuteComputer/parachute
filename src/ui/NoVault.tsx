import { Link } from "react-router";
import { Bar } from "./Bar";

export default function NoVault() {
  return (
    <main className="screen">
      <Bar title="Not here" back="/" deadEnd />
      <div className="card"><p>This device doesn't hold that vault.</p><Link to="/add">Add a Parachute</Link></div>
    </main>
  );
}
