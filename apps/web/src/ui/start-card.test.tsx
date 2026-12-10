import type { ReactNode } from "react";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const guest = vi.hoisted(() => ({ visitor: false, ask: vi.fn() }));
vi.mock("./guest", () => ({ useGuest: () => guest }));
// The sheet's frame (a native modal) is not what is tested here: its title, body and footer are.
vi.mock("./dialog", () => ({ Sheet: ({ title, children, footer }: { title: string; children: ReactNode; footer: ReactNode }) => <section aria-label={title}>{children}{footer}</section> }));
import { StartCard } from "./start-card";

let renderer: ReactTestRenderer | null = null;
const replaced: string[] = [];
beforeEach(() => {
  guest.visitor = false; guest.ask.mockReset(); replaced.length = 0;
  vi.stubGlobal("window", { location: { href: "http://localhost/editor?start=image-background-remover", pathname: "/editor", search: "?start=image-background-remover" }, history: { state: null, replaceState: (_: unknown, __: string, url: string) => replaced.push(url) }, dispatchEvent: vi.fn() });
});
afterEach(() => { act(() => renderer?.unmount()); renderer = null; vi.unstubAllGlobals(); });

const render = () => { act(() => { renderer = create(<StartCard />); }); return renderer!; };
const button = (r: ReactTestRenderer, text: string) => r.root.findAll(node => node.type === "button" && node.children.join("") === text)[0];

it("asks a visitor to sign in before an upload, keeping the card in the address to come back to", () => {
  guest.visitor = true;
  const r = render();
  expect(r.root.findAll(node => node.props["data-start-sign-in"] === "")).toHaveLength(1);
  act(() => button(r, "Sign in to start")!.props.onClick());
  expect(guest.ask).toHaveBeenCalledWith({ next: "/editor?start=image-background-remover" });
  // Nothing was taken out of the address, so the card is there again after sign-in.
  expect(replaced).toEqual([]);
});

it("offers the upload itself to someone signed in, and Not now takes the card out of the address", () => {
  const r = render();
  expect(button(r, "Upload a photo")).toBeTruthy();
  expect(r.root.findAll(node => node.props["data-start-sign-in"] === "")).toHaveLength(0);
  act(() => button(r, "Not now")!.props.onClick());
  expect(replaced).toEqual(["/editor"]);
  expect(r.toJSON()).toBeNull();
});

it("shows nothing for a page it does not know", () => {
  vi.stubGlobal("window", { location: { href: "http://localhost/editor?start=nope", pathname: "/editor", search: "?start=nope" }, history: { state: null, replaceState() {} } });
  expect(render().toJSON()).toBeNull();
});

it("the video background remover takes a clip and asks the Editor to open Remove background on it", () => {
  const dispatchEvent = vi.fn();
  vi.stubGlobal("CustomEvent", class { constructor(public type: string, public init: { detail: unknown }) {} });
  vi.stubGlobal("window", { location: { href: "http://localhost/editor?start=video-background-remover", pathname: "/editor", search: "?start=video-background-remover" }, history: { state: null, replaceState: (_: unknown, __: string, url: string) => replaced.push(url) }, dispatchEvent });
  const r = render();
  expect(button(r, "Upload a clip")).toBeTruthy();
  const input = r.root.findAll(node => node.type === "input")[0]!;
  expect(input.props.accept).toContain("video/mp4");
  const clip = { name: "Dancer.mp4", type: "video/mp4" };
  act(() => input.props.onChange({ target: { files: [clip] } }));
  expect(dispatchEvent).toHaveBeenCalledTimes(1);
  expect(dispatchEvent.mock.calls[0]![0].init.detail).toEqual({ files: [clip], then: "remove-background" });
  // The card leaves the address once the clip is on its way.
  expect(replaced).toEqual(["/editor"]);
});
