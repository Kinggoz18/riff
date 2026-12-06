import { act, create, type ReactTestInstance, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { ReferenceUse } from "@riff/core";
vi.mock("../dialog", () => ({ Dialog: ({ children }: { children: import("react").ReactNode }) => <div>{children}</div> }));
vi.mock("next/link", () => ({ default: "a" }));
vi.mock("@/ui/select", () => ({ Select: () => null }));
vi.mock("@/settings/fetch-pages", () => ({ fetchAllPages: async () => ({ ok: true, items: [] }) }));
vi.mock("@/settings/api", () => ({ getJson: async () => ({ ok: true, data: { items: [], nextCursor: null } }) }));
import { Picker } from "./picker";
let view: ReactTestRenderer;
const apply = vi.fn(); const close = vi.fn();
function text(node: ReactTestInstance): string { return node.children.map(child => typeof child === "string" ? child : text(child)).join(""); }
function button(label: string) { return view.root.findAllByType("button").find(node => text(node) === label)!; }
async function click(label: string) { const node = button(label); expect(node).toBeTruthy(); expect(node.props.disabled).not.toBe(true); await act(async () => { node.props.onClick(); }); }
async function mount(cap = 3, initial: ReferenceUse[] = []) { await act(async () => { view = create(<Picker open modelCap={cap} initial={initial} onUse={apply} onClose={close} />); }); await click("Uploads"); }
async function upload(files: File[]) { await act(async () => { view.root.findByProps({ type: "file" }).props.onChange({ target: { files, value: "" } }); }); }
const image = (name = "picture.png") => new File(["picture"], name, { type: "image/png", lastModified: 1 });
beforeEach(() => { vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true); vi.stubGlobal("window", { addEventListener: vi.fn(), removeEventListener: vi.fn() }); apply.mockReset(); close.mockReset(); vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ assetId: "asset-a" }))); });
afterEach(async () => { if (view) await act(async () => view.unmount()); vi.unstubAllGlobals(); });

it("shows pending upload, blocks apply, then selects the uploaded image", async () => {
  let done!: (response: Response) => void;
  vi.mocked(fetch).mockImplementation(() => new Promise(resolve => { done = resolve; }));
  await mount(); await upload([image()]);
  expect(text(view.root)).toContain("Uploading 1 of 1");
  expect(button("Use 0").props.disabled).toBe(true);
  await act(async () => { done(Response.json({ assetId: "asset-a" })); });
  expect(button("Use 1").props.disabled).toBe(false);
  await click("Use 1");
  expect(apply).toHaveBeenCalledWith([expect.objectContaining({ source: { type: "asset", id: "asset-a" } })]);
});
it("uses a single file and replaces the selection for one-image models", async () => {
  await mount(1, [{ source: { type: "asset", id: "old" }, role: "identity", strength: 1 }]);
  expect(view.root.findByProps({ type: "file" }).props.multiple).toBe(false);
  await upload([image()]); await click("Use 1");
  expect(apply.mock.calls[0]![0]).toEqual([expect.objectContaining({ source: { type: "asset", id: "asset-a" } })]);
});
it("removes uploads, allows clearing attached references, and keeps cancel free", async () => {
  await mount(1, [{ source: { type: "asset", id: "old" }, role: "identity", strength: 1 }]);
  const remove = view.root.findByProps({ "aria-label": "Remove selected Upload" });
  await act(async () => { remove.props.onClick(); });
  await click("Use 0"); expect(apply).toHaveBeenCalledWith([]);
  apply.mockClear(); await click("Cancel"); expect(apply).not.toHaveBeenCalled(); expect(close).toHaveBeenCalled();
});
it("deduplicates repeated files and rejects over-limit batches before HTTP", async () => {
  await mount(2); const file = image(); await upload([file, file]);
  expect(fetch).toHaveBeenCalledTimes(1); expect(button("Use 1")).toBeTruthy();
  await upload([file]); expect(fetch).toHaveBeenCalledTimes(1);
  await upload([image("b.png"), image("c.png")]); expect(fetch).toHaveBeenCalledTimes(1);
  expect(text(view.root)).toContain("Choose one image");
});
it("recovers from transport failure with no selected phantom image", async () => {
  vi.mocked(fetch).mockRejectedValue(new TypeError("offline"));
  await mount(); await upload([image()]);
  expect(text(view.root)).toContain("The upload failed."); expect(button("Use 0").props.disabled).toBe(true);
  expect(button("Add images").props.disabled).toBe(false);
});
it("aborts a pending upload when the dialog unmounts", async () => {
  let signal: AbortSignal | undefined;
  vi.mocked(fetch).mockImplementation((_url, init) => { signal = init?.signal as AbortSignal; return new Promise((_resolve, reject) => signal!.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")))); });
  await mount(); await upload([image()]);
  await act(async () => view.unmount()); expect(signal!.aborted).toBe(true); expect(apply).not.toHaveBeenCalled();
});
