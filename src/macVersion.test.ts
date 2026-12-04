// The Mac app's version (scripts/mac-version.sh): <major>.<minor>.<commit count> of tauri.conf.json (0.9.<count> since 0.9.0). Tauri's updater offers a build only when its
// version is higher (semver) than the running one's, so a newer commit must read higher, and as a number: 0.1.10 after
// 0.1.9. Before T-476 every Mac build was 0.1.0, which the updater reads as "nothing newer".
import { describe, expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const HERE = resolve(__dirname, "..");
const git = (cwd: string, ...args: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.test", "-c", "commit.gpgsign=false", ...args], { cwd, encoding: "utf8" });
const run = (repo: string, env: Record<string, string> = {}) => execFileSync(join(repo, "scripts/mac-version.sh"), { cwd: repo, encoding: "utf8", stdio: "pipe", env: { ...process.env, ...env } }).trim();
const commit = (repo: string, msg: string) => git(repo, "commit", "-q", "--allow-empty", "-m", msg);

/** Semver's order for plain x.y.z, as the updater compares (the semver crate). */
function newer(a: string, b: string): boolean {
  const [x, y] = [a, b].map((v) => v.split(".").map(Number));
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i];
  return false;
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

  it("keeps the count's guards, and a version that isn't x.y.0 is refused", () => {
    try {
      const { clone } = repoWith(3);
      git(clone, "switch", "-q", "-c", "feature");
      commit(clone, "only on the branch");
      expect(() => run(clone)).toThrow(/origin\/next/);
      expect(run(clone, { PARACHUTE_PLAY_UNCHECKED_BRANCH: "1" })).toBe("0.1.4");
      const odd = repoWith(2, "0.1.3");
      expect(() => run(odd.clone)).toThrow(/ends in \.0/);
    } finally { cleanup(); }
  });
});
