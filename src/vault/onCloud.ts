// Is a vault on Parachute Cloud? It is on Cloud's own hub, or the Cloud serving this page (vault/hosted.ts) is its hub.
// Not a hub that only calls itself `door: "cloud"`: any hub can say that, and the app would then send the person to
// that hub's own /console as their account page (review, PR #261). There the person's account (export, connected AIs, deleting it) is on Cloud's account
// page, Settings › Your account (views/AccountSettings.tsx); on a box or a hub of one's own it is the hub's own.
import { hostedNow, servedBy } from "./hosted";
import { CLOUD } from "./parachute";
import { originOf, type VaultRecord } from "./store";

export const onCloud = (v: Pick<VaultRecord, "issuer" | "door"> | null | undefined): boolean =>
  !!v && (originOf(v.issuer) === CLOUD || (!!hostedNow()?.cloud && servedBy(originOf(v.issuer))));
