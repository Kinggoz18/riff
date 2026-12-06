/* eslint-disable @typescript-eslint/no-require-imports -- an extension is a plain CommonJS file that needs nothing from Riff. */
// A provider extension that needs nothing outside itself: a model that "paints" a fixed picture URL. It keeps its calls with
// Riff's storage calls (never a database of its own) and prices itself with the tariff keys of Riff's price schema.
const fs = require("node:fs");
let key = "";
const schema = { components: { schemas: { Input: { properties: { prompt: { type: "string" } }, required: ["prompt"] }, Output: { type: "string", format: "uri" } } } };
const model = { id: "toy/painter", name: "Toy painter", description: "paints a picture", versionId: "v1", schema, rates: { usd_per_image: "0.02" } };

// Requests to Riff go out on stdout and are answered on stdin, with ids of their own.
let nextAsk = 1000;
const asking = new Map();
function ask(method, params) {
  const id = nextAsk++;
  return new Promise((resolve, reject) => { asking.set(id, { resolve, reject }); process.stdout.write(JSON.stringify({ id, method, params }) + "\n"); });
}

const methods = {
  initialize(params) { key = params.key; return { ok: true }; },
  countModels() { return 1; },
  listModels() { return [model]; },
  searchModels() { return [model]; },
  getModel() { return model; },
  listPrices(params) { return Object.fromEntries(params.ids.filter((id) => id === model.id).map((id) => [id, { usd_per_image: "0.02" }])); },
  getVersion() { return { id: "v1", schema }; },
  async submit(body) {
    const id = "toy-" + Math.random().toString(36).slice(2, 10);
    await ask("storage.set", { collection: "predictions", key: id, value: { prompt: String(body.input.prompt || ""), at: new Date().toISOString() } });
    return { id, status: "succeeded", output: "https://files.toy.test/" + id + ".png", error: null, costUsd: 0.02, urls: { get: null, cancel: null } };
  },
  getPrediction(params) { return { id: params.predictionId, status: "succeeded", output: "https://files.toy.test/" + params.predictionId + ".png", error: null, costUsd: 0.02, urls: { get: null, cancel: null } }; },
  cancelPrediction() { return null; },
  // Used by tests to see what the process is allowed to do.
  async probe() {
    const out = {};
    try { fs.readFileSync("/etc/hosts"); out.readsElsewhere = true; } catch { out.readsElsewhere = false; }
    try { fs.writeFileSync(process.cwd() + "/x.txt", "1"); out.writes = true; } catch { out.writes = false; }
    try { require("node:child_process").execSync("echo hi"); out.spawns = true; } catch { out.spawns = false; }
    out.keyLength = key.length;
    out.listed = (await ask("storage.list", { collection: "predictions" })).items.length;
    // Another extension's rows and bad names are refused by Riff, not by this file.
    try { await ask("storage.get", { collection: "../secrets", key: "x" }); out.badCollection = "accepted"; } catch { out.badCollection = "refused"; }
    try { await ask("storage.set", { collection: "big", key: "x", value: "y".repeat(70000) }); out.big = "accepted"; } catch { out.big = "refused"; }
    try { await ask("sql.query", { sql: "select 1" }); out.sql = "accepted"; } catch { out.sql = "refused"; }
    return out;
  },
};

let buffer = "";
process.stdin.on("data", (chunk) => {
  buffer += chunk;
  let at;
  while ((at = buffer.indexOf("\n")) >= 0) {
    const line = buffer.slice(0, at); buffer = buffer.slice(at + 1);
    if (!line.trim()) continue;
    const msg = JSON.parse(line);
    if (msg.method === undefined) {
      const waiting = asking.get(msg.id);
      if (waiting) { asking.delete(msg.id); if (msg.error) waiting.reject(new Error(msg.error.message)); else waiting.resolve(msg.result); }
      continue;
    }
    Promise.resolve().then(() => methods[msg.method](msg.params || {})).then(
      (result) => process.stdout.write(JSON.stringify({ id: msg.id, result }) + "\n"),
      (e) => process.stdout.write(JSON.stringify({ id: msg.id, error: { message: String((e && e.message) || e) } }) + "\n"),
    );
  }
});
