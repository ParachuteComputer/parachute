// The applets the end-to-end tests install: Parachute's own folder (applets/), and the tests' own in
// e2e/fixtures/applets/ (Journal: Parachute's own until T-582, kept here as an everyday applet of a vault's).
import { existsSync } from "node:fs";
import { appletRecord as fromFolder, withImports as withImportsFrom, type AppletRecord } from "../applets/record.ts";

const FIXTURES = new URL("./fixtures/applets/", import.meta.url);
const dirOf = (name: string) => (existsSync(new URL(`${name}.json`, FIXTURES)) ? FIXTURES : undefined);
export type { AppletRecord };
export const appletRecord = (name: string, vars: Record<string, string> = {}) => fromFolder(name, vars, dirOf(name));
export const withImports = (name: string, vars: Record<string, string> = {}) => withImportsFrom(name, vars, dirOf(name));
