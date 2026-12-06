import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, expect, it, vi } from "vitest";
import { AppFrame, CanvasHeader, Inspector, Workspace, useAppFrame } from "./index";

let view: ReactTestRenderer | undefined;
afterEach(async () => { if (view) await act(async () => view!.unmount()); view = undefined; vi.unstubAllGlobals(); });

function stubs(width = 1440) {
  const storage = new Map<string, string>();
  const listeners = new Set<(event: unknown) => void>();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("localStorage", { getItem: (key: string) => storage.get(key) ?? null, setItem: (key: string, value: string) => storage.set(key, value) });
  vi.stubGlobal("document", { querySelector: () => null });
  vi.stubGlobal("window", { innerWidth: width, addEventListener: (name: string, listener: (event: unknown) => void) => { if (name === "keydown") listeners.add(listener); }, removeEventListener: (_name: string, listener: (event: unknown) => void) => listeners.delete(listener) });
  return { storage, press: async (key: string) => { await act(async () => { for (const listener of listeners) listener({ key, preventDefault() {} }); }); } };
}

it("starts with both panes closed, and remembers each tool's own toggles from headers and keys", async () => {
  const { press } = stubs();
  const frame = (tool: string) => <AppFrame tool={tool} project={<p>Cast</p>}><Workspace><CanvasHeader /><Inspector name="Take 1" settings={<p>Shot</p>} /></Workspace></AppFrame>;
  await act(async () => { view = create(frame("generate")); });
  const button = (name: string) => view!.root.findAllByType("button").find(item => item.props["aria-label"] === name)!;
  expect(button("Project pane").props["aria-pressed"]).toBe(false);
  expect(button("Inspector").props["aria-pressed"]).toBe(false);
  await act(async () => { button("Project pane").props.onClick(); });
  await press("]");
  expect(button("Inspector").props["aria-pressed"]).toBe(true);
  await act(async () => { view!.unmount(); view = create(frame("generate")); });
  expect(button("Project pane").props["aria-pressed"]).toBe(true);
  expect(button("Inspector").props["aria-pressed"]).toBe(true);
  await act(async () => { view!.unmount(); view = create(frame("planner")); });
  expect(button("Inspector").props["aria-pressed"]).toBe(false);
});

it("points at something new without opening a closed pane, and clears the dot when it opens", async () => {
  stubs();
  function Finish() {
    const frame = useAppFrame();
    return <button type="button" aria-label="Take finished" onClick={() => frame.show("review")} />;
  }
  const tree = <AppFrame tool="generate" defaults={{ project: true, inspector: true }} project={<p>Cast</p>}><Workspace><CanvasHeader /><Finish /><Inspector name="Take 1" settings={<p>Shot</p>} review={<p>Score</p>} /></Workspace></AppFrame>;
  await act(async () => { view = create(tree); });
  const button = (name: string) => view!.root.findAllByType("button").find(item => item.props["aria-label"] === name)!;
  const toggle = () => view!.root.findByProps({ "data-pane-toggle": "inspector" });
  await act(async () => { button("Take finished").props.onClick(); });
  expect(view!.root.findByProps({ role: "tabpanel" }).findByType("p").children).toEqual(["Score"]);
  await act(async () => { button("Close inspector").props.onClick(); });
  await act(async () => { button("Take finished").props.onClick(); });
  expect(toggle().props["aria-pressed"]).toBe(false);
  expect(toggle().props["data-attention"]).toBe(true);
  await act(async () => { toggle().props.onClick(); });
  expect(toggle().props["data-attention"]).toBeUndefined();
});

it("keeps panes as closed sheets on a narrow screen without changing the wide-screen choice", async () => {
  const { storage } = stubs(390);
  await act(async () => { view = create(<AppFrame tool="editor" project={<p>Cast</p>}><Workspace><CanvasHeader /><Inspector name="Clip" settings={<p>Trim</p>} /></Workspace></AppFrame>); });
  const toggle = (pane: string) => view!.root.findByProps({ "data-pane-toggle": pane });
  expect(toggle("project").props["aria-pressed"]).toBe(false);
  expect(toggle("inspector").props["aria-pressed"]).toBe(false);
  // Opening one draws a sheet (a portal, checked in the browser tests); the wide-screen choice is never written here.
  expect(storage.get("riff.panes.editor")).toBeUndefined();
});

it("places the project toggle on the left of the header and the inspector on the right", async () => {
  const storage = new Map<string, string>();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("localStorage", { getItem: (key: string) => storage.get(key) ?? null, setItem: (key: string, value: string) => storage.set(key, value) });
  vi.stubGlobal("document", { querySelector: () => null });
  vi.stubGlobal("window", { innerWidth: 1440, addEventListener() {}, removeEventListener() {} });
  await act(async () => { view = create(<AppFrame tool="generate" project={<p>Cast</p>}><Workspace><CanvasHeader /><Inspector name="Take 1" settings={<p>Shot</p>} /></Workspace></AppFrame>); });
  const header = view!.root.findByProps({ className: "kit-canvas-header" });
  const project = header.findByProps({ "data-pane-toggle": "project" });
  const inspector = header.findByProps({ "data-pane-toggle": "inspector" });
  const actions = header.findByProps({ className: "kit-header-actions" });
  expect(project.props["aria-label"]).toBe("Project pane");
  expect(inspector.props["aria-label"]).toBe("Inspector");
  expect(actions.findAllByProps({ "data-pane-toggle": "project" })).toHaveLength(0);
  expect(actions.findAllByProps({ "data-pane-toggle": "inspector" })).toHaveLength(0);
  expect(header.findAllByProps({ "data-pane-toggle": "inspector" })).toHaveLength(1);
});

it("keeps a transient selection preview out of manual pane preferences", async () => {
  stubs();
  function SelectPreview() {
    const frame = useAppFrame();
    return <button type="button" aria-label="Preview selection" onClick={() => frame.update({ inspector: true, tab: "review" }, false)} />;
  }
  const frame = <AppFrame tool="library" defaults={{ inspector: true }} project={<p>Cast</p>}><Workspace><CanvasHeader /><SelectPreview /><Inspector name="Preview" /></Workspace></AppFrame>;
  await act(async () => { view = create(frame); });
  const button = (name: string) => view!.root.findAllByType("button").find(item => item.props["aria-label"] === name)!;
  await act(async () => { button("Inspector").props.onClick(); });
  await act(async () => { button("Preview selection").props.onClick(); });
  expect(button("Inspector").props["aria-pressed"]).toBe(true);
  await act(async () => { view!.unmount(); view = create(frame); });
  expect(button("Inspector").props["aria-pressed"]).toBe(false);
});
