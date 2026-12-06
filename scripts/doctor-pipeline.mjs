import { personModelsReady } from "../packages/local/src/person-track/models.mjs";
import { createDecipheriv, createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { FACE_MODEL_SHA256, faceModelLoads, faceModelPresent } from "../packages/local/src/face-track/meta.mjs";
import { dataDir, fail, printCheck, repoRoot, warn } from "./lib.mjs";

const require = createRequire(join(repoRoot, "packages/local/package.json"));
const Database = require("better-sqlite3");

function decrypt(row, name, key) {
  const ciphertext = row.ciphertext.subarray(0, row.ciphertext.length - 16);
  const tag = row.ciphertext.subarray(row.ciphertext.length - 16);
  const decipher = createDecipheriv("aes-256-gcm", key, row.nonce, { authTagLength: 16 });
  decipher.setAAD(Buffer.from(name, "utf8"));
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]);
}

function openDb(dir) {
  const path = join(dir, "riff.db");
  if (!existsSync(path)) return null;
  return new Database(path, { readonly: true, fileMustExist: true });
}

function secretText(db, key, name) {
  const row = db.prepare("SELECT nonce, ciphertext FROM secret_blobs WHERE name = ?").get(name);
  if (!row) return null;
  return decrypt({ nonce: Buffer.from(row.nonce), ciphertext: Buffer.from(row.ciphertext) }, name, key).toString("utf8");
}

function setting(db, key) {
  const row = db.prepare("SELECT value_json FROM settings WHERE key = ?").get(key);
  if (!row) return null;
  return JSON.parse(row.value_json);
}

export async function checkFaceLandmark(dir = dataDir()) {
  printCheck("face landmark model");
  if (process.env.RIFF_FAKE_PROVIDER === "1") return;
  if (!faceModelPresent(dir)) {
    fail("The face landmark model is missing.", "Run npm run setup.");
  }
  if (!faceModelLoads(dir)) {
    fail("The face landmark model did not load.", `Replace it so the sha256 is ${FACE_MODEL_SHA256}, then run npm run setup.`);
  }
  if (!await personModelsReady(dir)) fail("The local person models are missing or changed.", "Run npm run setup.");
}

function parsePick(raw) {
  const value = typeof raw === "string" ? raw.trim() : "";
  if (!value) return null;
  const i = value.indexOf(":");
  if (i <= 0) return { provider: "replicate", id: value };
  const provider = value.slice(0, i);
  const id = value.slice(i + 1);
  if ((provider !== "replicate" && provider !== "fal") || !id) return null;
  return { provider, id };
}

function defaultProvider(presets, role) {
  if (role === "planner" || role === "qaVision" || role === "describe") return "replicate";
  const marked = presets.find((p) => p.role === role && p.default === true);
  return marked?.provider === "fal" ? "fal" : "replicate";
}

async function checkKey(kind, token) {
  const url = kind === "fal" ? "https://api.fal.ai/v1/models" : "https://api.replicate.com/v1/models";
  const headers =
    kind === "fal"
      ? { Authorization: `Key ${token}`, Accept: "application/json" }
      : { Authorization: `Bearer ${token}`, Accept: "application/json" };
  let res;
  try {
    res = await fetch(url, { headers });
  } catch {
    fail("The key could not be checked.", "Check your connection and run doctor again.");
  }
  if (res.status === 401) fail("The key was rejected.", "Check the key in Settings and test again.");
  if (!res.ok) fail("The key could not be checked.", "Check the key in Settings and test again.");
}

function canon(value) {
  if (Array.isArray(value)) return value.map(canon);
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .map((k) => [k, canon(value[k])]),
    );
  }
  return value;
}

export function falInputFingerprint(openapi) {
  const schemas = openapi?.components?.schemas;
  if (!schemas || typeof schemas !== "object") return null;
  const named = schemas.Input ?? Object.entries(schemas).find(([k]) => /input$/i.test(k))?.[1] ?? schemas;
  return createHash("sha256").update(JSON.stringify(canon(named))).digest("hex");
}

function loadFalFingerprints(dir) {
  const path = join(dir, "fal-schema-fingerprints.json");
  if (!existsSync(path)) return {};
  try {
    const raw = JSON.parse(readFileSync(path, "utf8"));
    return raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
  } catch {
    return {};
  }
}

function saveFalFingerprints(dir, map) {
  writeFileSync(join(dir, "fal-schema-fingerprints.json"), `${JSON.stringify(map, null, 2)}\n`);
}

async function checkPin(pin, token) {
  const kind = pin.provider === "fal" ? "fal" : "replicate";
  const url =
    kind === "fal"
      ? `https://fal.ai/api/openapi/queue/openapi.json?endpoint_id=${encodeURIComponent(pin.id)}`
      : `https://api.replicate.com/v1/models/${pin.id}/versions/${pin.version}`;
  const headers =
    kind === "fal"
      ? { Authorization: `Key ${token}`, Accept: "application/json" }
      : { Authorization: `Bearer ${token}`, Accept: "application/json" };
  let res;
  try {
    res = await fetch(url, { headers });
  } catch {
    fail("The pinned models could not be checked.", "Check your connection and run doctor again.");
  }
  if (res.status === 401) fail("The key was rejected.", "Check the key in Settings and test again.");
  if (res.status === 404) fail("A saved pick is no longer listed.", `Choose another model for ${pin.role} in Settings.`);
  if (!res.ok) fail("A pinned model could not be read.", "Check the key in Settings and test again.");
  try {
    return await res.json();
  } catch {
    fail("A pinned model could not be read.", "Check the key in Settings and test again.");
  }
}

