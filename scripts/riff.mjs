#!/usr/bin/env node
// The `riff` command. The one-command installer (install.sh, install.ps1) adds a small `riff` script to the PATH that
// sets RIFF_HOME and starts this file with the Node it found or installed. In a Git checkout, use the npm scripts.
//
// RIFF_HOME holds:
//   app/       this release: its source, packages and build
//   data/      projects, files and saved keys (RIFF_DATA_DIR); an update never touches it
//   demo/      the demo's own data, so recorded takes never mix with real work
//   browsers/  the Chromium build Riff uses for some media work (PLAYWRIGHT_BROWSERS_PATH)
//   node/      Node.js 22, when the computer had no suitable Node
//   bin/       the riff command
const INSTALL = process.platform === "win32" ? "irm https://riffstudioai.com/install.ps1 | iex" : "curl -fsSL https://riffstudioai.com/install.sh | sh";

const [major, minor] = process.versions.node.split(".").map(Number);
if (major < 22 || (major === 22 && minor < 13)) {
  console.error(`Problem: Riff needs Node.js 22.13 or newer, and this is ${process.versions.node} (${process.execPath}).`);
  console.error(`Fix: run the install command again. It adds Node.js 22 for Riff alone: ${INSTALL}`);
  process.exit(1);
}

const { spawn, spawnSync } = await import("node:child_process");
const { existsSync, readdirSync, readFileSync, rmSync, rmdirSync, writeFileSync } = await import("node:fs");
const { homedir } = await import("node:os");
const { delimiter, dirname, join, resolve } = await import("node:path");
const { createInterface } = await import("node:readline/promises");
const { fileURLToPath } = await import("node:url");
const { npmShell, openBrowser, pickPort, portBusy, PORT_FIRST } = await import("./lib.mjs");
const { packageEnvironment } = await import("./package-build.mjs");

/** The release this file belongs to. During an install or update that is RIFF_HOME/app.new, until it replaces app. */
const app = resolve(fileURLToPath(new URL("..", import.meta.url)));
/** Marks the PATH lines the installer adds to shell profiles, so uninstall removes exactly those. */
const PROFILE_MARK = "# Added by the Riff installer";

function fail(problem, fix) {
  console.error(`Problem: ${problem}`);
  console.error(`Fix: ${fix}`);
  process.exit(1);
}

const home = process.env.RIFF_HOME ? resolve(process.env.RIFF_HOME) : null;

/** Every child gets this Node first on its PATH, the install's own folders, and no telemetry. */
function riffEnv(extra = {}) {
  const env = { ...process.env };
  const pathKey = Object.keys(env).find((key) => key.toUpperCase() === "PATH") ?? "PATH";
  env[pathKey] = [dirname(process.execPath), env[pathKey]].filter(Boolean).join(delimiter);
  env.RIFF_DATA_DIR ||= join(home, "data");
  env.PLAYWRIGHT_BROWSERS_PATH ||= join(home, "browsers");
  env.NEXT_TELEMETRY_DISABLED = "1";
  env.npm_config_update_notifier = "false";
  env.npm_config_fund = "false";
  env.npm_config_audit = "false";
  return { ...env, ...extra };
}

function run(command, args, env) {
  const result = spawnSync(command, args, { cwd: app, env, stdio: "inherit", shell: command === "npm" && npmShell });
  return result.error ? 1 : (result.status ?? 1);
}

function builtForProduction() {
  try {
    return readFileSync(join(app, "apps/web/.next/riff-build-mode"), "utf8").trim() === "production";
  } catch {
    return false;
  }
}

/** Installs the packages, runs the app's setup checks and downloads, and builds. The installer calls it before switching to this release. */
function setup() {
  const env = packageEnvironment(riffEnv());
  console.log("Installing Riff's packages");
  // Packages install without their own scripts: npm would compile SQLite from source, which needs a compiler, though
  // better-sqlite3 ships a ready binary for every system Riff runs on, and onnxruntime-node would download GPU libraries
  // Riff does not use. ffmpeg-static's script is the one Riff needs: it downloads ffmpeg for this computer.
  if (run("npm", ["ci", "--include=dev", "--ignore-scripts"], env) !== 0 || run("npm", ["rebuild", "ffmpeg-static"], env) !== 0) {
    fail("Riff's packages did not install.", `Check your internet connection, then run the install command again: ${INSTALL}`);
  }
  console.log("Checking this computer, and downloading the face model and the browser Riff uses");
  if (run(process.execPath, ["scripts/setup.mjs"], { ...env, RIFF_SKIP_BUILD: "1" }) !== 0) process.exit(1);
  console.log("Building Riff");
  if (run("npm", ["run", "build"], env) !== 0 || !builtForProduction()) fail("Riff did not build.", `Run the install command again: ${INSTALL}`);
}

