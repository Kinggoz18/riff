#!/usr/bin/env node
// Records how fast the main screens of a running production build are: cold-load LCP, CLS and INP, JavaScript per route,
// the time to move between screens, the Editor's first playable frame and the server's memory. It drives a real browser
// over throttled "Fast 4G" and writes the numbers to `.artifacts/perf/<date>/`. Local only: not part of `npm run check`.
//
//   RIFF_E2E=1 npm run build
//   RIFF_E2E=1 RIFF_FAKE_PROVIDER=1 RIFF_DATA_DIR=<empty folder> PORT=3030 HOSTNAME=127.0.0.1 node apps/web/.next/standalone/apps/web/server.js
//   node scripts/perf.mjs --url http://127.0.0.1:3030 --pid <server pid> --seed [--runs 3] [--cpu 2] [--channel chrome]
//
// The fake provider's build is the production build with test providers, so Create and the Editor open on local disk instead
// of asking for a bucket. The data folder needs `files/`, `tmp/` and a 32-byte `secret.key`. `--seed` onboards it and adds a
// 10 s clip and a few pictures, so the Editor and Assets have media to show; use it only on a data folder made for this run.
// `--cpu` slows the browser's processor by that factor to stand for a mid-range laptop.
import { spawnSync, execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromium } from "playwright";
import { repoRoot } from "./lib.mjs";

const args = process.argv.slice(2);
const flag = (name, fallback = null) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : fallback; };
const has = (name) => args.includes(`--${name}`);
const base = (flag("url") ?? "http://127.0.0.1:3000").replace(/\/$/, "");
const pid = flag("pid") ? Number(flag("pid")) : null;
const runs = Number(flag("runs", "3"));
const cpu = Number(flag("cpu", "2"));
const channel = flag("channel");
// `--insecure`: the URL is a local HTTPS proxy with a certificate of its own, as when measuring through HTTP/2 the way a CDN serves.
const insecure = has("insecure");
// `--screens Editor,Create`: measure only these screens.
const only = flag("screens")?.split(",").map((name) => name.trim().toLowerCase()) ?? null;
const label = flag("label", "run");
const today = new Date().toISOString().slice(0, 10);
const out = resolve(flag("out", join(repoRoot, ".artifacts", "perf", today)));
mkdirSync(out, { recursive: true });

/** Chrome DevTools' "Fast 4G" preset. */
const FAST_4G = { offline: false, latency: 60 * 2.75, downloadThroughput: (9 * 1000 * 1000) / 8 * 0.9, uploadThroughput: (1.5 * 1000 * 1000) / 8 * 0.9 };

/** The screens, the rail link that opens each one and one interaction that stands for how the screen is used. */
const SCREENS = [
  { name: "Home", path: "/", link: 'nav[aria-label="App"] a[href="/"]', act: typeInto("main textarea") },
  { name: "Create", path: "/generate", link: 'nav[aria-label="App"] a[href="/generate"]', act: typeInto("#generate-prompt") },
  { name: "Editor", path: "/editor", link: 'nav[aria-label="App"] a[href="/editor"]', act: editorTimeline },
  { name: "Recast", path: "/recast", link: 'nav[aria-label="App"] a[href="/recast"]', act: clickFirst('main [role="tab"], main button:not([disabled])') },
  { name: "Assets", path: "/library", link: 'nav[aria-label="App"] a[href="/library"]', act: clickFirst('main [role="tab"], main button:not([disabled])') },
  { name: "History", path: "/usage", link: 'nav[aria-label="App"] a[href="/usage"]', act: clickFirst('main [role="tab"], main button:not([disabled])') },
  { name: "Settings", path: "/settings/keys", link: 'a[href="/settings/keys"]', act: clickFirst('main [role="tab"], main input[type="checkbox"], main button:not([disabled])') },
  { name: "Explore", path: "/explore", link: 'nav[aria-label="App"] a[href="/explore"]', act: clickFirst('main [role="tab"], main button:not([disabled])') },
];

function typeInto(selector) {
  return async (page) => {
    const box = page.locator(selector).first();
    if (!(await box.count()) || !(await box.isEnabled())) return "none";
    await box.click();
    await box.pressSequentially("a quiet street", { delay: 40 });
    return `type ${selector}`;
  };
}

function clickFirst(selector) {
  return async (page) => {
    const target = page.locator(selector).first();
    if (!(await target.count())) return "none";
    await target.click({ timeout: 3000, trial: false }).catch(() => {});
    await page.keyboard.press("Escape").catch(() => {});
    return `click ${selector}`;
  };
}

async function editorTimeline(page) {
  const clip = page.locator(".timeline-row .timeline-item > button").first();
  if (await clip.count()) await clip.click();
  const scrub = page.getByRole("slider", { name: "Sequence playhead" });
  if (await scrub.count()) { await scrub.focus(); for (let i = 0; i < 4; i++) await page.keyboard.press("ArrowRight"); }
  return "timeline click and scrub";
}

