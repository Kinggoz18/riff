import { createHash, createHmac, generateKeyPairSync, sign, type KeyObject } from "node:crypto";
import { describe, expect, it } from "vitest";
import { FAL_WEBHOOK_KEYS_URL, providerEvents, providerReportsVerifiable, verifyReplicateWebhook } from "./provider-events.js";

const NOW_MS = 1_765_000_000_000;

function keyPair(): { privateKey: KeyObject; x: string } {
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  return { privateKey, x: String((publicKey.export({ format: "jwk" }) as { x: string }).x) };
}

/** Fal's published keys, counted each time they are read. */
function keysFetch(state: { xs: string[]; reads: number; fail?: boolean }): typeof fetch {
  return async (input) => {
    if (String(input) !== FAL_WEBHOOK_KEYS_URL) return new Response("no", { status: 404 });
    state.reads += 1;
    if (state.fail) return new Response("down", { status: 503 });
    return Response.json({ keys: state.xs.map((x) => ({ kty: "OKP", crv: "Ed25519", x })) });
  };
}

/** A report as Fal sends it: the request id, user id, time and the body's hash, one per line, signed. */
function report(privateKey: KeyObject, opts: { requestId?: string; at?: number; body?: string } = {}) {
  const body = new TextEncoder().encode(opts.body ?? JSON.stringify({ request_id: opts.requestId ?? "req_1", status: "OK", payload: {} }));
  const requestId = opts.requestId ?? "req_1";
  const timestamp = String(Math.floor((opts.at ?? NOW_MS) / 1000));
  const message = [requestId, "user_1", timestamp, createHash("sha256").update(body).digest("hex")].join("\n");
  const headers = new Headers({
    "x-fal-webhook-request-id": requestId,
    "x-fal-webhook-user-id": "user_1",
    "x-fal-webhook-timestamp": timestamp,
    "x-fal-webhook-signature": sign(null, Buffer.from(message), privateKey).toString("hex"),
  });
  return { body, headers };
}

function setup(state: { xs: string[]; reads: number; fail?: boolean }, now = { ms: NOW_MS }) {
  const woken: string[] = [];
  const events = providerEvents({ announce: (id) => void woken.push(id), fetch: keysFetch(state), now: () => now.ms });
  return { events, woken, now };
}

describe("a provider's report", () => {
  it("signed by Fal wakes the call waiting on that request", async () => {
    const fal = keyPair();
    const { events, woken } = setup({ xs: [fal.x], reads: 0 });
    const { body, headers } = report(fal.privateKey, { requestId: "req_7" });
    expect(await events.receive("fal", body, headers)).toEqual({ status: 200 });
    expect(woken).toEqual(["req_7"]);
  });

  it("is refused when the signature, the body, the request id or the time does not check out", async () => {
    const fal = keyPair();
    const stranger = keyPair();
    const { events, woken } = setup({ xs: [fal.x], reads: 0 });
    const forged = report(stranger.privateKey);
    expect(await events.receive("fal", forged.body, forged.headers)).toEqual({ status: 401 });
    const changed = report(fal.privateKey);
    expect(await events.receive("fal", new TextEncoder().encode('{"status":"OK","payload":{"x":1}}'), changed.headers)).toEqual({ status: 401 });
    const moved = report(fal.privateKey, { requestId: "req_1" });
    moved.headers.set("x-fal-webhook-request-id", "req_someone_else");
    expect(await events.receive("fal", moved.body, moved.headers)).toEqual({ status: 401 });
    const stale = report(fal.privateKey, { at: NOW_MS - 10 * 60 * 1000 });
    expect(await events.receive("fal", stale.body, stale.headers)).toEqual({ status: 401 });
    const bare = report(fal.privateKey);
    bare.headers.delete("x-fal-webhook-signature");
    expect(await events.receive("fal", bare.body, bare.headers)).toEqual({ status: 401 });
    expect(woken).toEqual([]);
  });

  it("from a provider that sends none answers as if the route did not exist", async () => {
    const fal = keyPair();
    const { events } = setup({ xs: [fal.x], reads: 0 });
    const { body, headers } = report(fal.privateKey);
    expect(await events.receive("replicate", body, headers)).toEqual({ status: 404 });
  });

  it("reads Fal's keys once a day, and again soon after Fal changes them", async () => {
    const first = keyPair();
    const state = { xs: [first.x], reads: 0 };
    const { events, now } = setup(state);
    for (let i = 0; i < 3; i++) {
      const { body, headers } = report(first.privateKey, { at: now.ms });
      expect(await events.receive("fal", body, headers)).toEqual({ status: 200 });
    }
    expect(state.reads).toBe(1);
    // Fal changes its keys: a report under the new one is checked against freshly read keys, at most every 10 minutes.
    const next = keyPair();
    state.xs = [next.x];
    now.ms += 11 * 60 * 1000;
    const rotated = report(next.privateKey, { at: now.ms });
    expect(await events.receive("fal", rotated.body, rotated.headers)).toEqual({ status: 200 });
    expect(state.reads).toBe(2);
    // A forged report right after does not make Riff read the keys again.
    const forged = report(keyPair().privateKey, { at: now.ms });
    expect(await events.receive("fal", forged.body, forged.headers)).toEqual({ status: 401 });
    expect(state.reads).toBe(2);
    now.ms += 25 * 60 * 60 * 1000;
    const later = report(next.privateKey, { at: now.ms });
    expect(await events.receive("fal", later.body, later.headers)).toEqual({ status: 200 });
    expect(state.reads).toBe(3);
  });

  it("waits for Fal to send it again when its keys cannot be read", async () => {
    const fal = keyPair();
    const { events, woken } = setup({ xs: [fal.x], reads: 0, fail: true });
    const { body, headers } = report(fal.privateKey);
    expect(await events.receive("fal", body, headers)).toEqual({ status: 503 });
    expect(woken).toEqual([]);
  });
});

