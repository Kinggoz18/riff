import { act, create, type ReactTestInstance, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { BotCheckWidget } from "@riff/core";

vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: vi.fn(), refresh: vi.fn() }), useSearchParams: () => new URLSearchParams() }));

type Options = { callback: (token: string) => void; "error-callback": () => boolean; "expired-callback": () => void };
let rendered: Options[] = [];
const api = { render: vi.fn((_el: unknown, options: Options) => { rendered.push(options); return `w${rendered.length}`; }), reset: vi.fn(), remove: vi.fn() };

beforeEach(() => {
  rendered = [];
  api.render.mockClear();
  vi.stubGlobal("window", { turnstile: api, addEventListener: vi.fn(), removeEventListener: vi.fn(), sessionStorage: undefined, localStorage: undefined });
  vi.stubGlobal("document", { documentElement: {}, head: { appendChild: vi.fn() } });
  vi.stubGlobal("getComputedStyle", () => ({ colorScheme: "dark" }));
});
afterEach(() => { vi.unstubAllGlobals(); });

const check = (remembered: boolean): BotCheckWidget => ({ provider: "turnstile", siteKey: "site", action: "sign-in", remembered }) as BotCheckWidget;
const nodeMock = { createNodeMock: () => ({}) };
const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });

describe("the bot check's state", () => {
  async function probe(widget: BotCheckWidget | null) {
    const { useBotCheck } = await import("./bot-check");
    let bot!: ReturnType<typeof useBotCheck>;
    function Probe() { bot = useBotCheck(widget); return <div ref={bot.box} />; }
    await act(async () => { create(<Probe />, nodeMock); });
    await flush();
    return () => bot;
  }

  it("waits until Cloudflare hands back a token, is ready with it, and waits again once it is used", async () => {
    const bot = await probe(check(false));
    expect(bot().status).toBe("waiting");
    await act(async () => { rendered[0]!.callback("token-1"); });
    expect(bot().status).toBe("ready");
    let token: string | null = null;
    await act(async () => { token = await bot().token(); });
    expect(token).toBe("token-1");
    expect(bot().status).toBe("waiting");
  });

  it("says when the check failed, and runs it again on Try again", async () => {
    const bot = await probe(check(false));
    await act(async () => { rendered[0]!["error-callback"](); });
    expect(bot().status).toBe("failed");
    await act(async () => { bot().retry(); });
    await flush();
    expect(bot().status).toBe("waiting");
    expect(api.render).toHaveBeenCalledTimes(2);
  });

  it("is ready at once with a remembered pass, or where there is no check, and never loads Cloudflare", async () => {
    expect((await probe(check(true)))().status).toBe("ready");
    expect((await probe(null))().status).toBe("ready");
    expect(api.render).not.toHaveBeenCalled();
  });
});

describe("Email me a code", () => {
  async function form(widget: BotCheckWidget) {
    const { SignInForm } = await import("./sign-in-form");
    let view!: ReactTestRenderer;
    await act(async () => { view = create(<SignInForm botCheck={widget} google inPlace={{ next: "/generate", onSignedIn: vi.fn(), onClose: vi.fn(), titleId: "t" }} />, nodeMock); });
    await flush();
    const button = () => view.root.findAll((node) => node.type === "button" && node.props.type === "submit")[0]!;
    const text = (node: ReactTestInstance): string => node.children.map((child) => (typeof child === "string" ? child : text(child))).join("");
    const google = () => view.root.findAll((node) => node.type === "button" && text(node).includes("Continue with Google"))[0]!;
    const line = () => view.root.findAll((node) => node.type === "p" && node.props.role === "status").map(text);
    return { button, google, line };
  }

  it("stays locked, saying so, until the check hands back a token; Continue with Google never waits", async () => {
    const { button, google, line } = await form(check(false));
    expect(button().props.disabled).toBe(true);
    expect(line().join(" ")).toContain("Checking you");
    expect(google().props.disabled).toBe(false);
    await act(async () => { rendered[0]!.callback("token-1"); });
    expect(button().props.disabled).toBe(false);
    expect(line()).toEqual([]);
  });

  it("is ready at once for a browser with a remembered pass", async () => {
    const { button, line } = await form(check(true));
    expect(button().props.disabled).toBe(false);
    expect(line()).toEqual([]);
  });
});
