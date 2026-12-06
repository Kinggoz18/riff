import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, expect, it, vi } from "vitest";
import { emptyMemory } from "@riff/core";
import { useProject } from "./use-project";

let view: ReactTestRenderer | undefined;
afterEach(async () => { if (view) await act(async () => view!.unmount()); view = undefined; vi.unstubAllGlobals(); });

it("shares one read between consumers, publishes saves, and reloads a stale revision", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("window", { addEventListener() {}, removeEventListener() {} });
  vi.stubGlobal("sessionStorage", { getItem: () => null });
  let memory = emptyMemory();
  let gets = 0;
  const revisions: number[] = [];
  const project = () => ({ id: "prj_hook", title: "A short", world: { logline: "", story: "", scene: null, format: null, shots: [], memory } });
  vi.stubGlobal("fetch", vi.fn(async (_url: string, options?: RequestInit) => {
    if (options?.method !== "PUT") { gets += 1; return Response.json({ project: project() }); }
    const body = JSON.parse(String(options.body));
    revisions.push(body.revision);
    if (body.revision !== memory.revision) return Response.json({}, { status: 409 });
    memory = { ...memory, ...body, revision: memory.revision + 1 };
    return Response.json({ memory });
  }));
  function Consumer() {
    const context = useProject("prj_hook");
    return <button onClick={() => context.save({ rules: [] })}>{context.revision}:{context.note ?? "ready"}</button>;
  }
  await act(async () => { view = create(<><Consumer /><Consumer /></>); });
  expect(gets).toBe(1);
  await act(async () => { await view!.root.findAllByType("button")[0]!.props.onClick(); });
  expect(view!.root.findAllByType("button").map(button => button.children.join(""))).toEqual(["1:ready", "1:ready"]);
  memory = { ...memory, revision: 2 };
  await act(async () => { await view!.root.findAllByType("button")[1]!.props.onClick(); });
  expect(revisions).toEqual([0, 1]);
  expect(gets).toBe(2);
  expect(view!.root.findAllByType("button")[0]!.children.join("")).toContain("2:This project changed in another tab.");
});
