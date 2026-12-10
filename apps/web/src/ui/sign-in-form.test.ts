import { describe, expect, it } from "vitest";
import { countdown, forgetThisBrowser, initialMode, nextPath, questionFor, SPAM_NOTE, TERMS_NEEDED } from "./sign-in-form";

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

  it("opens on Sign in, and on Create an account when a link asks or Google found no account", () => {
    expect(initialMode(new URLSearchParams(""))).toBe("sign-in");
    expect(initialMode(new URLSearchParams("next=%2Fgenerate"))).toBe("sign-in");
    expect(initialMode(new URLSearchParams("mode=create"))).toBe("create");
    expect(initialMode(new URLSearchParams("problem=google-no-account&next=%2F"))).toBe("create");
    expect(initialMode(new URLSearchParams("problem=google-expired"))).toBe("sign-in");
  });

  it("names each mode's first step, and every later step the same in both", () => {
    expect(questionFor("email", "sign-in")).toBe("Sign in to Riff");
    expect(questionFor("email", "create")).toBe("Create your Riff account");
    expect(questionFor("new-account", "create")).toBe("Create your Riff account");
    expect(questionFor("forgot", "sign-in")).toBe("Reset your password");
    for (const step of ["code", "reset", "two-step"] as const) expect(questionFor(step, "create")).toBe(questionFor(step, "sign-in"));
  });

  it("counts down to the next code in minutes and seconds", () => {
    expect(countdown(42)).toBe("0:42");
    expect(countdown(60)).toBe("1:00");
    expect(countdown(3060)).toBe("51:00");
    expect(countdown(5.2)).toBe("0:06");
    expect(countdown(0)).toBe("0:00");
    expect(countdown(-3)).toBe("0:00");
  });

  it("keeps its lines short and plain", () => {
    expect(SPAM_NOTE).toBe("Not there? Check your spam folder.");
    expect(TERMS_NEEDED).toBe("Agree to the Terms and Privacy Policy to continue.");
  });
});