const OBSERVE = () => {
  const perf = { lcp: 0, lcpNode: "", shifts: [], events: [], video: null };
  Object.assign(window, { __perf: perf });
  const describe = (node) => !node ? "" : `${node.tagName?.toLowerCase() ?? ""}${node.id ? `#${node.id}` : ""}${typeof node.className === "string" && node.className ? `.${node.className.trim().split(/\s+/).slice(0, 2).join(".")}` : ""}`;
  new PerformanceObserver((list) => { for (const e of list.getEntries()) { perf.lcp = e.startTime; perf.lcpNode = describe(e.element); } }).observe({ type: "largest-contentful-paint", buffered: true });
  new PerformanceObserver((list) => { for (const e of list.getEntries()) if (!e.hadRecentInput) perf.shifts.push({ t: e.startTime, v: e.value, nodes: (e.sources ?? []).map((s) => describe(s.node)).join(" ") }); }).observe({ type: "layout-shift", buffered: true });
  new PerformanceObserver((list) => { for (const e of list.getEntries()) if (e.interactionId) perf.events.push({ id: e.interactionId, name: e.name, d: e.duration }); }).observe({ type: "event", buffered: true, durationThreshold: 16 });
  document.addEventListener("loadeddata", (event) => { if (event.target instanceof HTMLVideoElement && perf.video === null) perf.video = performance.now(); }, true);
};

const READY = () => {
  const main = document.querySelector("main");
  return document.readyState === "complete" && Boolean(main) && Boolean(document.querySelector('h1, h2, [role="heading"]')) && document.querySelectorAll("main .skeleton").length === 0;
};

/** CLS as Chrome scores it: the largest burst of shifts that are less than 1 s apart and at most 5 s long. */
function cls(shifts) {
  let best = 0, sum = 0, start = -Infinity, last = -Infinity;
  for (const s of shifts) {
    if (s.t - last > 1000 || s.t - start > 5000) { sum = 0; start = s.t; }
    sum += s.v; last = s.t; best = Math.max(best, sum);
  }
  return best;
}

function inp(events) {
  const worst = new Map();
  for (const e of events) worst.set(e.id, Math.max(worst.get(e.id) ?? 0, e.d));
  return worst.size ? Math.max(...worst.values()) : 0;
}

async function throttle(page) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Network.enable");
  await cdp.send("Network.emulateNetworkConditions", FAST_4G);
  if (cpu > 1) await cdp.send("Emulation.setCPUThrottlingRate", { rate: cpu });
  const bytes = { Script: 0, Stylesheet: 0, Font: 0, Image: 0, Document: 0, Fetch: 0, Media: 0, Other: 0 };
  const types = new Map();
  const inflight = new Set();
  let lastChange = Date.now();
  cdp.on("Network.requestWillBeSent", (e) => { types.set(e.requestId, e.type ?? "Other"); if (e.type !== "EventSource" && e.type !== "Media") { inflight.add(e.requestId); lastChange = Date.now(); } });
  // Bytes are counted as they travel, compressed and without the HTTP/1.1 headers. HTTP/2 headers are compressed to a few bytes
  // and Chrome reports them inside the total, so there the total is the body.
  const headers = new Map();
  cdp.on("Network.responseReceived", (e) => { types.set(e.requestId, e.type ?? types.get(e.requestId) ?? "Other"); headers.set(e.requestId, /^h[23]/.test(e.response.protocol ?? "") ? 0 : e.response.encodedDataLength ?? 0); });
  const done = (e) => { if (inflight.delete(e.requestId)) lastChange = Date.now(); };
  cdp.on("Network.loadingFinished", (e) => {
    const type = types.get(e.requestId) ?? "Other";
    bytes[type in bytes ? type : "Other"] += Math.max(0, e.encodedDataLength - (headers.get(e.requestId) ?? 0));
    done(e);
  });
  cdp.on("Network.loadingFailed", done);
  const quiet = async (ms = 500, limit = 30_000) => {
    const end = Date.now() + limit;
    while (Date.now() < end) {
      if (inflight.size === 0 && Date.now() - lastChange >= ms) return true;
      await new Promise((r) => setTimeout(r, 50));
    }
    return false;
  };
  const snapshot = () => ({ ...bytes });
  return { cdp, quiet, snapshot };
}

function rssKb(rootPid) {
  if (!rootPid) return null;
  try {
    const rows = execFileSync("ps", ["-A", "-o", "pid=,ppid=,rss="], { encoding: "utf8" }).trim().split("\n").map((l) => l.trim().split(/\s+/).map(Number));
    const kids = new Map();
    for (const [p, pp] of rows) kids.set(pp, [...(kids.get(pp) ?? []), p]);
    const tree = new Set([rootPid]);
    for (const p of tree) for (const k of kids.get(p) ?? []) tree.add(k);
    return rows.filter(([p]) => tree.has(p)).reduce((sum, [, , rss]) => sum + rss, 0);
  } catch { return null; }
}

