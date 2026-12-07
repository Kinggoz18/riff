import Database from "better-sqlite3";
import { chromium, request } from "playwright";
import { spawn, spawnSync } from "node:child_process";
import { cp, mkdir, mkdtemp, readdir, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { createHash, randomBytes } from "node:crypto";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { checkBundle } from "./check-bundle.mjs";
import { buildForPackage } from "./package-build.mjs";

await buildForPackage();

const tmp = await realpath(await mkdtemp(join(tmpdir(), "riff-package-check-")));
let child;
let browser;
let requests;
let logs = "";
try {
  const app = join(tmp, "app");
  const data = join(tmp, "data");
  await cp(resolve("apps/web/.next/standalone"), app, { recursive: true });
  await mkdir(data);
  const scratch = join(tmp, "scratch");
  await mkdir(scratch);
  await writeFile(join(data, "secret.key"), randomBytes(32), { mode: 0o600 });
  await checkBundle(app);
  const env = { ...process.env, NODE_ENV: "production", HOSTNAME: "127.0.0.1", PORT: "3138", RIFF_DATA_DIR: data, RIFF_PUBLIC_DIR: join(app, "apps/web/public"), TMPDIR: scratch, PATH: join(app, "node_modules/.bin") };
  for (const key of ["REPLICATE_API_TOKEN", "FAL_KEY", "RIFF_E2E", "RIFF_FAKE_PROVIDER", "VITEST"]) delete env[key];
  // The relocated server cannot read the checkout or its node_modules.
  const serverArgs = ["--permission", `--allow-fs-read=${tmp}`, `--allow-fs-write=${data}`, `--allow-fs-write=${scratch}`, "--allow-child-process", "--allow-addons", "--allow-worker", join(app, "apps/web/server.js")];
  const refused = spawnSync(process.execPath, serverArgs, { cwd: app, env: { ...env, RIFF_E2E: "1", RIFF_FAKE_PROVIDER: "1" }, encoding: "utf8", timeout: 30000 });
  if (refused.status !== 1 || !refused.stderr.includes("Test providers are unavailable in this production build")) throw new Error("The production package did not reject fixture startup.");
  child = spawn(process.execPath, serverArgs, { cwd: app, env, stdio: ["ignore", "pipe", "pipe"] });
  child.stdout.on("data", chunk => { logs += chunk; });
  child.stderr.on("data", chunk => { logs += chunk; });
  let snapshot;
  const deadline = Date.now() + 30000;
  while (Date.now() < deadline && child.exitCode === null) {
    try {
      const res = await fetch("http://127.0.0.1:3138/api/settings");
      if (res.ok) { snapshot = await res.json(); break; }
    } catch { /* Wait until startup can answer. */ }
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  if (!snapshot || snapshot.onboarded !== false || snapshot.secrets.replicate.last4 !== null || snapshot.secrets.fal.last4 !== null) throw new Error(`The relocated production package could not open its own schema without the checkout.\n${logs}`);
  const expectedCover = createHash("sha256").update(await readFile("apps/web/public/styles/cel.webp")).digest("hex");
  const coverDeadline = Date.now() + 5000;
  const coverDb = new Database(join(data, "riff.db"), { readonly: true });
  let coverReady = false;
  try {
    if (Number(coverDb.pragma("user_version", { simple: true })) < 15 || !coverDb.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'project_sequences'").get()) throw new Error("The relocated package is missing the sequence migration.");
    while (!coverReady && Date.now() < coverDeadline) {
      const row = coverDb.prepare("SELECT detail_json FROM agent_log WHERE action = 'style-cover-ready' ORDER BY id DESC LIMIT 1").get();
      coverReady = Boolean(row && JSON.parse(row.detail_json).sha256 === expectedCover);
      if (!coverReady) await new Promise(resolve => setTimeout(resolve, 50));
    }
  } finally { coverDb.close(); }
  if (!coverReady) throw new Error(`The packaged worker could not resolve its configured style cover.\n${logs}`);
  // The layout library's data file ships beside the app, and the relocated server reads the one its catalogue names.
  const layoutFile = (await readdir("apps/web/public/layout")).find(f => f.endsWith(".json.gz"));
  const layoutDb = new Database(join(data, "riff.db"), { readonly: true });
  let layoutReady = false;
  try {
    const layoutDeadline = Date.now() + 5000;
    while (!layoutReady && Date.now() < layoutDeadline) {
      const row = layoutDb.prepare("SELECT detail_json FROM agent_log WHERE action = 'layout-library-ready' ORDER BY id DESC LIMIT 1").get();
      layoutReady = Boolean(row && JSON.parse(row.detail_json).file === layoutFile);
      if (!layoutReady) await new Promise(resolve => setTimeout(resolve, 50));
    }
  } finally { layoutDb.close(); }
  if (!layoutFile || !layoutReady) throw new Error(`The packaged server could not read its layout library.\n${logs}`);
  requests = await request.newContext();
  if (!process.argv.includes("--no-browser")) {
    browser = await chromium.launch({ headless: true });
    const page = await browser.newPage();
    await page.goto("http://127.0.0.1:3138/onboarding");
    // The first setup question, as the packaged app draws it (apps/web/src/ui/onboarding-form.tsx).
    await page.getByRole("heading", { name: "Which keys will you use?" }).waitFor();
  }
  const image = await readFile("packages/local/src/face-track/fixtures/synthetic-face.png");
  const uploaded = await requests.post("http://127.0.0.1:3138/api/uploads", { multipart: { file: { name: "synthetic.png", mimeType: "image/png", buffer: image } } });
  if (!uploaded.ok()) throw new Error(`The packaged media probe failed: ${await uploaded.text()}`);
  const { assetId } = await uploaded.json();
  const media = await requests.get(`http://127.0.0.1:3138/api/media/${encodeURIComponent(assetId)}?download=1`);
  // Explore's clips ship with the free app and are served from it, never from the media host.
  for (const file of (await readdir("apps/web/public/explore")).filter(f => f.endsWith(".mp4"))) {
    const expected = await readFile(`apps/web/public/explore/${file}`);
    const served = await requests.get(`http://127.0.0.1:3138/explore/${file}`);
    if (!served.ok() || !expected.equals(await served.body())) throw new Error(`The packaged Explore clip ${file} changed or is missing.`);
  }
  for (const id of ["cel", "watercolor", "clay", "comic", "pixel", "painterly", "caricature", "realistic-3d", "realistic"]) {
    const expected = await readFile(`apps/web/public/styles/${id}.webp`);
    const bundled = await readFile(join(app, `apps/web/public/styles/${id}.webp`));
    const served = await requests.get(`http://127.0.0.1:3138/styles/${id}.webp`);
    if (!expected.equals(bundled) || !served.ok() || !expected.equals(await served.body())) throw new Error(`The packaged style cover ${id} changed or is missing.`);
  }
  const layoutServed = await requests.get(`http://127.0.0.1:3138/layout/${layoutFile}`);
  if (!layoutServed.ok() || !(await readFile(`apps/web/public/layout/${layoutFile}`)).equals(await layoutServed.body())) throw new Error("The packaged layout library changed or is not served.");
  const sha = bytes => createHash("sha256").update(bytes).digest("hex");
  if (!media.ok() || sha(await media.body()) !== sha(image)) throw new Error("The packaged media download changed the admitted file.");
  console.log(`Production package: fixture startup rejected; relocated startup, schema, settings JSON, worker cover, layout library, ${process.argv.includes("--no-browser") ? "" : "onboarding, "}media probe and download hash passed without checkout access or provider keys.`);
} finally {
  if (requests) await requests.dispose();
  if (browser) await browser.close();
  if (child && child.exitCode === null) { child.kill("SIGTERM"); await new Promise(resolve => child.once("exit", resolve)); }
  await rm(tmp, { recursive: true, force: true });
}
