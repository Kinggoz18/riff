import { act, create, type ReactTestInstance, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { BotCheckWidget } from "@riff/core";

/** Test addresses are built here so no literal address sits in the source. */
const DOMAIN = "@" + "example.com";

vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: vi.fn(), refresh: vi.fn() }), useSearchParams: () => new URLSearchParams() }));

type Options = { callback: (token: string) => void };
let rendered: Options[] = [];
const api = { render: vi.fn((_el: unknown, options: Options) => { rendered.push(options); return `w${rendered.length}`; }), reset: vi.fn(), remove: vi.fn() };
const posted: Array<{ url: string; body: Record<string, unknown> }> = [];
let reply: { status: number; body: unknown } = { status: 200, body: { ok: true, resendInSec: 42 } };

beforeEach(() => {
  rendered = [];
  posted.length = 0;
  reply = { status: 200, body: { ok: true, resendInSec: 42 } };
  api.render.mockClear();
  vi.stubGlobal("window", { turnstile: api, addEventListener: vi.fn(), removeEventListener: vi.fn(), sessionStorage: undefined, localStorage: undefined });
  vi.stubGlobal("document", { documentElement: {}, head: { appendChild: vi.fn() } });
  vi.stubGlobal("getComputedStyle", () => ({ colorScheme: "dark" }));
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: { body?: string }) => {
    posted.push({ url, body: init.body ? (JSON.parse(init.body) as Record<string, unknown>) : {} });
    return { ok: reply.status < 400, status: reply.status, json: async () => reply.body };
  }));
});
afterEach(() => { vi.unstubAllGlobals(); });

const check = (remembered: boolean): BotCheckWidget => ({ provider: "turnstile", siteKey: "site", action: "sign-in", remembered }) as BotCheckWidget;
const nodeMock = { createNodeMock: () => ({}) };
const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });
const text = (node: ReactTestInstance | string): string => (typeof node === "string" ? node : node.children.map(text).join(""));

async function form(widget: BotCheckWidget, opts: { news?: boolean } = {}) {
  const { SignInForm } = await import("./sign-in-form");
  let view!: ReactTestRenderer;
  await act(async () => { view = create(<SignInForm botCheck={widget} google news={opts.news ?? true} inPlace={{ next: "/generate", onSignedIn: vi.fn(), onClose: vi.fn(), titleId: "t" }} />, nodeMock); });
  await flush();
  const root = () => view.root;
  const heading = () => text(root().findByType("h2"));
  const submit = () => root().findAll((n) => n.type === "button" && n.props.type === "submit")[0]!;
  const button = (name: string) => root().findAll((n) => n.type === "button" && text(n).includes(name))[0];
  const boxes = () => root().findAll((n) => n.type === "input" && n.props.type === "checkbox");
  const lines = () => root().findAll((n) => n.type === "p").map(text);
  const click = async (name: string) => { await act(async () => { button(name)!.props.onClick(); }); await flush(); };
  const tick = async (name: "terms" | "news") => { await act(async () => { boxes().find((b) => b.props.name === name)!.props.onChange({ target: { checked: true } }); }); };
  const type = async (id: string, value: string) => { await act(async () => { root().find((n) => n.type === "input" && n.props.id === id).props.onChange({ target: { value } }); }); };
  const send = async () => { await act(async () => { root().findAll((n) => n.type === "form" && typeof n.props.onSubmit === "function")[0]!.props.onSubmit({ preventDefault: () => {} }); }); await flush(); };
  return { heading, submit, button, boxes, lines, click, tick, type, send };
}

