// The Mac app's version (scripts/mac-version.sh). A build of next: <major>.<minor>.<commit count> of tauri.conf.json
// (0.9.<count> since 0.9.0), its own patch left out. Tauri's updater offers a build only when its version is higher
// (semver) than the running one's, so a newer commit must read higher, and as a number: 0.1.10 after 0.1.9, and still
// after tauri.conf.json moves from 0.9.0 to 0.9.1. Before T-476 every Mac build was 0.1.0, which the updater reads as
// "nothing newer". A release (--release <tag>, T-601, T-630): the tag's version, which is tauri.conf.json's or a
// pre-release of it (v0.9.1-beta.2 while tauri.conf.json says 0.9.1), as its APK.
import { describe, expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const HERE = resolve(__dirname, "..");
const git = (cwd: string, ...args: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.test", "-c", "commit.gpgsign=false", ...args], { cwd, encoding: "utf8" });
const run = (repo: string, env: Record<string, string> = {}, args: string[] = []) => execFileSync(join(repo, "scripts/mac-version.sh"), args, { cwd: repo, encoding: "utf8", stdio: "pipe", env: { ...process.env, ...env } }).trim();
const commit = (repo: string, msg: string) => git(repo, "commit", "-q", "--allow-empty", "-m", msg);

/** Semver's order, as the updater compares (the semver crate): numbers first; then a pre-release below its release. */
function newer(a: string, b: string): boolean {
  const parse = (v: string) => { const [core, pre] = v.split("-", 2); return { n: core.split(".").map(Number), pre }; };
  const [x, y] = [a, b].map(parse);
  for (let i = 0; i < 3; i++) if (x.n[i] !== y.n[i]) return x.n[i] > y.n[i];
  if (!x.pre !== !y.pre) return !x.pre;
  return (x.pre ?? "") > (y.pre ?? "");  // enough for these tests: one-part pre-releases only
}
/** tauri.conf.json moves to `version` in a new commit on next, and the clone takes it */
function bump(origin: string, clone: string, version: string) {
  writeFileSync(join(origin, "src-tauri/tauri.conf.json"), JSON.stringify({ version }));
  git(origin, "commit", "-q", "-am", `version ${version}`);
  git(clone, "pull", "-q");
}

const made: string[] = [];
const tmp = (name: string) => { const d = mkdtempSync(join(tmpdir(), `mac-version-${name}-`)); made.push(d); return d; };
/** next with `commits` commits (the first holds the scripts and a tauri.conf.json at `version`), and a clone of it */
function repoWith(commits: number, version = "0.1.0") {
  const origin = tmp("origin"), parent = tmp("clone");
  git(origin, "init", "-q", "-b", "next");
  mkdirSync(join(origin, "scripts")); mkdirSync(join(origin, "src-tauri"));
  for (const s of ["mac-version.sh", "play-version-code.sh"]) copyFileSync(join(HERE, "scripts", s), join(origin, "scripts", s));
  writeFileSync(join(origin, "src-tauri/tauri.conf.json"), JSON.stringify({ version }));
  git(origin, "add", ".");
  commit(origin, "scripts");
  for (let i = 1; i < commits; i++) commit(origin, `c${i}`);
  git(parent, "clone", "-q", `file://${origin}`, "c");
  return { origin, clone: join(parent, "c") };
}
const cleanup = () => { for (const d of made.splice(0)) rmSync(d, { recursive: true, force: true }); };

describe("Mac version", () => {
  it("is 0.1.<commit count>, the same for a commit, and newer with each commit of next", () => {
    try {
      const { origin, clone } = repoWith(9);
      const first = run(clone);
      expect(first).toBe("0.1.9");
      expect(run(clone)).toBe(first);
      commit(origin, "next moves");
      git(clone, "pull", "-q");
      const second = run(clone);
      expect(second).toBe("0.1.10");
      // newer as a number, as the updater reads it (as text, 0.1.10 sorts before 0.1.9)
      expect(newer(second, first)).toBe(true);
    } finally { cleanup(); }
  });

  it("takes tauri.conf.json's major.minor, so 0.9.<count> is newer than every 0.1.<count> build", () => {
    try {
      const { clone } = repoWith(5, "0.9.0");
      const v = run(clone);
      expect(v).toBe("0.9.5");
      // a Mac on a 0.1.<count> build of next (before 0.9.0) is offered it, however high its count
      expect(newer(v, "0.1.9999")).toBe(true);
    } finally { cleanup(); }
  });

  it("a build of next keeps rising when tauri.conf.json moves to 0.9.1 and 0.9.2: the patch is the count", () => {
    try {
      const { origin, clone } = repoWith(19, "0.9.0");
      const installed = run(clone);
      expect(installed).toBe("0.9.19");
      bump(origin, clone, "0.9.1");
      const after = run(clone);
      expect(after).toBe("0.9.20");
      expect(newer(after, installed)).toBe(true);
      bump(origin, clone, "0.9.2");
      expect(run(clone)).toBe("0.9.21");
      expect(newer(run(clone), after)).toBe(true);
      // why not 0.9.1-next.<count>: semver reads it lower than the 0.9.<count> a Mac already runs, so it would never update
      expect(newer("0.9.1-next.20", installed)).toBe(false);
      expect(newer("0.9.1-next.20", "0.9.1")).toBe(false);
      // a new minor still reads higher than every build of the old one
      bump(origin, clone, "0.10.0");
      expect(newer(run(clone), "0.9.99999")).toBe(true);
    } finally { cleanup(); }
  });

  it("a release (--release) is tauri.conf.json's version as it is, with no count and no branch check", () => {
    try {
      const { clone } = repoWith(7, "0.9.1");
      expect(run(clone, {}, ["--release"])).toBe("0.9.1");
      const zero = repoWith(4, "0.9.0");
      expect(run(zero.clone, {}, ["--release"])).toBe("0.9.0");
      // a tag on main is behind next, or off it: a release doesn't count, so it doesn't care
      git(zero.clone, "switch", "-q", "-c", "elsewhere");
      commit(zero.clone, "only here");
      expect(run(zero.clone, {}, ["--release"])).toBe("0.9.0");
      expect(() => run(zero.clone)).toThrow(/origin\/next/);
    } finally { cleanup(); }
  });

  it("a release tag (--release <tag>) is tauri.conf.json's version, or a beta or rc of it, and nothing else", () => {
    try {
      const { clone } = repoWith(7, "0.9.1");
      const rel = (tag: string) => run(clone, {}, ["--release", tag]);
      expect(rel("v0.9.1")).toBe("0.9.1");
      // betas and release candidates of 0.9.1 are cut without touching tauri.conf.json
      expect(rel("v0.9.1-beta.1")).toBe("0.9.1-beta.1");
      expect(rel("v0.9.1-beta.12")).toBe("0.9.1-beta.12");
      expect(rel("v0.9.1-rc.2")).toBe("0.9.1-rc.2");
      // each reads newer than the stable before it and the beta before it, and the release newer than all of them
      // (the full order, through Tauri's own updater, is src-tauri/src/updates.rs a_beta_mac_takes_each_newer_pre_release_in_order)
      expect(newer(rel("v0.9.1-beta.1"), "0.9.0")).toBe(true);
      expect(newer(rel("v0.9.1-rc.2"), rel("v0.9.1-beta.12"))).toBe(true);
      expect(newer(rel("v0.9.1"), rel("v0.9.1-rc.2"))).toBe(true);
      // another version than tauri.conf.json's: move it first
      expect(() => rel("v0.9.2-beta.1")).toThrow(/tauri\.conf\.json says 0\.9\.1/);
      expect(() => rel("v0.9.0")).toThrow(/tauri\.conf\.json says 0\.9\.1/);
      // not a release tag: no v, another pre-release word, a zero-led or missing number, build metadata, a fourth part
      for (const bad of ["0.9.1", "v0.9.1-alpha.1", "v0.9.1-beta", "v0.9.1-beta.0", "v0.9.1-beta.01", "v0.9.1-beta1", "v0.9.1-rc.1.2", "v0.9.1+5", "v0.9.1.2", "v0.9.1-next.700", "dry-run-0.9.1.5", "v0.9.1-beta.1 "])
        expect(() => rel(bad), bad).toThrow(/v<major>\.<minor>\.<patch>/);
      expect(() => run(clone, {}, ["--release", "v0.9.1", "extra"])).toThrow(/one tag at most/);
    } finally { cleanup(); }
  });

  it("keeps the count's guards, and refuses a version that isn't <major>.<minor>.<patch> in numbers", () => {
    try {
      const { clone } = repoWith(3);
      git(clone, "switch", "-q", "-c", "feature");
      commit(clone, "only on the branch");
      expect(() => run(clone)).toThrow(/origin\/next/);
      expect(run(clone, { PARACHUTE_PLAY_UNCHECKED_BRANCH: "1" })).toBe("0.1.4");
      expect(() => run(clone, {}, ["--feed"])).toThrow(/unknown argument/);
      // a pre-release: the Mac's CFBundleShortVersionString takes numbers only
      for (const bad of ["0.9.1-rc.1", "0.9", "0.9.1.2", "v0.9.1", "0.09.1", "0.9.x", ""]) {
        writeFileSync(join(clone, "src-tauri/tauri.conf.json"), JSON.stringify({ version: bad }));
        expect(() => run(clone, { PARACHUTE_PLAY_UNCHECKED_BRANCH: "1" }), bad).toThrow(/<major>\.<minor>\.<patch>/);
        expect(() => run(clone, {}, ["--release"]), bad).toThrow(/<major>\.<minor>\.<patch>/);
      }
    } finally { cleanup(); }
  });
});
