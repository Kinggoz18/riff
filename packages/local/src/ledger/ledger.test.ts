import { afterEach, describe, expect, it } from "vitest";
import { DEFAULT_BUDGET, isRiffError, ManualClock } from "@riff/core";
import { openDatabase } from "../db/database.js";
import { migrate } from "../db/migrate.js";
import { encrypt } from "../secrets/secrets.js";
import { AgentLog } from "./agent-log.js";
import { GateStore } from "./gates.js";
import { Ledger } from "./reservations.js";
import { randomBytes } from "node:crypto";

const dbs: Array<{ close: () => void }> = [];
afterEach(() => {
  for (const db of dbs) db.close();
  dbs.length = 0;
});

function setup() {
  const db = openDatabase(":memory:");
  migrate(db);
  dbs.push(db);
  const clock = new ManualClock();
  return { db, clock, ledger: new Ledger(db, clock), log: new AgentLog(db, clock) };
}

describe("ledger", () => {
  it("holds then settles a call count", () => {
    const { ledger } = setup();
    const row = ledger.reserve({ jobId: "job_1", projectId: "prj_1", caps: DEFAULT_BUDGET });
    expect(row.state).toBe("held");
    expect(row.units).toBe(1);
    expect(ledger.openCount({ jobId: "job_1", kind: "call" })).toBe(1);
    ledger.settle(row.id, 800, "pred_1");
    expect(ledger.get(row.id)?.state).toBe("settled");
    expect(ledger.get(row.id)?.settledMicroUsd).toBe(800);
    expect(ledger.openCount({ jobId: "job_1", kind: "call" })).toBe(1);
  });

  it("stores the provider on the reservation", () => {
    const { ledger } = setup();
    const row = ledger.reserve({ jobId: "job_1", projectId: "prj_1", caps: DEFAULT_BUDGET, provider: "fal" });
    expect(row.provider).toBe("fal");
    expect(ledger.get(row.id)?.provider).toBe("fal");
  });

  it("over call cap stops before insert", () => {
    const { ledger } = setup();
    const tight = { ...DEFAULT_BUDGET, perJobCalls: 1, perProjectCalls: 40 };
    ledger.reserve({ jobId: "job_1", projectId: "prj_1", caps: tight });
    try {
      ledger.reserve({ jobId: "job_1", projectId: "prj_1", caps: tight });
      throw new Error("expected throw");
    } catch (e) {
      expect(isRiffError(e, "budget")).toBe(true);
    }
    expect(ledger.openCount({ jobId: "job_1", kind: "call" })).toBe(1);
  });

  it("over retry cap stops before insert", () => {
    const { ledger } = setup();
    const tight = { ...DEFAULT_BUDGET, perJobRetries: 1 };
    ledger.reserve({ jobId: "job_1", projectId: "prj_1", kind: "retry", caps: tight });
    try {
      ledger.reserve({ jobId: "job_1", projectId: "prj_1", kind: "retry", caps: tight });
      throw new Error("expected throw");
    } catch (e) {
      expect(isRiffError(e, "budget")).toBe(true);
    }
    expect(ledger.openCount({ jobId: "job_1", kind: "retry" })).toBe(1);
  });

  it("release frees the hold", () => {
    const { ledger } = setup();
    const row = ledger.reserve({ jobId: "job_1", projectId: null, caps: DEFAULT_BUDGET });
    ledger.release(row.id);
    expect(ledger.get(row.id)?.state).toBe("released");
    expect(ledger.openCount({ jobId: "job_1", kind: "call" })).toBe(0);
  });

  it("releaseHeldForJob drops leftover holds on a finished job", () => {
    const { ledger } = setup();
    const call = ledger.reserve({ jobId: "job_1", projectId: "prj_1", caps: DEFAULT_BUDGET });
    const retry = ledger.reserve({ jobId: "job_1", projectId: "prj_1", kind: "retry", caps: DEFAULT_BUDGET });
    ledger.reserve({ jobId: "job_2", projectId: "prj_1", caps: DEFAULT_BUDGET });
    expect(ledger.releaseHeldForJob("job_1")).toBe(2);
    expect(ledger.get(call.id)?.state).toBe("released");
    expect(ledger.get(retry.id)?.state).toBe("released");
    expect(ledger.openCount({ jobId: "job_2", kind: "call" })).toBe(1);
    expect(ledger.listHeld()).toHaveLength(1);
  });

  it("clearProject frees that project's call counts", () => {
    const { ledger } = setup();
    const row = ledger.reserve({ jobId: "job_1", projectId: "prj_1", caps: DEFAULT_BUDGET });
    ledger.settle(row.id, 0, "pred_1");
    expect(ledger.openCount({ projectId: "prj_1", kind: "call" })).toBe(1);
    ledger.clearProject("prj_1");
    expect(ledger.openCount({ projectId: "prj_1", kind: "call" })).toBe(0);
  });
});

describe("leftover secrets", () => {
  it("drops secret rows that are not in the allow list", () => {
    const { db } = setup();
    const key = randomBytes(32);
    const leftover = encrypt(Buffer.from("old-token", "utf8"), "legacy", key);
    db.prepare(`INSERT INTO secret_blobs (name, nonce, ciphertext, updated_at) VALUES (?, ?, ?, ?)`).run(
      "legacy",
      leftover.nonce,
      leftover.ciphertext,
      "2026-01-01T00:00:00.000Z",
    );
    db.prepare(`INSERT INTO secret_blobs (name, nonce, ciphertext, updated_at) VALUES (?, ?, ?, ?)`).run(
      "replicate",
      leftover.nonce,
      leftover.ciphertext,
      "2026-01-01T00:00:00.000Z",
    );
    migrate(db);
    const names = (db.prepare(`SELECT name FROM secret_blobs ORDER BY name`).all() as Array<{ name: string }>).map((r) => r.name);
    expect(names).toEqual(["replicate"]);
  });
});

describe("agent log", () => {
  it("appends a row without secrets", () => {
    const { log } = setup();
    log.append({ jobId: "job_1", actor: "runner", action: "submitted", detail: { role: "videoPreview" } });
    const rows = log.list("job_1");
    expect(rows).toHaveLength(1);
    expect(rows[0]?.action).toBe("submitted");
    expect(JSON.stringify(rows[0]?.detail)).not.toMatch(/Bearer|token|http/i);
  });
});

describe("gates", () => {
  it("binds then rejects a changed hash", () => {
    const { db } = setup();
    const gates = new GateStore(db);
    gates.approve("job_1", "hd", "aaa");
    expect(gates.valid("job_1", "hd", "aaa")).toBe(true);
    expect(gates.valid("job_1", "hd", "bbb")).toBe(false);
  });
});