/** Runs a script that keeps going until it is stopped, and passes a stop on to it, so nothing is left running. */
function keepRunning(args, env) {
  const child = spawn(process.execPath, args, { cwd: app, env, stdio: "inherit" });
  child.on("exit", (code, signal) => process.exit(signal ? 0 : (code ?? 1)));
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(signal, () => child.kill(signal));
  return child;
}

function start() {
  if (!builtForProduction()) fail("Riff is not built yet.", `Run the install command again: ${INSTALL}`);
  keepRunning([join(app, "scripts/start.mjs")], riffEnv());
}

/** Waits until the dev server answers (its first answer compiles the page), then opens it. */
async function openWhenReady(url, child) {
  const deadline = Date.now() + 5 * 60_000;
  while (Date.now() < deadline && child.exitCode === null) {
    try {
      await fetch(url, { redirect: "manual", signal: AbortSignal.timeout(120_000) });
      console.log(`Open ${url}`);
      openBrowser(url);
      return;
    } catch {
      await new Promise((done) => setTimeout(done, 500));
    }
  }
}

async function demo() {
  const env = riffEnv({ RIFF_DATA_DIR: join(home, "demo") });
  delete env.NODE_ENV;
  const port = await pickPort(Number(env.PORT) || PORT_FIRST, portBusy);
  const url = `http://127.0.0.1:${port}`;
  console.log("Starting the demo. It replays recorded takes, so it needs no keys and pays for nothing.");
  console.log("In the first-run setup, type fake-token in both key fields, keep files on this computer, and press Done.");
  const child = keepRunning([join(app, "scripts/dev.mjs"), "--hostname", "127.0.0.1", "--port", String(port)], env);
  await openWhenReady(url, child);
}

function update() {
  const [command, args] = process.platform === "win32"
    ? ["powershell", ["-NoProfile", "-Command", INSTALL]]
    : ["sh", ["-c", "curl --proto '=https' --tlsv1.2 -fsSL https://riffstudioai.com/install.sh | sh"]];
  const result = spawnSync(command, args, { stdio: "inherit", env: { ...process.env, RIFF_HOME: home } });
  process.exit(result.error ? 1 : (result.status ?? 1));
}

/** The shell profiles the installer may have added a PATH line to. */
function profiles() {
  const user = homedir();
  return [join(process.env.ZDOTDIR || user, ".zshrc"), join(user, ".bashrc"), join(user, ".bash_profile"), join(user, ".profile"), join(user, ".config/fish/conf.d/riff.fish")];
}

function removeFromPath() {
  if (process.platform === "win32") {
    // The user PATH is read and written as stored, so entries such as %USERPROFILE%\bin stay unexpanded. Setting and
    // clearing a variable through .NET tells Windows that the environment changed, so new terminals see the new PATH.
    const script = [
      "$bin = $env:RIFF_BIN.TrimEnd('\\')",
      "$key = Get-Item -Path 'HKCU:\\Environment'",
      "$raw = [string]$key.GetValue('Path', '', 'DoNotExpandEnvironmentNames')",
      "$kept = @($raw -split ';' | Where-Object { $_ -and $_.TrimEnd('\\') -ne $bin })",
      "Set-ItemProperty -Path 'HKCU:\\Environment' -Name Path -Value ($kept -join ';') -Type ExpandString",
      "[Environment]::SetEnvironmentVariable('RIFF_PATH_CHANGED', '1', 'User')",
      "[Environment]::SetEnvironmentVariable('RIFF_PATH_CHANGED', $null, 'User')",
    ].join("; ");
    spawnSync("powershell", ["-NoProfile", "-NonInteractive", "-Command", script], { stdio: "inherit", env: { ...process.env, RIFF_BIN: join(home, "bin") } });
    return;
  }
  for (const file of profiles()) {
    if (!existsSync(file)) continue;
    const before = readFileSync(file, "utf8");
    if (!before.includes(PROFILE_MARK)) continue;
    // Only the installer's own lines go. The fish file is the installer's alone, so it goes once it holds nothing else.
    const after = before.split("\n").filter((line) => !line.includes(PROFILE_MARK)).join("\n");
    if (file.endsWith("riff.fish") && !after.trim()) rmSync(file, { force: true });
    else writeFileSync(file, after);
    console.log(`Removed Riff's PATH line from ${file}`);
  }
}

