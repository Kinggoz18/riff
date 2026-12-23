import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it } from "vitest";
import { archiveRelease, sumsText, uncommittedChanges, versionTaken } from "./release.mjs";

const dirs = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function repo() {
  const root = mkdtempSync(join(tmpdir(), "riff-release-"));
  dirs.push(root);
  const git = (...args) => expect(spawnSync("git", ["-c", "user.name=Riff", "-c", "user.email=riff@localhost", "-c", "core.hooksPath=/dev/null", ...args], { cwd: root }).status).toBe(0);
  git("init", "-q");
  mkdirSync(join(root, "scripts"));
  writeFileSync(join(root, "package.json"), "{}\n");
  writeFileSync(join(root, "scripts/riff.mjs"), "// launcher\n");
  git("add", ".");
  git("commit", "-q", "-m", "first");
  return root;
}

it("archives HEAD under riff/ in both formats and lists their checksums", async () => {
  const root = repo();
  writeFileSync(join(root, "notes.txt"), "not committed\n");
  const out = join(root, "release");
  const entries = await archiveRelease({ root, out });
  expect(entries.map((e) => e.name)).toEqual(["riff.tar.gz", "riff.zip"]);
  const sums = readFileSync(join(out, "SHA256SUMS"), "utf8");
  for (const { name, sha256 } of entries) {
    expect(sha256).toBe(createHash("sha256").update(readFileSync(join(out, name))).digest("hex"));
    expect(sums).toContain(`${sha256}  ${name}\n`);
  }
  const listed = spawnSync("tar", ["-tzf", join(out, "riff.tar.gz")], { encoding: "utf8" }).stdout.split("\n").filter(Boolean).sort();
  expect(listed).toEqual(["riff/", "riff/package.json", "riff/scripts/", "riff/scripts/riff.mjs"]);
  expect(readFileSync(join(out, "riff.zip")).subarray(0, 2).toString()).toBe("PK");
  const check = spawnSync("shasum", ["-a", "256", "-c", "SHA256SUMS"], { cwd: out, encoding: "utf8" });
  if (!check.error) expect(check.status, check.stdout + check.stderr).toBe(0);
});

it("sees tracked changes that HEAD would leave out, and ignores untracked files", () => {
  const root = repo();
  writeFileSync(join(root, "notes.txt"), "untracked\n");
  expect(uncommittedChanges(root)).toBe("");
  writeFileSync(join(root, "package.json"), "{ \"changed\": true }\n");
  expect(uncommittedChanges(root)).toContain("package.json");
});

it("refuses a commit that holds a symbolic link, before writing anything", async () => {
  const root = repo();
  symlinkSync("/tmp", join(root, "outside"));
  expect(spawnSync("git", ["-c", "user.name=Riff", "-c", "user.email=riff@localhost", "-c", "core.hooksPath=/dev/null", "add", "outside"], { cwd: root }).status).toBe(0);
  expect(spawnSync("git", ["-c", "user.name=Riff", "-c", "user.email=riff@localhost", "-c", "core.hooksPath=/dev/null", "commit", "-q", "-m", "link"], { cwd: root }).status).toBe(0);
  await expect(archiveRelease({ root, out: join(root, "release") })).rejects.toThrow("A release cannot hold symbolic links, and HEAD has outside.");
  expect(existsSync(join(root, "release"))).toBe(false);
});

it("takes a version once: its own commit can be built again, a later one needs the next number", () => {
  const root = repo();
  const git = (...args) => spawnSync("git", ["-c", "user.name=Riff", "-c", "user.email=riff@localhost", "-c", "core.hooksPath=/dev/null", ...args], { cwd: root, encoding: "utf8" });
  expect(versionTaken("1.2.3", root)).toBeNull();
  expect(git("tag", "-a", "v1.2.3", "-m", "Riff 1.2.3").status).toBe(0);
  expect(versionTaken("1.2.3", root)).toBeNull();
  const released = git("rev-parse", "HEAD").stdout.slice(0, 7);
  expect(git("commit", "-q", "--allow-empty", "-m", "later").status).toBe(0);
  expect(versionTaken("1.2.3", root)).toBe(released);
  expect(versionTaken("1.2.4", root)).toBeNull();
});

it("writes sums in the two-space format shasum and sha256sum check", () => {
  expect(sumsText([{ name: "riff.tar.gz", sha256: "ab" }, { name: "riff.zip", sha256: "cd" }])).toBe("ab  riff.tar.gz\ncd  riff.zip\n");
});
