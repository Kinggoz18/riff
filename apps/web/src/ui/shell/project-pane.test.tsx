import { createElement } from "react";
import { act, create, type ReactTestInstance } from "react-test-renderer";
import { expect, it, vi } from "vitest";

vi.mock("next/dynamic", () => ({ default: () => () => null }));
vi.mock("../undo", () => ({ offerUndo: () => undefined }));
vi.mock("../select", () => ({ Select: (props: object) => createElement("div", { "data-testid": "select", ...props }) }));
vi.mock("@/settings/api", () => ({
  getJson: async (path: string) => {
    if (path.startsWith("/api/planner/cast-voices")) return { ok: true, data: { items: [{ castId: "cast-1", assetId: "ast_voice", durationMs: 10_000, words: "General American accent, brisk pace", by: "approved" }] } };
    if (path.startsWith("/api/library/audio")) return { ok: true, data: { items: [{ id: "ast_a", name: "Intro" }] } };
    if (path.startsWith("/api/planner/voices")) return { ok: true, data: { items: ["warm_voice"], typed: true } };
    return { ok: false };
  },
}));
const person = { id: "cast-1", name: "The presenter", kind: "person", description: "", pin: "named", sourceId: null, references: [], wardrobe: "" };
const product = { id: "cast-2", name: "The bottle", kind: "product", description: "A bottle", pin: "named", sourceId: null, references: [] };
vi.mock("../use-project", () => ({
  useProject: () => ({ memory: { cast: [person, product], look: { photoreal: false, notes: "" }, scene: null, sceneReferences: [], sceneNotes: {}, rules: [], places: [], props: [] }, state: "ready", note: null, save: async () => true }),
}));
import { ProjectPane } from "./project-pane";

const all = (node: ReactTestInstance, test: (n: ReactTestInstance) => boolean): ReactTestInstance[] => node.findAll(test);
const text = (node: ReactTestInstance): string => node.children.map(child => typeof child === "string" ? child : text(child)).join("");

it("a person's voice controls sit together under one Voice heading, with their labels showing", async () => {
  let view!: ReturnType<typeof create>;
  await act(async () => { view = create(<ProjectPane projectId="project-a" />); });
  await act(async () => { await Promise.resolve(); });
  const groups = all(view.root, n => n.type === "fieldset" && n.props.className === "pane-voice-group");
  // One group, for the person only: the product has no voice.
  expect(groups).toHaveLength(1);
  const group = groups[0]!;
  expect(text(all(group, n => n.type === "legend")[0]!)).toBe("Voice");
  // The saved voice, its description box with a visible label, and the actions all live inside the group.
  expect(all(group, n => n.type === "audio")).toHaveLength(1);
  const words = all(group, n => n.type === "textarea");
  expect(words).toHaveLength(1);
  expect(words[0]!.props.rows).toBeGreaterThanOrEqual(2);
  expect(text(group)).toContain("How they sound");
  expect(text(group)).toContain("Voice for spoken lines");
  expect(text(group)).toContain("Remove saved voice");
  // The pin toggle and the removal of the person are a footer outside the voice group.
  const footers = all(view.root, n => typeof n.props.className === "string" && n.props.className.includes("pane-foot"));
  expect(footers.length).toBeGreaterThanOrEqual(2);
  expect(all(group, n => typeof n.props.className === "string" && n.props.className.includes("pane-foot"))).toHaveLength(0);
});

it("a drawn pack hides the lens looks and Photoreal and says why; live action keeps them", async () => {
  const { LookTab } = await import("./project-pane");
  const look = { photoreal: false, notes: "", stylePackId: null as string | null, lookPresetId: null };
  for (const [stylePackId, shown] of [[null, true], ["realistic", true], ["cel", false], ["clay", false]] as const) {
    let view!: ReturnType<typeof create>;
    await act(async () => { view = create(<LookTab look={{ ...look, stylePackId } as never} save={async () => true} pins={0} />); });
    const ids = all(view.root, n => n.props["data-testid"] === "select").map(n => n.props.id as string);
    expect(ids.includes("project-look"), String(stylePackId)).toBe(shown);
    expect(all(view.root, n => n.type === "input" && n.props.type === "checkbox").length > 0, String(stylePackId)).toBe(shown);
    expect(all(view.root, n => n.props["data-style-own-look"] === "").length, String(stylePackId)).toBe(shown ? 0 : 1);
  }
});