describe("a Replicate report", () => {
  /** A Replicate webhook secret, as `GET /v1/webhooks/default/secret` gives it. */
  const SECRET = `whsec_${Buffer.from("a test signing key of 32 bytes!!").toString("base64")}`;
  const PREDICTION = { id: "rec02videoofficial", status: "succeeded", model: "bytedance/seedance-2.0-fast" };

  /** A report as Replicate sends it: HMAC-SHA256 over "id.timestamp.body" with the secret, as "v1,<base64>". */
  function signed(opts: { secret?: string; id?: string; at?: number; body?: string } = {}) {
    const body = new TextEncoder().encode(opts.body ?? JSON.stringify(PREDICTION));
    const id = opts.id ?? "msg_1";
    const timestamp = String(Math.floor((opts.at ?? NOW_MS) / 1000));
    const key = Buffer.from((opts.secret ?? SECRET).replace(/^whsec_/, ""), "base64");
    const signature = createHmac("sha256", key).update(`${id}.${timestamp}.`).update(body).digest("base64");
    const headers = new Headers({ "webhook-id": id, "webhook-timestamp": timestamp, "webhook-signature": `v1,${signature}` });
    return { body, headers };
  }

  function replicateEvents(secret: string | null = SECRET, now = { ms: NOW_MS }) {
    const woken: string[] = [];
    const events = providerEvents({ announce: (id) => void woken.push(id), now: () => now.ms, secrets: { replicate: secret } });
    return { events, woken, now };
  }

  it("signed with the service's secret wakes the call waiting on that prediction", async () => {
    const { events, woken } = replicateEvents();
    const { body, headers } = signed();
    expect(await events.receive("replicate", body, headers)).toEqual({ status: 200 });
    expect(woken).toEqual(["rec02videoofficial"]);
    // Replicate lists several signatures when it rotates its secret; any one that matches will do.
    const rotated = signed({ id: "msg_2" });
    rotated.headers.set("webhook-signature", `v1,${Buffer.alloc(32).toString("base64")} ${rotated.headers.get("webhook-signature")}`);
    expect(await events.receive("replicate", rotated.body, rotated.headers)).toEqual({ status: 200 });
  });

  it("is refused when the signature is wrong, the body or id changed, or the time is stale", async () => {
    const { events, woken } = replicateEvents();
    const forged = signed({ secret: `whsec_${Buffer.from("someone else's key, 32 bytes!!!!").toString("base64")}` });
    expect(await events.receive("replicate", forged.body, forged.headers)).toEqual({ status: 401 });
    const changed = signed();
    expect(await events.receive("replicate", new TextEncoder().encode(JSON.stringify({ ...PREDICTION, id: "someone_else" })), changed.headers)).toEqual({ status: 401 });
    const moved = signed();
    moved.headers.set("webhook-id", "msg_other");
    expect(await events.receive("replicate", moved.body, moved.headers)).toEqual({ status: 401 });
    const stale = signed({ at: NOW_MS - 6 * 60 * 1000 });
    expect(await events.receive("replicate", stale.body, stale.headers)).toEqual({ status: 401 });
    const early = signed({ at: NOW_MS + 6 * 60 * 1000 });
    expect(await events.receive("replicate", early.body, early.headers)).toEqual({ status: 401 });
    const bare = signed();
    bare.headers.delete("webhook-signature");
    expect(await events.receive("replicate", bare.body, bare.headers)).toEqual({ status: 401 });
    const notJson = signed({ body: "not json" });
    expect(await events.receive("replicate", notJson.body, notJson.headers)).toEqual({ status: 401 });
    expect(woken).toEqual([]);
  });

  it("sent again wakes the call once, and is answered each time", async () => {
    const { events, woken } = replicateEvents();
    const { body, headers } = signed();
    for (let i = 0; i < 3; i++) expect(await events.receive("replicate", body, headers)).toEqual({ status: 200 });
    expect(woken).toEqual(["rec02videoofficial"]);
  });

  it("is not taken without a secret, so Replicate's calls poll", async () => {
    for (const secret of [null, "", "not-a-whsec-secret"]) {
      const { events } = replicateEvents(secret);
      const { body, headers } = signed();
      expect(await events.receive("replicate", body, headers)).toEqual({ status: 404 });
      expect(providerReportsVerifiable("replicate", { replicate: secret })).toBe(false);
    }
    expect(providerReportsVerifiable("replicate", { replicate: SECRET })).toBe(true);
    expect(providerReportsVerifiable("fal")).toBe(true);
    expect(verifyReplicateWebhook(signed().body, signed().headers, SECRET, NOW_MS)).toEqual({ webhookId: "msg_1", predictionId: "rec02videoofficial" });
  });
});

