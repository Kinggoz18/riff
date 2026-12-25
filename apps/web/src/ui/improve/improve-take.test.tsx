import type { ReactNode } from "react";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

vi.mock("../dialog", () => ({
  Sheet: ({ children, title, footer }: { children: ReactNode; title: string; footer?: ReactNode }) => <div role="dialog" aria-label={title}>{children}{footer}</div>,
}));
const quote = vi.hoisted(() => ({ now: null as object | null, asked: [] as Array<Record<string, unknown>> }));
vi.mock("@/ui/use-estimate", () => ({ useEstimate: (query: Record<string, unknown>) => { quote.asked.push(query); return quote.now; } }));

import { ImproveTake } from "./improve-take";

let view: ReactTestRenderer;
beforeEach(() => { quote.now = null; quote.asked = []; vi.stubGlobal("fetch", vi.fn(async () => Response.json({ mask: false, promptMax: null, clipMinSec: null, clipMaxSec: null }))); });
afterEach(() => { act(() => view?.unmount()); vi.unstubAllGlobals(); });

const notes = () => view.root.findAll((node) => node.props["data-improve-clip-made"] === "");

it("improving a shot's picture after its clip is made says the clip stays and a new one will differ", async () => {
  await act(async () => { view = create(<ImproveTake target={{ media: "image", assetId: "ast_pic", shotId: "shot-1", name: "Shot 1 picture", clipMade: true }} groupId="g" onClose={() => undefined} onStarted={() => undefined} />); });
  expect(notes()).toHaveLength(1);
  expect(notes()[0]!.children.join("")).toBe("This shot's clip was made from the current picture and stays as it is. Making the clip again will start from the new picture, so it will look different.");
  await act(async () => { view.update(<ImproveTake target={{ media: "image", assetId: "ast_pic", shotId: "shot-1", name: "Shot 1 picture" }} groupId="g" onClose={() => undefined} onStarted={() => undefined} />); });
  expect(notes()).toHaveLength(0);
});

// A clip is improved by what is wrong with it. The free fixes come first and send no words.
it("a clip offers the free fixes first, then how it looks and how it moves, and sends the choice", async () => {
  const posted: Array<Record<string, unknown>> = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: { body?: string }) => {
    if (String(url).includes("/api/improve-take")) { posted.push(JSON.parse(init?.body ?? "{}") as Record<string, unknown>); return Response.json({ id: "job_1" }); }
    return Response.json({ mask: false, promptMax: null, clipMinSec: null, clipMaxSec: null });
  }));
  await act(async () => { view = create(<ImproveTake target={{ media: "video", jobId: "job_take", assetId: "ast_clip", name: "Shot 4", durationSec: 4 }} groupId="g" onClose={() => undefined} onStarted={() => undefined} />); });
  const chips = () => view.root.find((node) => node.props["data-improve-kind"] === "").findAllByType("button");
  const text = () => JSON.stringify(view.toJSON());
  expect(chips().map((chip) => chip.children.join(""))).toEqual(["End it sooner (free)", "Hold a frame (free)", "How it looks", "How it moves or ends"]);
  expect(chips()[2]!.props["aria-pressed"]).toBe(true);
  const go = () => view.root.findAllByType("button").find((button) => button.children.join("") === "Let it rip")!;
  // A hold needs a moment, not words, and is free.
  await act(async () => { chips()[1]!.props.onClick(); });
  expect(view.root.findAllByType("textarea")).toHaveLength(0);
  expect(text()).toContain("Free");
  expect(go().props.disabled).toBe(true);
  await act(async () => { view.root.find((node) => node.props.id === "improve-from").props.onChange({ target: { value: "2.5" } }); });
  expect(text()).toContain("The picture holds still from 2.5 s to the end.");
  await act(async () => { await go().props.onClick(); });
  expect(posted.at(-1)).toMatchObject({ jobId: "job_take", kind: "hold", startSec: 2.5, change: "" });
  expect(posted.at(-1)).not.toHaveProperty("endSec");
  // Seconds made again need a span that starts after the first moment, and words.
  await act(async () => { chips()[3]!.props.onClick(); });
  await act(async () => { view.root.find((node) => node.props.id === "improve-from").props.onChange({ target: { value: "0" } }); });
  expect(text()).toContain("To make the whole clip again, use Reshoot.");
  await act(async () => { view.root.find((node) => node.props.id === "improve-from").props.onChange({ target: { value: "1.5" } }); view.root.findByType("textarea").props.onChange({ target: { value: "she slows and stops" } }); });
  expect(text()).toContain("starting on the clip");
  await act(async () => { await go().props.onClick(); });
  expect(posted.at(-1)).toMatchObject({ kind: "motion", startSec: 1.5, endSec: 4, change: "she slows and stops" });
  // A look change is the default and sends no kind.
  await act(async () => { chips()[2]!.props.onClick(); });
  await act(async () => { view.root.findByType("textarea").props.onChange({ target: { value: "her jacket is red" } }); });
  await act(async () => { await go().props.onClick(); });
  expect(posted.at(-1)).not.toHaveProperty("kind");
});

it("seconds made again show their price on the clip's own model, or say before anything starts that it cannot", async () => {
  await act(async () => { view = create(<ImproveTake target={{ media: "video", jobId: "job_take", assetId: "ast_clip", name: "Shot 4", durationSec: 4 }} groupId="g" onClose={() => undefined} onStarted={() => undefined} />); });
  const text = () => JSON.stringify(view.toJSON()), button = (label: string) => view.root.findAllByType("button").find((node) => node.children.join("") === label)!;
  const type = async (id: string, value: string) => { await act(async () => { view.root.find((node) => node.props.id === id).props.onChange({ target: { value } }); }); };
  await act(async () => { button("How it moves or ends").props.onClick(); });
  await type("improve-from", "1.5"); await type("improve-change", "she slows and stops");
  expect(quote.asked.at(-1)).toEqual({ kind: "edit", op: "fix", jobId: "job_take", remake: "to-end", durationSec: 2.5 });
  quote.now = { oneTake: 336_000, upTo: 336_000, lines: [{ label: "Edit", model: "m", microUsd: 336_000 }] };
  await type("improve-to", "3"); expect(quote.asked.at(-1)).toMatchObject({ remake: "inside", durationSec: 1.5 });
  expect(text()).toContain("0.34"); expect(button("Let it rip").props.disabled).toBe(false);
  // This clip's model cannot do it: the reason stands where the seconds are chosen, with no price, and nothing can be started.
  quote.now = { oneTake: null, upTo: null, lines: [], reviewError: "The model this clip was made on cannot arrive on a frame you choose. Mark the seconds up to the end of the clip, or use Reshoot." };
  await type("improve-to", "3.2");
  expect(text()).toContain("cannot arrive on a frame you choose"); expect(button("Let it rip").props.disabled).toBe(true);
  expect(view.root.findAll((node) => node.props["data-price-line"] !== undefined)).toHaveLength(0);
});
