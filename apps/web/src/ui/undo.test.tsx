import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { offerUndo, UndoToast } from "./undo";

let view: ReactTestRenderer;
const text = () => JSON.stringify(view.toJSON());
const button = (label: string) => view.root.findAll(node => node.type === "button" && (node.props["aria-label"] === label || node.children.includes(label)))[0]!;

beforeEach(async () => {
  vi.useFakeTimers();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  await act(async () => { view = create(<UndoToast />); });
});
afterEach(async () => { await act(async () => view.unmount()); vi.useRealTimers(); vi.unstubAllGlobals(); });

it("offers one Undo at a time that writes the old value back", async () => {
  const first = vi.fn();
  const second = vi.fn();
  await act(async () => { offerUndo("Rule removed.", first); });
  await act(async () => { offerUndo("Ade removed from the cast.", second); });
  expect(text()).toContain("Ade removed from the cast.");
  expect(text()).not.toContain("Rule removed.");
  await act(async () => { button("Undo").props.onClick(); });
  expect(second).toHaveBeenCalledOnce();
  expect(first).not.toHaveBeenCalled();
  expect(text()).not.toContain("removed");
});

it("goes away by itself after about eight seconds", async () => {
  await act(async () => { offerUndo("Aspect set to 9:16.", () => undefined); });
  expect(text()).toContain("Aspect set to 9:16.");
  await act(async () => { vi.advanceTimersByTime(8000); });
  expect(text()).not.toContain("Aspect set");
});
