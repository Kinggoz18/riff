import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { defaultPolicy } from "@riff/core";
import { loadRoutingPolicy, ROUTING_FILE } from "./routing-policy.js";

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});
function dir(): string {
  const d = mkdtempSync(join(tmpdir(), "riff-routing-"));
  dirs.push(d);
  mkdirSync(d, { recursive: true });
  return d;
}

describe("loadRoutingPolicy", () => {
  it("returns the bundled policy when there is no file", () => {
    const { policy, warnings } = loadRoutingPolicy(dir());
    expect(policy).toBe(defaultPolicy());
    expect(warnings).toEqual([]);
  });

  it("merges a user file over the bundled policy", () => {
    const d = dir();
    writeFileSync(join(d, ROUTING_FILE), JSON.stringify({ maxFinalUsd: 0.75, preference: "economy" }));
    const { policy, warnings } = loadRoutingPolicy(d);
    expect(warnings).toEqual([]);
    expect(policy.maxFinalUsd).toBe(0.75);
    expect(policy.preference).toBe("economy");
    expect(Object.keys(policy.models)).toEqual(Object.keys(defaultPolicy().models));
  });

  it("warns and keeps the bundled policy for bad JSON", () => {
    const d = dir();
    writeFileSync(join(d, ROUTING_FILE), "{ not json");
    const { policy, warnings } = loadRoutingPolicy(d);
    expect(policy).toBe(defaultPolicy());
    expect(warnings[0]).toMatch(/not valid JSON/);
  });
});