describe("Sign in and Create an account", () => {
  it("signs in with no boxes to tick, and links to Create an account", async () => {
    const f = await form(check(true));
    expect(f.heading()).toBe("Sign in to Riff");
    expect(f.boxes()).toHaveLength(0);
    expect(f.button("Continue with Google")!.props.disabled).toBe(false);
    expect(f.submit().props.disabled).toBe(false);
    expect(f.button("Use a password instead")).toBeDefined();
    expect(f.button("Create an account")).toBeDefined();
  });

  it("locks Google and the email code until the Terms box is ticked, saying why; news stays off unless ticked", async () => {
    const f = await form(check(true));
    await f.click("Create an account");
    expect(f.heading()).toBe("Create your Riff account");
    const [news, terms] = f.boxes(); // News and offers first, the Terms last, right above the action
    expect(terms!.props.checked).toBe(false);
    expect(news!.props.checked).toBe(false);
    expect(f.button("Continue with Google")!.props.disabled).toBe(true);
    expect(f.submit().props.disabled).toBe(true);
    expect(f.lines()).toContain("Agree to the Terms and Privacy Policy to continue.");
    expect(f.button("Use a password instead")).toBeUndefined();
    await f.tick("terms");
    expect(f.button("Continue with Google")!.props.disabled).toBe(false);
    expect(f.submit().props.disabled).toBe(false);
    expect(f.lines()).not.toContain("Agree to the Terms and Privacy Policy to continue.");
    expect(f.button("Sign in")).toBeDefined();
  });

  it("leaves the news box out where this build sends no news", async () => {
    const f = await form(check(true), { news: false });
    await f.click("Create an account");
    expect(f.boxes()).toHaveLength(1);
  });

  it("carries the Terms and the news choice into the code sign-in that makes the account", async () => {
    const f = await form(check(true));
    await f.click("Create an account");
    await f.tick("terms");
    await f.tick("news");
    await f.type("email", `ada${DOMAIN}`);
    await f.send();
    expect(posted[0]).toMatchObject({ url: "/api/account/code", body: { email: `ada${DOMAIN}`, purpose: "sign-in" } });
    expect(f.heading()).toBe("Check your email");
    expect(f.submit().children.map(text).join("")).toBe("Create account");
    await f.type("code", "123456");
    reply = { status: 200, body: { status: "signed-in" } };
    await f.send();
    expect(posted[1]).toEqual({ url: "/api/account/sign-in", body: { email: `ada${DOMAIN}`, code: "123456", terms: true, news: true } });
  });

  it("counts down to the next code from the server's wait, and says to check spam", async () => {
    const f = await form(check(true));
    await f.type("email", `ada${DOMAIN}`);
    await f.send();
    expect(f.lines()).toContain("Not there? Check your spam folder.");
    const resend = f.button("Send a new code")!;
    expect(text(resend)).toBe("Send a new code in 0:42");
    expect(resend.props.disabled).toBe(true);
  });

  it("asks a code sign-in with no account to agree to the Terms, then makes it with the same code", async () => {
    const f = await form(check(true));
    await f.type("email", `new${DOMAIN}`);
    await f.send();
    await f.type("code", "654321");
    reply = { status: 200, body: { status: "new-account" } };
    await f.send();
    expect(f.heading()).toBe("Create your Riff account");
    expect(f.submit().props.disabled).toBe(true);
    await f.tick("terms");
    reply = { status: 200, body: { status: "signed-in" } };
    await f.send();
    expect(posted.at(-1)).toEqual({ url: "/api/account/sign-in", body: { email: `new${DOMAIN}`, code: "654321", terms: true, news: false } });
  });
});

describe("Forgot password", () => {
  it("has its own step whose Email me a code waits for the bot check, then says a code comes only for an account", async () => {
    const f = await form(check(false));
    await f.click("Use a password instead");
    await f.click("Forgot password?");
    expect(f.heading()).toBe("Reset your password");
    expect(f.submit().props.disabled).toBe(true);
    expect(f.lines().join(" ")).toContain("Checking you");
    await act(async () => { rendered[0]!.callback("token-1"); });
    expect(f.submit().props.disabled).toBe(false);
    await f.type("email", `ada${DOMAIN}`);
    await f.send();
    expect(posted[0]).toEqual({ url: "/api/account/code", body: { email: `ada${DOMAIN}`, purpose: "reset", check: "token-1" } });
    expect(f.heading()).toBe("Set a new password");
    expect(f.lines()).toContain(`If ada${DOMAIN} has a Riff account, a code is on its way. It works for 10 minutes.`);
    expect(f.lines()).toContain("Not there? Check your spam folder.");
  });

  it("locks the resend for as long as the server says when it refuses one", async () => {
    reply = { status: 200, body: { ok: true, resendInSec: 1 } };
    const f = await form(check(true));
    await f.type("email", `ada${DOMAIN}`);
    await f.send();
    await act(async () => { await new Promise((r) => setTimeout(r, 1_100)); });
    expect(text(f.button("Send a new code")!)).toBe("Send a new code");
    reply = { status: 429, body: { message: "A code was sent less than a minute ago.", hint: "Check your inbox.", retryAfterSec: 75 } };
    await act(async () => { f.button("Send a new code")!.props.onClick(); });
    await flush();
    expect(text(f.button("Send a new code")!)).toBe("Send a new code in 1:15");
    expect(f.button("Send a new code")!.props.disabled).toBe(true);
  });
});
