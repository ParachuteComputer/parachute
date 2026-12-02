// Parachute's client metadata for one Techne instance, from the app's own tables (src/applet/techne.ts: METHODS,
// CIRCLE_SPACE, the instance's AppView DID and client_id), so the files parachute.computer serves list exactly what the
// shell may ask for. Prints JSON. (bun: techne.ts reaches a JSON import that node wants marked.)
//   bun tools/techne-client-metadata.ts https://techne.computer/            > site/techne/client-metadata.json
//   bun tools/techne-client-metadata.ts https://beacon-staging.gitcoin.co/  > site/techne/staging/client-metadata.json
import { CIRCLE_SPACE, instanceOf, METHODS } from "../src/applet/techne.ts";

const at = process.argv[2] ?? "https://techne.computer/";
const i = instanceOf({ at, can: [] });
if (!i.client.startsWith("https://parachute.computer/")) throw new Error(`${at} isn't a Techne instance Parachute knows`);
const meta = {
  client_id: i.client,
  client_name: "Parachute",
  client_uri: "https://parachute.computer",
  logo_uri: "https://parachute.computer/icon-512.png",
  tos_uri: "https://parachute.computer/terms/",
  policy_uri: "https://parachute.computer/privacy/",
  application_type: "native",
  grant_types: ["authorization_code", "refresh_token"],
  response_types: ["code"],
  // required by atproto's metadata rules; nothing signs in through it (a program has no browser)
  redirect_uris: ["computer.parachute:/techne/callback"],
  scope: ["atproto", ...Object.keys(METHODS).map((m) => `rpc:${m}?aud=${i.did}%23atproto_appview`), CIRCLE_SPACE].join(" "),
  token_endpoint_auth_method: "none",
  dpop_bound_access_tokens: true,
};
process.stdout.write(JSON.stringify(meta, null, 2) + "\n");
