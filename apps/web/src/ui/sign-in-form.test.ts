import { describe, expect, it } from "vitest";
import { forgetThisBrowser, nextPath } from "./sign-in-form";

function memoryStorage(entries: Record<string, string>): Storage {
  const map = new Map(Object.entries(entries));
  const store = {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => void map.set(k, v),
    removeItem: (k: string) => void map.delete(k),
    clear: () => map.clear(),
    key: (i: number) => [...map.keys()][i] ?? null,
    get length() { return map.size; },
  };
  return new Proxy(store, { ownKeys: () => [...map.keys()], getOwnPropertyDescriptor: (_t, k) => (map.has(String(k)) ? { enumerable: true, configurable: true, value: map.get(String(k)) } : undefined) }) as unknown as Storage;
}

describe("the sign-in page", () => {
  it("forgets what the previous person left in this browser, and nothing else", () => {
    const session = memoryStorage({ "riff.generate.form": "{\"prompt\":\"a boat\"}", "riff.project": "prj_1", "other.app": "keep" });
    const local = memoryStorage({ "riff.panes.editor": "{}", theme: "keep" });
    forgetThisBrowser([session, local]);
    expect(Object.keys(session)).toEqual(["other.app"]);
    expect(Object.keys(local)).toEqual(["theme"]);
  });

  it("goes on only to a page of this app", () => {
    expect(nextPath("/library?tab=clips")).toBe("/library?tab=clips");
    expect(nextPath("/settings/plan?view=plans&plan=pro&billing=year")).toBe("/settings/plan?view=plans&plan=pro&billing=year");
    expect(nextPath(new URLSearchParams("next=%2Fsettings%2Fplan%3Fview%3Dplans%26plan%3Dpro%26billing%3Dyear").get("next"))).toBe("/settings/plan?view=plans&plan=pro&billing=year");
    for (const bad of [null, "https://evil.test", "//evil.test", "/\\evil.test", "/sign-in?next=/x"]) expect(nextPath(bad)).toBe("/");
  });
});