let peak = 0;
const sampler = pid ? setInterval(() => { peak = Math.max(peak, rssKb(pid) ?? 0); }, 200) : null;

async function seed(request) {
  const put = await request.put(`${base}/api/settings`, { data: { onboarded: true, storage: { kind: "local", localDir: "files" }, retentionDays: 14 } });
  if (!put.ok()) throw new Error(`Seeding could not onboard (${put.status()}): ${await put.text()}`);
  const made = await request.post(`${base}/api/planner`, { data: { action: "create-project" } });
  if (!made.ok()) throw new Error(`Seeding could not make a project (${made.status()}).`);
  const { id } = await made.json();
  const ffmpeg = ["node_modules", "packages/local/node_modules"].map((f) => join(repoRoot, f, "ffmpeg-static", process.platform === "win32" ? "ffmpeg.exe" : "ffmpeg")).find(existsSync) ?? "ffmpeg";
  const folder = mkdtempSync(join(tmpdir(), "riff-perf-"));
  const clipFile = join(folder, "clip.mp4");
  const clip = spawnSync(ffmpeg, ["-v", "error", "-f", "lavfi", "-i", "testsrc2=size=1280x720:rate=24", "-f", "lavfi", "-i", "sine=frequency=330:sample_rate=48000", "-t", "10", "-pix_fmt", "yuv420p", "-c:v", "libx264", "-c:a", "aac", "-movflags", "+faststart", clipFile]);
  if (clip.status !== 0) throw new Error(`ffmpeg could not make the test clip: ${clip.stderr}`);
  const bytes = readFileSync(clipFile);
  rmSync(folder, { recursive: true, force: true });
  const up = await request.post(`${base}/api/uploads`, { timeout: 60_000, multipart: { file: { name: "Test pattern.mp4", mimeType: "video/mp4", buffer: bytes } } });
  if (!up.ok()) throw new Error(`Seeding could not upload the clip (${up.status()}): ${await up.text()}`);
  const { assetId } = await up.json();
  const added = await request.post(`${base}/api/editor`, { data: { action: "add-clip", projectId: id, assetId, name: "Test pattern" } });
  if (!added.ok()) throw new Error(`Seeding could not add the clip (${added.status()}): ${await added.text()}`);
  for (const style of ["realistic", "realistic-3d", "cel", "anime", "claymation", "watercolor"]) {
    const file = join(repoRoot, "apps/web/public/styles", `${style}.webp`);
    if (!existsSync(file)) continue;
    await request.post(`${base}/api/uploads`, { multipart: { file: { name: `${style}.webp`, mimeType: "image/webp", buffer: readFileSync(file) } } });
  }
  return id;
}

const browser = await chromium.launch({ ...(channel ? { channel } : {}), headless: true });
const setup = await browser.newContext({ ignoreHTTPSErrors: insecure });
let project = null;
if (has("seed")) project = await seed(setup.request);
else {
  const projects = await setup.request.get(`${base}/api/projects`);
  if (projects.ok()) { const body = await projects.json(); project = body.items?.[0]?.id ?? body[0]?.id ?? null; }
}
await setup.close();
const rssIdle = rssKb(pid);

async function newPage() {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, ignoreHTTPSErrors: insecure });
  if (project) await context.addInitScript((id) => { try { sessionStorage.setItem("riff.project", id); } catch {} }, project);
  await context.addInitScript(OBSERVE);
  const page = await context.newPage();
  return { context, page };
}

const median = (xs) => { const s = xs.filter((x) => typeof x === "number").sort((a, b) => a - b); return s.length ? s[Math.floor((s.length - 1) / 2)] : null; };