describe("where requests ask providers to report back", () => {
  it("every provider whose reports the service can check gets the address, whichever is active; the free app polls", async () => {
    const { randomBytes } = await import("node:crypto");
    const { mkdirSync, mkdtempSync, writeFileSync } = await import("node:fs");
    const { tmpdir } = await import("node:os");
    const { join } = await import("node:path");
    const { LOCAL, ONLINE, providerWebhook, setProviderWebhook, systemClock } = await import("@riff/core");
    const { openLocal, openRuntime } = await import("../runtime.js");
    const dataDir = mkdtempSync(join(tmpdir(), "riff-hooks-"));
    mkdirSync(join(dataDir, "files"), { recursive: true });
    writeFileSync(join(dataDir, "secret.key"), randomBytes(32));
    const s = openLocal({ dataDir, start: false, deployment: ONLINE });
    const secret = `whsec_${Buffer.from("a test signing key of 32 bytes!!").toString("base64")}`;
    try {
      const open = (deployment: typeof ONLINE, replicate: string | null) => openRuntime({ stores: s, dataDir, clock: systemClock, deployment, start: false, publicUrl: "https://app.example/", providerEventSecrets: { replicate } });
      const withSecret = open(ONLINE, secret);
      expect(providerWebhook("fal")).toBe("https://app.example/api/provider-events/fal");
      expect(providerWebhook("replicate")).toBe("https://app.example/api/provider-events/replicate");
      expect(withSecret.providerEvents).not.toBeNull();
      open(ONLINE, null);
      expect(providerWebhook("fal")).toBe("https://app.example/api/provider-events/fal");
      expect(providerWebhook("replicate")).toBeNull();
      const free = open(LOCAL, secret);
      expect(providerWebhook("fal")).toBeNull();
      expect(providerWebhook("replicate")).toBeNull();
      expect(free.providerEvents).toBeNull();
    } finally {
      setProviderWebhook("fal", null);
      setProviderWebhook("replicate", null);
      s.db.close();
    }
  });
});
