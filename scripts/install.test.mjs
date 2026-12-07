import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { falInputFingerprint } from "./doctor-pipeline.mjs";
import { ensureLayout, finishInstall, keyPath, pickPort, repoRoot } from "./lib.mjs";

describe("setup", () => {
  it("setup writes a 32 byte key and a second run keeps it", () => {
    const dir = mkdtempSync(join(tmpdir(), "riff-setup-"));
    try {
      const env = { ...process.env, RIFF_DATA_DIR: dir, RIFF_SKIP_BUILD: "1", RIFF_FAKE_PROVIDER: "1" };
      execFileSync(process.execPath, [join(repoRoot, "scripts/setup.mjs")], { env, stdio: "pipe" });
      const first = readFileSync(keyPath(dir));
      expect(first.length).toBe(32);
      expect(existsSync(join(dir, "models", "face_landmarker.task"))).toBe(false);
      execFileSync(process.execPath, [join(repoRoot, "scripts/setup.mjs")], { env, stdio: "pipe" });
      const second = readFileSync(keyPath(dir));
      expect(Buffer.compare(first, second)).toBe(0);
      expect(existsSync(join(dir, "tmp"))).toBe(true);
      expect(existsSync(join(dir, "files"))).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 30_000);

  it("leaves an existing 32 byte key untouched", () => {
    const dir = mkdtempSync(join(tmpdir(), "riff-key-"));
    try {
      mkdirSync(dir, { recursive: true });
      const bytes = Buffer.alloc(32, 7);
      writeFileSync(keyPath(dir), bytes);
      ensureLayout(dir);
      expect(Buffer.compare(readFileSync(keyPath(dir)), bytes)).toBe(0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("pickPort", () => {
  it("pickPort skips a busy port", async () => {
    const busy = async (port) => port === 3000;
    expect(await pickPort(3000, busy)).toBe(3001);
  });

  it("throws when 3000 through 3010 are busy", async () => {
    await expect(pickPort(3000, async () => true)).rejects.toThrow("No free port from 3000 to 3010.");
  });
});

describe("fal schema fingerprint", () => {
  it("hashes the input object and changes when a field is added", () => {
    const a = falInputFingerprint({
      components: { schemas: { Input: { properties: { prompt: { type: "string" } } } } },
    });
    const b = falInputFingerprint({
      components: { schemas: { Input: { properties: { prompt: { type: "string" }, extra: { type: "number" } } } } },
    });
    expect(a).toMatch(/^[a-f0-9]{64}$/);
    expect(b).toMatch(/^[a-f0-9]{64}$/);
    expect(a).not.toBe(b);
  });
});

describe("doctor", () => {
  it("doctor prints a media tools version", () => {
    const dir = mkdtempSync(join(tmpdir(), "riff-doctor-"));
    try {
      const env = { ...process.env, RIFF_DATA_DIR: dir, RIFF_SKIP_BUILD: "1", RIFF_FAKE_PROVIDER: "1" };
      execFileSync(process.execPath, [join(repoRoot, "scripts/setup.mjs")], { env, stdio: "pipe" });
      let err = "";
      try {
        execFileSync(process.execPath, [join(repoRoot, "scripts/doctor.mjs")], { env, encoding: "utf8" });
      } catch (e) {
        err = `${e.stdout ?? ""}${e.stderr ?? ""}`;
      }
      expect(err).toMatch(/Checking media tools/);
      expect(err).toMatch(/\d+\.\d+/);
      expect(err).toMatch(/Checking face landmark model/);
      expect(err).toMatch(/The database is missing|No API key is saved/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 30_000);
});

describe("finishInstall", () => {
  /** A checkout whose ffmpeg-static names a binary at `bin`, and a stand-in for spawnSync that records each call. */
  function fakeInstall({ git = false, downloaded = false, writes = true } = {}) {
    const root = mkdtempSync(join(tmpdir(), "riff-finish-"));
    const pkg = join(root, "node_modules", "ffmpeg-static");
    mkdirSync(pkg, { recursive: true });
    writeFileSync(join(root, "package.json"), "{}");
    writeFileSync(join(pkg, "package.json"), JSON.stringify({ name: "ffmpeg-static", main: "index.js" }));
    writeFileSync(join(pkg, "index.js"), "module.exports = require('path').join(__dirname, 'ffmpeg');");
    if (downloaded) writeFileSync(join(pkg, "ffmpeg"), "binary");
    if (git) mkdirSync(join(root, ".git"));
    const calls = [];
    const run = (command, args) => {
      calls.push([command, ...args].join(" "));
      if (command === "npm" && writes) writeFileSync(join(pkg, "ffmpeg"), "binary");
      return { status: 0 };
    };
    return { root, calls, run, cleanup: () => rmSync(root, { recursive: true, force: true }) };
  }

  it("downloads ffmpeg with ffmpeg-static's own script, once, when it is missing", () => {
    const fake = fakeInstall();
    try {
      finishInstall({ root: fake.root, run: fake.run });
      finishInstall({ root: fake.root, run: fake.run });
      expect(fake.calls).toEqual(["npm rebuild ffmpeg-static --ignore-scripts=false --foreground-scripts"]);
    } finally {
      fake.cleanup();
    }
  });

  it("sets the repo's hooks in a Git checkout, and leaves a downloaded ffmpeg alone", () => {
    const fake = fakeInstall({ git: true, downloaded: true });
    try {
      finishInstall({ root: fake.root, run: fake.run });
      expect(fake.calls).toEqual(["git config core.hooksPath .githooks"]);
    } finally {
      fake.cleanup();
    }
  });

  it("says plainly when the download fails", () => {
    const fake = fakeInstall({ writes: false });
    try {
      const r = spawnSync(process.execPath, ["--input-type=module", "-e", `import { finishInstall } from ${JSON.stringify(join(repoRoot, "scripts/lib.mjs"))}; finishInstall({ root: ${JSON.stringify(fake.root)}, run: () => ({ status: 1 }) });`], { encoding: "utf8" });
      expect(r.status).toBe(1);
      expect(r.stderr).toContain("Problem: ffmpeg did not download.");
    } finally {
      fake.cleanup();
    }
  });

  it("is set up so npm runs no package's install script, the repo's own included", () => {
    expect(readFileSync(join(repoRoot, ".npmrc"), "utf8")).toMatch(/^ignore-scripts=true$/m);
    const { scripts } = JSON.parse(readFileSync(join(repoRoot, "package.json"), "utf8"));
    for (const name of ["preinstall", "install", "postinstall", "prepare"]) expect(scripts[name], name).toBeUndefined();
  });
});

describe("install scripts", () => {
  it("install.sh is POSIX sh and passes shellcheck when it is installed", () => {
    for (const shell of ["sh", "dash"]) {
      const r = spawnSync(shell, ["-n", join(repoRoot, "install.sh")]);
      if (r.error && shell === "dash") continue;
      expect(r.status, r.stderr?.toString()).toBe(0);
    }
    const lint = spawnSync("shellcheck", ["-s", "sh", join(repoRoot, "install.sh")], { encoding: "utf8" });
    if (!lint.error) expect(lint.status, lint.stdout).toBe(0);
  });

  it("parses install.ps1 when pwsh exists", () => {
    const pwsh = spawnSync("pwsh", ["-NoLogo", "-Command", "exit 0"]);
    if (pwsh.error || pwsh.status !== 0) return;
    const script = join(repoRoot, "install.ps1");
    const r = spawnSync("pwsh", ["-NoLogo", "-Command", `$e=$null; [void][System.Management.Automation.Language.Parser]::ParseFile('${script}', [ref]$null, [ref]$e); if ($e) { exit 1 }`]);
    expect(r.status, r.stderr?.toString()).toBe(0);
  });

  it("keeps both installers ASCII, so PowerShell 5.1 and every terminal read them as written", () => {
    for (const name of ["install.sh", "install.ps1"]) expect(/^[\x09\x0a\x0d\x20-\x7e]*$/.test(readFileSync(join(repoRoot, name), "utf8")), name).toBe(true);
  });
});