const cold = [];
for (const screen of SCREENS.filter((s) => !only || only.includes(s.name.toLowerCase()))) {
  const samples = [];
  for (let run = 0; run < runs; run++) {
    const { context, page } = await newPage();
    const net = await throttle(page);
    await page.goto(`${base}${screen.path}`, { waitUntil: "load", timeout: 60_000 });
    await page.waitForFunction(READY, null, { polling: "raf", timeout: 30_000 }).catch(() => {});
    await net.quiet();
    const firstLoad = net.snapshot();
    const nav = await page.evaluate(() => { const n = performance.getEntriesByType("navigation")[0]; return { ttfb: n.responseStart, dcl: n.domContentLoadedEventEnd, load: n.loadEventEnd }; });
    const action = await screen.act(page);
    await page.waitForTimeout(300);
    await net.quiet();
    const metrics = await page.evaluate(() => window.__perf);
    samples.push({ ttfb: nav.ttfb, load: nav.load, lcp: metrics.lcp, lcpNode: metrics.lcpNode, cls: cls(metrics.shifts), shifts: metrics.shifts, inp: inp(metrics.events), action, video: metrics.video, jsFirst: firstLoad.Script, cssFirst: firstLoad.Stylesheet, fontFirst: firstLoad.Font, imgFirst: firstLoad.Image, jsAfter: net.snapshot().Script });
    await context.close();
  }
  const row = {
    screen: screen.name, path: screen.path,
    ttfbMs: median(samples.map((s) => s.ttfb)), lcpMs: median(samples.map((s) => s.lcp)), lcpNode: samples.at(-1).lcpNode,
    cls: median(samples.map((s) => s.cls)), inpMs: median(samples.map((s) => s.inp)), action: samples.at(-1).action,
    videoMs: median(samples.map((s) => s.video)),
    jsKb: Math.round(median(samples.map((s) => s.jsFirst)) / 1024), jsAfterKb: Math.round(median(samples.map((s) => s.jsAfter)) / 1024),
    cssKb: Math.round(median(samples.map((s) => s.cssFirst)) / 1024), fontKb: Math.round(median(samples.map((s) => s.fontFirst)) / 1024), imgKb: Math.round(median(samples.map((s) => s.imgFirst)) / 1024),
    shifts: samples.at(-1).shifts.slice(0, 6),
  };
  cold.push(row);
  console.log(`${row.screen.padEnd(9)} LCP ${String(Math.round(row.lcpMs)).padStart(5)} ms  CLS ${row.cls.toFixed(3)}  INP ${String(Math.round(row.inpMs)).padStart(4)} ms  JS ${String(row.jsKb).padStart(4)} KB (${row.jsAfterKb} after use)  TTFB ${Math.round(row.ttfbMs)} ms${row.videoMs ? `  first frame ${Math.round(row.videoMs)} ms` : ""}`);
}
const rssAfterCold = rssKb(pid);

// Moving between screens in one tab, the way people use the rail. Timed from the click to the first frame where the new screen
// has its heading and no skeleton, then to the moment its requests settle.
const navs = [];
// With `--screens`, only those screens' cold loads are measured.
for (let round = 0; round < (only ? 0 : runs); round++) {
  const { context, page } = await newPage();
  const net = await throttle(page);
  await page.goto(`${base}/`, { waitUntil: "load" });
  await page.waitForFunction(READY, null, { polling: "raf" });
  await net.quiet();
  const order = [...SCREENS.slice(1), SCREENS[0]];
  for (const screen of order) {
    await page.evaluate(() => { document.addEventListener("click", (e) => { window.__clickAt = e.timeStamp; }, { capture: true, once: true }); });
    await page.locator(screen.link).first().click();
    const shown = await page.waitForFunction(({ path, ready }) => {
      if (location.pathname !== path) return false;
      return new Function(`return (${ready})()`)() ? performance.now() - window.__clickAt : false;
    }, { path: screen.path, ready: READY.toString() }, { polling: "raf", timeout: 30_000 }).then((h) => h.jsonValue()).catch(() => null);
    await net.quiet(400);
    const settled = await page.evaluate(() => performance.now() - window.__clickAt) - 400;
    navs.push({ round, to: screen.name, shownMs: shown, settledMs: settled });
  }
  await context.close();
}
const navRows = SCREENS.map((s) => ({ to: s.name, shownMs: median(navs.filter((n) => n.to === s.name).map((n) => n.shownMs)), settledMs: median(navs.filter((n) => n.to === s.name).map((n) => n.settledMs)) }));
if (!only) for (const n of navRows) console.log(`to ${n.to.padEnd(9)} shown ${String(Math.round(n.shownMs ?? -1)).padStart(5)} ms  settled ${String(Math.round(n.settledMs)).padStart(5)} ms`);

if (sampler) clearInterval(sampler);
const rssEnd = rssKb(pid);
const memory = pid ? { idleMb: Math.round(rssIdle / 1024), afterColdMb: Math.round(rssAfterCold / 1024), endMb: Math.round(rssEnd / 1024), peakMb: Math.round(peak / 1024) } : null;
if (memory) console.log(`server RSS idle ${memory.idleMb} MB, after cold loads ${memory.afterColdMb} MB, end ${memory.endMb} MB, peak ${memory.peakMb} MB`);
await browser.close();

const result = { label, at: new Date().toISOString(), base, runs, cpu, network: "Fast 4G", channel: channel ?? "chromium", cold, navigation: navRows, navigationSamples: navs, memory };
const file = join(out, `${label}.json`);
writeFileSync(file, `${JSON.stringify(result, null, 2)}\n`);
console.log(`Wrote ${file}`);
