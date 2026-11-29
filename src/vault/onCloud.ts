// Is a vault on Parachute Cloud (or a door that runs Cloud's workers)? Its record says so (the hub's descriptor said
// `door: "cloud"` at the sign-in, vault/signInFlow.ts), or it is on Cloud's own hub, or the Cloud serving this page
// (vault/hosted.ts) is its hub. There the person's account (export, connected AIs, deleting it) is on Cloud's account
// page, Settings › Your account (views/AccountSettings.tsx); on a box or a hub of one's own it is the hub's own.
import { hostedNow, servedBy } from "./hosted";
import { CLOUD } from "./parachute";
import { originOf, type VaultRecord } from "./store";

export const onCloud = (v: Pick<VaultRecord, "issuer" | "door"> | null | undefined): boolean =>
  !!v && (originOf(v.issuer) === CLOUD || v.door === "cloud" || (!!hostedNow()?.cloud && servedBy(originOf(v.issuer))));
