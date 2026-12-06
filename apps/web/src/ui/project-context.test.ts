import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createProject, deleteProject, onProjectChange, registerProjectSave, selectProject, type ProjectChange } from "./project-context";

let store: Map<string, string>;
let posted: Array<Record<string, unknown>>;
let changes: ProjectChange[];
let stop: () => void;

beforeEach(() => {
  store = new Map([["riff.project", "prj_a"]]);
  posted = [];
  changes = [];
  const target = new EventTarget();
  vi.stubGlobal("window", { addEventListener: target.addEventListener.bind(target), removeEventListener: target.removeEventListener.bind(target), dispatchEvent: target.dispatchEvent.bind(target) });
  vi.stubGlobal("sessionStorage", { getItem: (key: string) => store.get(key) ?? null, setItem: (key: string, value: string) => store.set(key, value), removeItem: (key: string) => store.delete(key) });
  vi.stubGlobal("fetch", vi.fn(async (_url: string, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
    posted.push(body);
    if (body.action === "create-project") return Response.json({ id: "prj_new", title: "Untitled 2" });
    if (body.action === "delete-project") return Response.json({ ok: true, nextId: "prj_next" });
    if (body.action === "select-project") return body.projectId === "prj_gone" ? Response.json({ message: "Not found" }, { status: 400 }) : Response.json({ id: body.projectId });
    return Response.json({});
  }));
  stop = onProjectChange(change => changes.push(change));
});
afterEach(() => { stop(); vi.unstubAllGlobals(); });

it("runs one change step: saves first, points the tab, then tells every tool once", async () => {
  const order: string[] = [];
  const unregister = registerProjectSave(async () => { order.push("saved"); return true; });
  expect(await selectProject("prj_b")).toBe(true);
  unregister();
  expect(order).toEqual(["saved"]);
  expect(posted).toEqual([{ action: "select-project", projectId: "prj_b" }]);
  expect(store.get("riff.project")).toBe("prj_b");
  expect(changes).toEqual([{ kind: "switch", from: "prj_a", to: "prj_b" }]);
});

it("does nothing when the project shown is picked again", async () => {
  expect(await selectProject("prj_a")).toBe(true);
  expect(posted).toEqual([]);
  expect(changes).toEqual([]);
});

it("stops when pending edits cannot be saved, or the server refuses", async () => {
  const unregister = registerProjectSave(async () => false);
  expect(await selectProject("prj_b")).toBe(false);
  unregister();
  expect(await selectProject("prj_gone")).toBe(false);
  expect(store.get("riff.project")).toBe("prj_a");
  expect(changes).toEqual([]);
});

it("moves to the project the server names after New and Delete", async () => {
  expect(await createProject()).toBe("prj_new");
  expect(await deleteProject("prj_new")).toBe("prj_next");
  expect(changes).toEqual([{ kind: "new", from: "prj_a", to: "prj_new" }, { kind: "delete", from: "prj_new", to: "prj_next" }]);
  expect(store.get("riff.project")).toBe("prj_next");
});
