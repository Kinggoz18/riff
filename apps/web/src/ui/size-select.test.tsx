import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, expect, it, vi } from "vitest";

vi.mock("./select", () => ({ Select: (props: { id: string; value: string; options: Array<{ value: string; label: string }>; onChange: (value: string) => void; disabled?: boolean }) => <select id={props.id} value={props.value} disabled={props.disabled} onChange={event => props.onChange((event as unknown as { target: { value: string } }).target.value)}>{props.options.map(row => <option key={row.value} value={row.value}>{row.label}</option>)}</select> }));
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
