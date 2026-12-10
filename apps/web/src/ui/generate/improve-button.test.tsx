import type { ReactNode } from "react";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

vi.mock("@/ui/dialog", () => ({
  Sheet: ({ children, title, footer }: { children: ReactNode; title: string; footer?: ReactNode }) => <div role="dialog" aria-label={title}>{children}{footer}</div>,
}));
vi.mock("@/ui/price-line", () => ({ PriceLine: () => <p data-price-line="">About 2 credits</p> }));
const estimate = { oneTake: 20_000, upTo: 40_000, lines: [] };
vi.mock("@/ui/use-estimate", () => ({ useEstimate: (query: unknown) => (query ? estimate : null) }));
// What the person can spend: null in the free app, which has no balance; a number where people pay from one.
const money = vi.hoisted(() => ({ balance: null as number | null }));
vi.mock("@/ui/model-access", () => ({ useBalance: () => money.balance, refreshFreeGenerations: () => undefined }));

import { ImproveButton } from "./harness-bar";

let view: ReactTestRenderer;
const posted: string[] = [];
beforeEach(() => {
  posted.length = 0;
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    posted.push(String(url));
    if (String(url) === "/api/improve") return Response.json({ id: "job_improve", status: "queued" });
    return Response.json({ status: "running" });
  }));
});
afterEach(() => { vi.unstubAllGlobals(); money.balance = null; });

async function open() {
  if (view) act(() => view.unmount());
  await act(async () => { view = create(<ImproveButton prompt="A fox runs." model="kwaivgi/kling-v4.0" onAccept={() => undefined} groupId="g" disabled={false} />); });
  await act(async () => { view.root.findByProps({ "aria-label": "Improve" }).props.onClick(); });
  return { go: () => view.root.findAllByType("button").find((button) => button.children.join("") === "Let it rip")!, text: () => JSON.stringify(view.toJSON()) };
}

it("in the free app, with no balance, Improve shows its price and starts", async () => {
  const { go, text } = await open();
  expect(text()).toContain("About 2 credits");
  expect(view.root.findAll((node) => node.props["data-needs-credit"] === "")).toHaveLength(0);
  expect(go().props.disabled).toBe(false);
  await act(async () => { await go().props.onClick(); });
  expect(posted).toContain("/api/improve");
});

it("with no credit, Improve shows its price, says it needs credit and offers Add credit instead of starting", async () => {
  money.balance = 0;
  const { go, text } = await open();
  expect(text()).toContain("About 2 credits");
  const line = view.root.find((node) => node.props["data-needs-credit"] === "");
  expect(text()).toContain("Improve needs credit");
  expect(line.findByType("a").props.href).toBe("/settings/plan");
  expect(go().props.disabled).toBe(true);
  // Less than its one call costs is not enough either; enough credit starts it.
  money.balance = 10_000;
  const less = await open();
  expect(less.go().props.disabled).toBe(true);
  money.balance = 1_000_000;
  const enough = await open();
  expect(enough.go().props.disabled).toBe(false);
});

it("a refusal for credit when it starts reads as needing credit, with Add credit, never as a failure", async () => {
  money.balance = 1_000_000;
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({ message: "This needs up to 3 credits, and you have 1.", hint: "Add credit, then run it again." }, { status: 402 })));
  const { go, text } = await open();
  await act(async () => { await go().props.onClick(); });
  expect(text()).toContain("Improve needs credit. Your prompt is unchanged. This needs up to 3 credits, and you have 1.");
  expect(text()).not.toContain("didn't finish");
  expect(view.root.findAllByType("a").some((link) => link.props.href === "/settings/plan")).toBe(true);
});
