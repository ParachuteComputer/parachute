// Sign in to Techne (docs/design/TECHNE.md, "Signing in on Techne's own page"): an applet that acts on Techne needs this
// device signed in there for it, on Techne's own page (email, phone, passkey or key).
import { Link } from "react-router";
import { stopWaiting } from "../services/techneOauth";
import { SignInStep } from "./SignInStep";

export function TechneSignInStep({ name, host, onSignIn, onClose }: { name: string; host: string; onSignIn: () => Promise<void>; onClose: () => void }) {
  return (
    <SignInStep to="Techne" onSignIn={onSignIn} onStop={stopWaiting} onClose={onClose}
      says={<>{name} acts as you on Techne ({host}). Sign in on Techne's own page, with your email, phone, passkey or key.</>}
      waits={<>Finish signing in on Techne's page in your browser. {name} goes on once you're back.</>}>
      <p className="quiet small">Or <Link to="/settings/applets">use your key instead</Link>.</p>
    </SignInStep>
  );
}