export async function checkPinnedModels(dir = dataDir()) {
  printCheck("pinned models");
  const db = openDb(dir);
  if (!db) fail("The database is missing.", "Run npm start once, then run npm run doctor again.");
  const keyPath = join(dir, "secret.key");
  if (!existsSync(keyPath)) fail("The encryption key is missing.", "Run npm run setup.");
  const key = readFileSync(keyPath);
  if (key.length !== 32) fail("The encryption key is the wrong size.", "Run npm run setup.");
  const replicateKey = secretText(db, key, "replicate");
  const falKey = secretText(db, key, "fal");
  const roles = setting(db, "modelRoles") ?? {};
  db.close();
  if (!replicateKey && !falKey) fail("No API key is saved.", "Save a key in Settings, then run doctor again.");
  const presets = JSON.parse(readFileSync(join(repoRoot, "packages/core/src/provider/presets.json"), "utf8"));
  const connected = new Set();
  if (replicateKey) {
    await checkKey("replicate", replicateKey);
    connected.add("replicate");
  }
  if (falKey) {
    await checkKey("fal", falKey);
    connected.add("fal");
  }
  for (const pin of presets) {
    const role = pin.role;
    const pick = parsePick(roles[role] ?? "");
    const provider = pick?.provider ?? defaultProvider(presets, role);
    if (provider === "replicate" && !replicateKey) {
      fail("No Replicate key is saved.", "Save it in Settings, then run doctor again.");
    }
    if (provider === "fal" && !falKey) {
      fail("No Fal key is saved.", "Save it in Settings, then run doctor again.");
    }
  }
  const seen = new Set();
  const prevFp = loadFalFingerprints(dir);
  const nextFp = { ...prevFp };
  for (const pin of presets) {
    const kind = pin.provider === "fal" ? "fal" : "replicate";
    if (!connected.has(kind)) continue;
    const key = `${kind}:${pin.id}:${pin.version}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const body = await checkPin(pin, kind === "fal" ? falKey : replicateKey);
    if (kind !== "fal") continue;
    const fp = falInputFingerprint(body);
    if (!fp) continue;
    if (typeof prevFp[pin.id] === "string" && prevFp[pin.id] !== fp) {
      warn(`The Fal input schema for ${pin.id} changed.`, "Review the pin in Settings.");
    }
    nextFp[pin.id] = fp;
  }
  if (connected.has("fal")) saveFalFingerprints(dir, nextFp);
}

export async function checkOutsideFetch(dir = dataDir()) {
  printCheck("outside fetch");
  const db = openDb(dir);
  if (!db) {
    console.log("No database yet. Skipped.");
    return;
  }
  const keyPath = join(dir, "secret.key");
  if (!existsSync(keyPath)) {
    db.close();
    fail("The encryption key is missing.", "Run npm run setup.");
  }
  const key = readFileSync(keyPath);
  const storage = setting(db, "storage") ?? { kind: "local" };
  if (storage.kind !== "s3") {
    db.close();
    console.log("Local disk has no signed links. Skipped.");
    return;
  }
  const raw = secretText(db, key, "s3");
  db.close();
  if (!raw) fail("S3 is selected but no bucket keys are saved.", "Save the bucket keys in Settings, then test again.");
  let creds;
  try {
    creds = JSON.parse(raw);
  } catch {
    fail("The bucket keys could not be read.", "Save the bucket keys in Settings, then test again.");
  }
  const { S3Client, PutObjectCommand, HeadObjectCommand, GetObjectCommand, DeleteObjectCommand } = require("@aws-sdk/client-s3");
  const { getSignedUrl } = require("@aws-sdk/s3-request-presigner");
  const client = new S3Client({
    region: storage.region,
    endpoint: storage.endpoint,
    forcePathStyle: storage.pathStyle,
    credentials: { accessKeyId: creds.accessKeyId, secretAccessKey: creds.secretAccessKey },
    requestChecksumCalculation: "WHEN_REQUIRED",
    responseChecksumValidation: "WHEN_REQUIRED",
  });
  const probe = "riff-probe/doctor";
  try {
    await client.send(new PutObjectCommand({ Bucket: storage.bucket, Key: probe, Body: "ok", ContentType: "text/plain" }));
    await client.send(new HeadObjectCommand({ Bucket: storage.bucket, Key: probe }));
    const url = await getSignedUrl(client, new GetObjectCommand({ Bucket: storage.bucket, Key: probe }), { expiresIn: 60 });
    const res = await fetch(url);
    if (!res.ok) fail("The bucket link could not be fetched.", "Allow GET on the signed URL, then test again.");
    const body = Buffer.from(await res.arrayBuffer());
    if (body.byteLength !== 2) fail("The bucket returned the wrong size.", "Check the bucket and test again.");
    await client.send(new DeleteObjectCommand({ Bucket: storage.bucket, Key: probe }));
  } catch {
    try {
      await client.send(new DeleteObjectCommand({ Bucket: storage.bucket, Key: probe }));
    } catch {
      // Probe cleanup is best-effort.
    }
    fail("The bucket could not be reached.", "Check the bucket settings and test again.");
  }
}
