import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, expect, it, vi } from "vitest";
import { lazyModule } from "./lazy-module";

let view: ReactTestRenderer | undefined;
afterEach(async () => { if (view) await act(async () => view!.unmount()); view = undefined; vi.unstubAllGlobals(); });

function screen(part: ReturnType<typeof lazyModule<{ label: string }>>) {
  return function Screen({ wanted }: { wanted: boolean }) {
    const loaded = part.use(wanted);
    return <p>{loaded ? loaded.label : "without the part"}</p>;
  };
}
const text = () => view!.root.findByType("p").children.join("");

it("downloads a part only once it is wanted, and shows it at once on every later screen", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const load = vi.fn(async () => ({ label: "the part" }));
  const part = lazyModule(load);
  const Screen = screen(part);
  await act(async () => { view = create(<Screen wanted={false} />); });
  expect(load).not.toHaveBeenCalled();
  expect(text()).toBe("without the part");
  await act(async () => { view!.update(<Screen wanted />); });
  expect(load).toHaveBeenCalledTimes(1);
  expect(text()).toBe("the part");
  await act(async () => view!.unmount());
  // A screen opened after the part is here renders it on its first render, with nothing in between.
  let first: string | undefined;
  function Again() { const loaded = part.use(true); first ??= loaded?.label ?? "nothing"; return <p>{loaded?.label}</p>; }
  await act(async () => { view = create(<Again />); });
  expect(first).toBe("the part");
  expect(load).toHaveBeenCalledTimes(1);
});

it("tries a failed download again the next time the part is wanted", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const load = vi.fn<() => Promise<{ label: string }>>().mockRejectedValueOnce(new Error("offline")).mockResolvedValue({ label: "the part" });
  const part = lazyModule(load);
  const Screen = screen(part);
  await act(async () => { view = create(<Screen wanted />); });
  expect(text()).toBe("without the part");
  await act(async () => { view!.update(<Screen wanted={false} />); });
  await act(async () => { view!.update(<Screen wanted />); });
  expect(load).toHaveBeenCalledTimes(2);
  expect(text()).toBe("the part");
});
