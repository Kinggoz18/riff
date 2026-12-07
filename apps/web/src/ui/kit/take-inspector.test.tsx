import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, expect, it, vi } from "vitest";
import type { FrozenCompile } from "@riff/core";

vi.mock("@/brand", () => ({ deployment: { providerNames: "shown" } }));

import { TakeSent, addedByReason, sentNotes } from "./take-inspector";

const RULE = "A picture rule: people, objects and surfaces make sense";

/** What the compiler freezes for a still with five picture rules: each rule's reason in `why`, and again in `notes`. */
const fiveRules: FrozenCompile = {
  prompt: "A jar. One picture.",
  notes: [`${RULE}.`, `${RULE}.`, `${RULE}.`, `${RULE}.`, `${RULE}.`, "Starts from your picture, so the prompt describes motion."],
  dropped: [],
  flags: [],
  removed: [],
  added: ["One picture.", "Objects keep their structure.", "People look as attached.", "Screens show nothing.", "No lettering."],
  why: [RULE, RULE, RULE, RULE, RULE],
} as unknown as FrozenCompile;

let view: ReactTestRenderer | undefined;
afterEach(async () => { if (view) await act(async () => view!.unmount()); view = undefined; vi.unstubAllGlobals(); });

it("shows each note once and leaves out the reasons already shown beside what Riff added", () => {
  expect(sentNotes(fiveRules)).toEqual(["Starts from your picture, so the prompt describes motion."]);
});

it("still shows the notes of a take saved before reasons were kept beside each line, each once", () => {
  const old = { ...fiveRules, why: undefined, flags: ["Sent as written."] };
  expect(sentNotes(old)).toEqual([`${RULE}.`, "Starts from your picture, so the prompt describes motion.", "Sent as written."]);
});

it("gives a run of added lines with the same reason that reason once", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  await act(async () => { view = create(<TakeSent words="A jar." prompt="A jar. One picture." compile={fiveRules} />); });
  const text = JSON.stringify(view!.toJSON());
  expect(text.split(RULE).length - 1).toBe(1);
});

it("groups the added lines that share a reason, keeping their order", () => {
  expect(addedByReason(["a", "b", "c", "d"], ["rule", "rule", "look", "rule"])).toEqual([
    { reason: "rule", lines: ["a", "b"] },
    { reason: "look", lines: ["c"] },
    { reason: "rule", lines: ["d"] },
  ]);
  expect(addedByReason(["a", "b"])).toEqual([{ reason: null, lines: ["a", "b"] }]);
});

it("reads right beside the pictures a take sent, a style's cover among them", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const references = [
    { source: { type: "asset" as const, id: "ast_wren" }, role: "identity" as const, strength: 0.8, character: "Wren" },
    { source: { type: "reference" as const, id: "builtin-style:comic" }, role: "style" as const, strength: 0.7 },
  ];
  await act(async () => { view = create(<TakeSent words="A jar." prompt="A jar. One picture." compile={fiveRules} references={references} />); });
  const textOf = (node: unknown): string => typeof node === "string" ? node : node && typeof node === "object" && "children" in node ? ((node as { children?: unknown[] }).children ?? []).map(textOf).join("") : "";
  const sent = view!.root.find((node) => node.props["aria-label"] === "Pictures sent");
  expect(sent.findAllByType("li").map((item) => textOf(item))).toEqual(["Wren · identity", "Comic style picture · style"]);
  const text = JSON.stringify(view!.toJSON());
  expect(text.split(RULE).length - 1).toBe(1);
  expect(text).toContain("Starts from your picture, so the prompt describes motion.");
});
