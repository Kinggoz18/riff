import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, expect, it, vi } from "vitest";
import type { ReferenceUse } from "@riff/core";

vi.mock("@/brand", () => ({ deployment: { providerNames: "shown" } }));

import { TakeSent } from "./take-inspector";
import { picturesSent } from "../pictures-sent";

const wren: ReferenceUse = { source: { type: "asset", id: "ast_wren" }, role: "identity", strength: 0.8, character: "Wren" };
const comic: ReferenceUse = { source: { type: "reference", id: "builtin-style:comic" }, role: "style", strength: 0.7 };

let view: ReactTestRenderer | undefined;
afterEach(async () => { if (view) await act(async () => view!.unmount()); view = undefined; vi.unstubAllGlobals(); });

it("lists the pictures a take sent, its style's cover included, over the ones attached", () => {
  expect(picturesSent({ payload: { references: [wren] }, result: { referenceSnapshot: { references: [wren, comic] } } })).toEqual([wren, comic]);
  expect(picturesSent({ payload: { references: [wren] }, result: null })).toEqual([wren]);
  expect(picturesSent(undefined)).toBeUndefined();
});

it("names a built-in cover as its style's picture, with its role", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  await act(async () => { view = create(<TakeSent words="A poster" prompt="A poster" references={[wren, comic]} />); });
  const textOf = (node: unknown): string => typeof node === "string" ? node : node && typeof node === "object" && "children" in node ? ((node as { children?: unknown[] }).children ?? []).map(textOf).join("") : "";
  const sent = view!.root.find((node) => node.props["aria-label"] === "Pictures sent");
  expect(sent.findAllByType("li").map((item) => textOf(item))).toEqual(["Wren · identity", "Comic style picture · style"]);
});
