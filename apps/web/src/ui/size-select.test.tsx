import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, expect, it, vi } from "vitest";

vi.mock("./select", () => ({ LockGlyph: () => <i data-lock="" />, Select: (props: { id: string; value: string; options: Array<{ value: string; label: string }>; onChange: (value: string) => void; disabled?: boolean }) => <select id={props.id} value={props.value} disabled={props.disabled} onChange={event => props.onChange((event as unknown as { target: { value: string } }).target.value)}>{props.options.map(row => <option key={row.value} value={row.value}>{row.label}</option>)}</select> }));
vi.mock("./fields", () => ({ FieldLabel: ({ htmlFor, children }: { htmlFor: string; children: string }) => <label htmlFor={htmlFor}>{children}</label> }));
import { defaultSizeTier } from "@riff/core";
import { SizeSelect, fittedSize } from "./size-select";

let renderer: ReactTestRenderer | null = null;
afterEach(() => { act(() => renderer?.unmount()); renderer = null; });
const render = (node: React.ReactElement) => { act(() => { renderer = create(node); }); return renderer!; };
const options = (r: ReactTestRenderer) => r.root.findAllByType("option").map(node => node.props.children as string);

it("lists the sizes a picture model offers, with its full HD size chosen when none is", () => {
  const sizes = ["1K", "2K", "4K"];
  const value = fittedSize(sizes, undefined, defaultSizeTier(sizes)!);
  const changed: string[] = [];
  const r = render(<SizeSelect id="s" label="Size" sizes={sizes} value={value} onChange={next => changed.push(next)} />);
  expect(options(r)).toEqual(["1K", "2K", "4K"]);
  expect(r.root.findByType("select").props.value).toBe("2K");
  act(() => r.root.findByType("select").props.onChange({ target: { value: "4K" } }));
  expect(changed).toEqual(["4K"]);
});

it("keeps a choice the model lists and falls back to the default for one it does not", () => {
  expect(fittedSize(["1K", "2K", "4K"], "4K", "2K")).toBe("4K");
  expect(fittedSize(["2K", "4K"], "1K", "2K")).toBe("2K");
  expect(fittedSize([], "1K", "model default")).toBe("model default");
});

it("names a saved size the model does not list instead of swapping it, and says when the model sets its own", () => {
  const saved = render(<SizeSelect id="s" label="Native resolution" sizes={["2K", "4K"]} value="1K" onChange={() => undefined} />);
  expect(options(saved)).toEqual(["Saved 1K · unavailable", "2K", "4K"]);
  act(() => saved.unmount()); renderer = null;
  const none = render(<SizeSelect id="s" label="Size" sizes={[]} value="model default" onChange={() => undefined} />);
  expect(none.root.findAllByType("select")).toHaveLength(0);
  expect(none.root.findByProps({ "data-size-select": "model" }).children.join("")).toBe("Size · Model default");
});

it("marks the sizes past the free one as needing credit while the picture would be free", () => {
  const sizes = ["1K", "2K", "4K"];
  const r = render(<SizeSelect id="s" label="Size" sizes={sizes} value="2K" onChange={() => undefined} free={{ upTo: "2K", locked: true }} />);
  expect(options(r)).toEqual(["1K", "2K", "4K · needs credit"]);
  const line = r.root.findByProps({ "data-free-size": "" });
  const text = (node: unknown): string => typeof node === "string" ? node : (node as { children?: unknown[] }).children?.map(text).join("") ?? "";
  expect(text(line)).toBe("Free at 2K ·  larger sizes need credit · Add credit");
  act(() => r.unmount()); renderer = null;
  // With credit of one's own, the larger sizes are paid from it: no lock, no link.
  const paid = render(<SizeSelect id="s" label="Size" sizes={sizes} value="4K" onChange={() => undefined} free={{ upTo: "2K", locked: false }} />);
  expect(text(paid.root.findByProps({ "data-free-size": "" }))).toBe("Free at 2K ·  larger sizes use credit");
});

it("shows a model's sizes in plain words, never the values sent, and words the free size the same way", () => {
  const sizes = ["720p", "1080p", "1440p", "2160p"];
  const labels = { "720p": "HD", "1080p": "Full HD", "1440p": "2K", "2160p": "4K" };
  const r = render(<SizeSelect id="s" label="Size" sizes={sizes} labels={labels} value={fittedSize(sizes, "square_hd", defaultSizeTier(sizes)!)} onChange={() => undefined} free={{ upTo: "1080p", locked: true }} />);
  expect(options(r)).toEqual(["HD", "Full HD", "2K · needs credit", "4K · needs credit"]);
  expect(r.root.findByType("select").props.value).toBe("1080p");
  const text = (node: unknown): string => typeof node === "string" ? node : (node as { children?: unknown[] }).children?.map(text).join("") ?? "";
  expect(text(r.root.findByProps({ "data-free-size": "" }))).toBe("Free at Full HD ·  larger sizes need credit · Add credit");
});