async function uninstall() {
  const data = join(home, "data");
  let deleteData = false;
  if (existsSync(data) && process.stdin.isTTY) {
    const prompt = createInterface({ input: process.stdin, output: process.stdout });
    try {
      const answer = await prompt.question(`Also delete your projects, files and saved keys in ${data}? This cannot be undone. [y/N] `);
      deleteData = /^y(es)?$/i.test(answer.trim());
    } catch {
      // Ctrl+C or Ctrl+D at the question.
      console.log("\nNothing was removed.");
      process.exit(1);
    } finally {
      prompt.close();
    }
  }
  removeFromPath();
  const names = ["app", "app.new", "app.old", "bin", "browsers", "demo", "node", ...(deleteData ? ["data"] : [])];
  const leftovers = existsSync(home) ? readdirSync(home).filter((name) => name.startsWith(".install-")) : [];
  const paths = [...names, ...leftovers].map((name) => join(home, name));
  if (process.platform === "win32") {
    // Windows keeps a running program's files: remove them once this process and its riff.cmd have ended.
    const script = `Wait-Process -Id ${process.pid} -ErrorAction SilentlyContinue; Start-Sleep -Seconds 1; foreach ($p in $env:RIFF_REMOVE -split '\\|') { Remove-Item -LiteralPath $p -Recurse -Force -ErrorAction SilentlyContinue }; if (-not (Get-ChildItem -LiteralPath $env:RIFF_HOME -Force -ErrorAction SilentlyContinue)) { Remove-Item -LiteralPath $env:RIFF_HOME -Force -ErrorAction SilentlyContinue }`;
    spawn("powershell", ["-NoProfile", "-NonInteractive", "-WindowStyle", "Hidden", "-Command", script], { detached: true, stdio: "ignore", env: { ...process.env, RIFF_REMOVE: paths.join("|"), RIFF_HOME: home } }).unref();
  } else {
    for (const path of paths) rmSync(path, { recursive: true, force: true });
    try {
      if (readdirSync(home).length === 0) rmdirSync(home);
    } catch {
      // Already gone, or something else lives there: leave it.
    }
  }
  console.log("Riff is removed from this computer.");
  if (!deleteData && existsSync(data)) console.log(`Your projects and files are still in ${data}. Delete that folder when you no longer need them.`);
}

function version() {
  const { version: number } = JSON.parse(readFileSync(join(app, "package.json"), "utf8"));
  let release = "";
  try {
    release = ` (release ${readFileSync(join(app, ".riff-release"), "utf8").trim().slice(0, 12)})`;
  } catch {
    // Not installed by the installer.
  }
  console.log(`Riff ${number}${release}`);
}

function help() {
  console.log(`Riff, the AI video studio, on this computer.

  riff            Start Riff and open it in your browser
  riff demo       Try Riff with recorded takes: no keys, nothing paid
  riff doctor     Check this install and your saved keys
  riff mcp        Show how to connect your AI app (MCP)
  riff update     Install the latest release; your projects stay
  riff uninstall  Remove Riff from this computer
  riff version    Show which release is installed
${home ? `\nInstalled in ${home}. Your projects and files are in ${join(home, "data")}.` : ""}`);
}

const [command = "start", ...rest] = process.argv.slice(2);
if (["help", "--help", "-h"].includes(command)) help();
else if (["version", "--version", "-v"].includes(command)) version();
else if (!home) fail("riff runs from an install made by Riff's installer, and RIFF_HOME is not set.", `Install with ${INSTALL}. In a Git checkout, use npm start or npm run dev.`);
// Your AI app starts the server itself, from the entry this prints; `riff mcp --check` starts it once to test it.
else if (command === "mcp") process.exit(run(process.execPath, [join(app, "scripts/mcp.mjs"), ...(rest.length ? rest : ["--print"])], riffEnv()));
else if (rest.length) fail(`riff ${command} takes no options.`, "Run riff help to see the commands.");
else if (command === "start") start();
else if (command === "demo") await demo();
else if (command === "doctor") process.exit(run(process.execPath, [join(app, "scripts/doctor.mjs")], riffEnv()));
else if (command === "update") update();
else if (command === "uninstall") await uninstall();
else if (command === "setup") setup();
else fail(`riff has no command called "${command}".`, "Run riff help to see the commands.");
