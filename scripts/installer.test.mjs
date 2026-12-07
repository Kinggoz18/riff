import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { repoRoot } from "./lib.mjs";

const MARK = "# Added by the Riff installer";
const dirs = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});
function scratch(name) {
  const dir = mkdtempSync(join(tmpdir(), `riff-${name}-`));
  dirs.push(dir);
  return dir;
}

/** A release folder like `npm run release` writes, holding a stand-in for Riff whose setup only records that it ran. */
function release(root, { version = "1.0.0", setupExit = 0 } = {}) {
  const src = join(root, `src-${version}`, "riff");
  mkdirSync(join(src, "scripts"), { recursive: true });
  writeFileSync(join(src, "package.json"), JSON.stringify({ version }));
  writeFileSync(join(src, "scripts/riff.mjs"), `import { writeFileSync } from "node:fs";
const [command] = process.argv.slice(2);
if (command === "setup") { writeFileSync(new URL("../setup-ran", import.meta.url), process.env.RIFF_HOME); process.exit(${setupExit}); }
if (command === "version") console.log("Riff ${version}");
`);
  const out = join(root, `release-${version}`);
  mkdirSync(out);
  const tar = spawnSync("tar", ["-czf", join(out, "riff.tar.gz"), "-C", dirname(src), "riff"]);
  expect(tar.status).toBe(0);
  const sum = createHash("sha256").update(readFileSync(join(out, "riff.tar.gz"))).digest("hex");
  writeFileSync(join(out, "SHA256SUMS"), `${sum}  riff.tar.gz\n${"0".repeat(64)}  riff.zip\n`);
  return { dir: out, sum };
}

function install(home, releaseDir) {
  const env = { HOME: home, SHELL: "/bin/zsh", PATH: [dirname(process.execPath), "/usr/bin", "/bin", "/usr/sbin", "/sbin"].join(":"), RIFF_RELEASE_DIR: releaseDir };
  return spawnSync("sh", [join(repoRoot, "install.sh")], { env, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
}

describe("install.sh", () => {
  it("installs a checked release, adds riff to PATH once, and leaves a current install alone", () => {
    const root = scratch("installer");
    const home = join(root, "home");
    mkdirSync(home);
    const first = release(root);
    const result = install(home, first.dir);
    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout).toContain("Checksum OK");
    expect(result.stdout).toContain("Riff 1.0.0 is installed.");
    const riffHome = join(home, ".riff");
    expect(readFileSync(join(riffHome, "app/setup-ran"), "utf8")).toBe(riffHome);
    expect(readFileSync(join(riffHome, "app/.riff-release"), "utf8").trim()).toBe(first.sum);
    expect(statSync(join(riffHome, "bin/riff")).mode & 0o111).not.toBe(0);
    const shim = spawnSync(join(riffHome, "bin/riff"), ["version"], { encoding: "utf8", env: { PATH: `${dirname(process.execPath)}:/usr/bin:/bin` } });
    expect(shim.stdout.trim()).toBe("Riff 1.0.0");
    expect(readdirSync(riffHome).sort()).toEqual(["app", "bin"]);

    const again = install(home, first.dir);
    expect(again.status, again.stderr).toBe(0);
    expect(again.stdout).toContain("Riff is already up to date.");
    const lines = readFileSync(join(home, ".zshrc"), "utf8").split("\n").filter((line) => line.includes(MARK));
    expect(lines).toEqual([`export PATH="${riffHome}/bin:$PATH" ${MARK}`]);
  }, 30_000);

  it("updates in place and keeps the data folder", () => {
    const root = scratch("installer-update");
    const home = join(root, "home");
    mkdirSync(home);
    expect(install(home, release(root).dir).status).toBe(0);
    const riffHome = join(home, ".riff");
    mkdirSync(join(riffHome, "data"));
    writeFileSync(join(riffHome, "data/riff.db"), "projects");
    const second = release(root, { version: "1.1.0" });
    const result = install(home, second.dir);
    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout).toContain("Riff 1.1.0 is installed.");
    expect(readFileSync(join(riffHome, "data/riff.db"), "utf8")).toBe("projects");
    expect(readFileSync(join(riffHome, "app/.riff-release"), "utf8").trim()).toBe(second.sum);
    expect(readdirSync(riffHome).sort()).toEqual(["app", "bin", "data"]);
  }, 30_000);

  it("refuses a download that does not match its checksum, and keeps the installed release", () => {
    const root = scratch("installer-sum");
    const home = join(root, "home");
    mkdirSync(home);
    const first = release(root);
    expect(install(home, first.dir).status).toBe(0);
    const bad = release(root, { version: "2.0.0" });
    writeFileSync(join(bad.dir, "SHA256SUMS"), `${"1".repeat(64)}  riff.tar.gz\n`);
    const result = install(home, bad.dir);
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain("Problem: The Riff download does not match its checksum, so it was not installed.");
    expect(result.stderr).toContain("Fix: run the install command again");
    expect(readFileSync(join(home, ".riff/app/.riff-release"), "utf8").trim()).toBe(first.sum);
  }, 30_000);

  it("keeps the installed release when the new one's setup fails", () => {
    const root = scratch("installer-setup");
    const home = join(root, "home");
    mkdirSync(home);
    const first = release(root);
    expect(install(home, first.dir).status).toBe(0);
    const result = install(home, release(root, { version: "3.0.0", setupExit: 1 }).dir);
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain("Problem: Riff's setup stopped before it finished. Your projects are untouched.");
    expect(readFileSync(join(home, ".riff/app/.riff-release"), "utf8").trim()).toBe(first.sum);
    expect(readdirSync(join(home, ".riff")).sort()).toEqual(["app", "bin"]);
  }, 30_000);
});

