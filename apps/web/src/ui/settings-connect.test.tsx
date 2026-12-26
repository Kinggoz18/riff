import { act, create, type ReactTestInstance, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/link", () => ({ default: "a" }));
const APP = { id: "mg_1", name: "Claude Code", clientUri: null, scopes: ["riff.read", "riff.spend"], dailyCapMicroUsd: 5_000_000 as number | null, lastUsedAt: null, createdAt: "2026-01-01T00:00:00.000Z" };
const KEY = { ...APP, id: "mk_1", name: "My script", prefix: "riff_abc" };
let listed: { apps: Array<typeof APP>; keys: Array<typeof KEY> };
let answer: { status: number; body: unknown };
const posted: Array<{ url: string; body: Record<string, unknown> }> = [];

beforeEach(() => {
  listed = { apps: [{ ...APP }], keys: [{ ...KEY, scopes: ["riff.read"], dailyCapMicroUsd: null }] };
  answer = { status: 200, body: { ok: true } };
  posted.length = 0;
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: { method?: string; body?: string }) => {
    if (init?.method !== "POST") return { ok: true, status: 200, json: async () => ({ address: "", clients: [], confirmAboveCredits: 200, ...listed }) };
    const body = JSON.parse(init.body!) as Record<string, unknown>;
    posted.push({ url, body });
    if (answer.status === 200 && url.endsWith("set-cap")) for (const row of [...listed.apps, ...listed.keys]) if (row.id === body.id) row.dailyCapMicroUsd = Number(body.dailyCapCredits) * 10_000;
    return { ok: answer.status < 400, status: answer.status, json: async () => answer.body };
  }));
});
let view: ReactTestRenderer | undefined;
afterEach(async () => { await act(async () => view?.unmount()); vi.unstubAllGlobals(); });

const text = (node: ReactTestInstance | string): string => (typeof node === "string" ? node : node.children.map(text).join(""));
const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });
async function screen() {
  const { SettingsConnect } = await import("./settings-connect");
  await act(async () => { view = create(<SettingsConnect />, { createNodeMock: () => ({ focus() {} }) }); });
  await flush();
  const row = (mark: string) => view!.root.find((n) => n.type === "li" && n.props[mark] !== undefined);
  const button = (mark: string, name: string) => row(mark).findAll((n) => n.type === "button" && text(n) === name)[0];
  return { row, button, said: (mark: string) => text(row(mark)), press: (mark: string, name: string) => act(async () => { button(mark, name)!.props.onClick(); }),
    type: (value: string) => act(async () => { view!.root.find((n) => n.type === "input" && String(n.props.id).startsWith("limit-")).props.onChange({ target: { value } }); }),
    save: async () => { await act(async () => { view!.root.find((n) => n.type === "form" && n.props["aria-label"] === "Change limit").props.onSubmit({ preventDefault() {} }); }); await flush(); } };
}

describe("Connect apps: the daily limit", () => {
  it("is changed on the app's own row, and the row says the new one", async () => {
    const s = await screen();
    expect(s.said("data-app")).toContain("up to 500 credits a day");
    await s.press("data-app", "Change limit");
    await s.type("1000"); await s.save();
    expect(posted).toEqual([{ url: "/api/mcp/set-cap", body: { id: "mg_1", dailyCapCredits: 1000 } }]);
    expect(s.said("data-app")).toContain("up to 1,000 credits a day");
    expect(s.button("data-app", "Save")).toBeUndefined();
  });

  it("is not offered to a key that may only read, and an empty or zero limit cannot be saved", async () => {
    const s = await screen();
    expect(s.button("data-key", "Change limit")).toBeUndefined();
    await s.press("data-app", "Change limit");
    for (const value of ["", "0"]) { await s.type(value); expect(s.button("data-app", "Save")!.props.disabled).toBe(true); }
    await s.press("data-app", "Cancel");
    expect(posted).toEqual([]); expect(s.said("data-app")).toContain("up to 500 credits a day");
  });

  it("says why when it was not changed, and keeps what was typed", async () => {
    const s = await screen();
    await s.press("data-app", "Change limit"); await s.type("900");
    answer = { status: 200, body: { ok: false } }; listed.apps = [{ ...APP }];
    await s.save();
    expect(JSON.stringify(view!.toJSON())).toContain("The limit was not changed.");
    expect(s.button("data-app", "Save")).toBeDefined();
  });
});
