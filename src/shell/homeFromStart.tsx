// The starting layout's own move from `/` to its home (Vault), made only while the address is still `/`.
import { useEffect } from "react";
import { useNavigate } from "react-router";

/** In place of `<Navigate replace>`, whose effect replaces whatever entry is current when it runs: a tap on the bar that
 *  lands between the render that decided the move (the settings arriving) and that effect would be replaced by the home,
 *  so a tap on Applets opened Vault (T-601, e2e/bundles.spec.ts). The person's tap wins. */
export default function HomeFromStart({ to }: { to: string }) {
  const navigate = useNavigate();
  useEffect(() => { if (window.location.pathname === "/") void navigate(to, { replace: true }); }, [to]); // eslint-disable-line react-hooks/exhaustive-deps
  return null;
}
