import { act, create } from "react-test-renderer";
import { expect, it, vi } from "vitest";

vi.mock("@/ui/use-estimate", () => ({ useEstimate: () => null }));
vi.mock("@/ui/price-line", () => ({ PriceLine: () => null }));
import { QaBlock, type QaView } from "./qa-block";

const base: QaView = { status: "pass", identity: 86, style: 80, motion: 40, take: 1, maxReshoots: 2, floor: 70, autoReshoot: false, progress: null };
function text(qa: QaView): string {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  let view!: ReturnType<typeof create>;
  act(() => {
    view = create(<QaBlock qa={qa} />);
  });
  return JSON.stringify(view.toJSON());
}

it("warns about weak motion on a passing video take", () => {
  expect(text({ ...base, motionWarning: true })).toContain("data-motion-warning");
  expect(text(base)).not.toContain("data-motion-warning");
});

it("names motion in the why line when it fails the floor", () => {
  const out = text({ ...base, status: "fail", motionWarning: true });
  expect(out).toContain('"Motion 40, under 70."');
  expect(out).not.toContain("data-motion-warning");
});

it("scores a take with no pictures on movement and says why identity and style are missing", () => {
  const out = text({ ...base, identity: null, style: null, motion: 80 });
  expect(out).toContain("No cast or style pictures");
  expect(out).toContain("Ready");
  expect(out).not.toContain("Identity");
  const failed = text({ ...base, identity: null, style: null, motion: 40, status: "fail" });
  expect(failed).toContain("Movement scored ");
});

it("shows what the free checks found, or that they found nothing", () => {
  const found = text({ ...base, sawClip: true, measures: { lines: ["Stands still for the last 1.5 s."], motion: "Steady movement" } });
  expect(found).toContain("Stands still for the last 1.5 s.");
  expect(found).toContain("Watched the whole clip.");
  expect(text({ ...base, measures: { lines: [], motion: "Gentle movement" } })).toContain("No dead time, blank frames or stray cuts.");
  expect(text({ ...base, measures: { error: "The take could not be measured on this computer." } })).toContain("could not be measured");
});

it("says which decision is being saved and holds the others", () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  let view!: ReturnType<typeof create>;
  act(() => { view = create(<QaBlock qa={{ ...base, status: "fail" }} onKeep={() => undefined} onReshoot={() => undefined} busy="keep" />); });
  const buttons = view.root.findAllByType("button");
  const keep = buttons.find(button => JSON.stringify(button.props.children) === '"Keeping…"');
  expect(keep?.props.disabled).toBe(true);
  expect(buttons.every(button => button.props.disabled === true)).toBe(true);
  act(() => { view.update(<QaBlock qa={{ ...base, status: "held" }} onUse={() => undefined} busy="hd" />); });
  const use = view.root.findAllByType("button")[0]!;
  expect(use.props.children).toBe("Use this take");
  expect(use.props.disabled).toBe(true);
});