describe("riff command", () => {
  const riff = (args, env = {}) => spawnSync(process.execPath, [join(repoRoot, "scripts/riff.mjs"), ...args], { encoding: "utf8", env: { PATH: process.env.PATH, ...env }, stdio: ["ignore", "pipe", "pipe"] });

  it("lists its commands, and outside an install says how to get one", () => {
    expect(riff(["help"]).stdout).toContain("riff demo       Try Riff with recorded takes: no keys, nothing paid");
    const bare = riff([]);
    expect(bare.status).toBe(1);
    expect(bare.stderr).toContain("Problem: riff runs from an install made by Riff's installer");
    const unknown = riff(["fly"], { RIFF_HOME: scratch("riff-unknown") });
    expect(unknown.status).toBe(1);
    expect(unknown.stderr).toContain('riff has no command called "fly".');
  });

  it("uninstall removes the install and its PATH lines, and keeps the data unless asked", () => {
    const home = scratch("uninstall");
    const riffHome = join(home, ".riff");
    for (const name of ["app/scripts", "bin", "node/bin", "browsers", "demo", "data", ".install-abc123"]) mkdirSync(join(riffHome, name), { recursive: true });
    writeFileSync(join(riffHome, "data/riff.db"), "projects");
    writeFileSync(join(home, ".zshrc"), `alias ll='ls -l'\nexport PATH="${riffHome}/bin:$PATH" ${MARK}\nexport EDITOR=vi\n`);
    mkdirSync(join(home, ".config/fish/conf.d"), { recursive: true });
    writeFileSync(join(home, ".config/fish/conf.d/riff.fish"), `fish_add_path ${riffHome}/bin ${MARK}\n`);
    const result = riff(["uninstall"], { HOME: home, RIFF_HOME: riffHome });
    expect(result.status, result.stderr).toBe(0);
    expect(readdirSync(riffHome)).toEqual(["data"]);
    expect(readFileSync(join(riffHome, "data/riff.db"), "utf8")).toBe("projects");
    expect(readFileSync(join(home, ".zshrc"), "utf8")).toBe("alias ll='ls -l'\nexport EDITOR=vi\n");
    expect(existsSync(join(home, ".config/fish/conf.d/riff.fish"))).toBe(false);
    expect(result.stdout).toContain(`Your projects and files are still in ${join(riffHome, "data")}.`);
  });
});
