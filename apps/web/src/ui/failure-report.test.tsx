import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { FailureReport as Report } from "@riff/core";

const state = vi.hoisted(() => ({ support: "public" as "public" | "inbox" }));
vi.mock("@/brand", () => ({ deployment: state }));
const engagement = vi.hoisted(() => ({ view: null as null | { questions: Array<{ key: string; jobId: string | null }> }, answers: [] as unknown[], asked: [] as unknown[] }));
vi.mock("./engagement/use-engagement", () => ({
  useEngagement: () => engagement.view,
  markAsked: (key: string, jobId: string | null) => engagement.asked.push([key, jobId]),
  answer: async (input: unknown) => { engagement.answers.push(input); return true; },
}));

import { FailureReport } from "./failure-report";

const REPORT = (prompt: boolean): Report => ({
  jobId: "job_1", tool: "Create", kind: "image", model: "fake-image", error: { code: "provider_rejected", message: "The model could not make this still." },
  settings: { aspectRatio: "16:9" }, at: "2026-12-08T00:00:00.000Z", ...(prompt ? { prompt: "A fox", inputs: [] } : {}),
});
let view: ReactTestRenderer | undefined;
let calls: { url: string; method: string; body: unknown }[] = [];

beforeEach(() => {
  calls = [];
  engagement.view = null;
  engagement.answers = [];
  engagement.asked = [];
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    calls.push({ url, method: init?.method ?? "GET", body: init?.body ? JSON.parse(String(init.body)) : null });
    const data = (init?.method ?? "GET") === "GET" ? { report: REPORT(url.includes("prompt=1")) } : { status: "sent", ref: "RIFF-1001" };
    return new Response(JSON.stringify(data), { status: 200, headers: { "content-type": "application/json" } });
  }));
});
afterEach(async () => { if (view) await act(async () => view!.unmount()); view = undefined; vi.unstubAllGlobals(); });

const text = () => JSON.stringify(view!.toJSON());
const buttons = () => view!.root.findAllByType("button");
const type = async (value: string) => { await act(async () => { view!.root.findByProps({ placeholder: "Optional" }).props.onChange({ target: { value } }); }); };
const tick = async () => { await act(async () => { view!.root.findByProps({ type: "checkbox" }).props.onChange({ target: { checked: true } }); }); };

it("online, is one box with one send: the question, their words, the tick and Send to Riff", async () => {
  state.support = "inbox";
  await act(async () => { view = create(<FailureReport jobId="job_1" />); });
  expect(text()).toContain("Tell us what you were trying to make.");
  expect(buttons().map((b) => b.props.children)).toEqual(["Send to Riff"]);
  expect(view!.root.findAllByType("form")).toHaveLength(1);
  expect(calls).toEqual([]);
});

it("online, sends the job with their words, without the prompt unless ticked, and thanks them in place", async () => {
  state.support = "inbox";
  await act(async () => { view = create(<FailureReport jobId="job_1" />); });
  await type("  A fox for the opening shot ");
  await act(async () => { view!.root.findByType("form").props.onSubmit({ preventDefault() {} }); });
  expect(calls).toEqual([{ url: "/api/support/failure/job_1", method: "POST", body: { includePrompt: false, note: "A fox for the opening shot" } }]);
  expect(text()).toContain("Sent. Thank you.");
  expect(view!.root.findAllByType("form")).toHaveLength(0);
});

it("online, sends the prompt when ticked, and nothing of theirs but the job when the field is empty", async () => {
  state.support = "inbox";
  await act(async () => { view = create(<FailureReport jobId="job_1" />); });
  await tick();
  await act(async () => { view!.root.findByType("form").props.onSubmit({ preventDefault() {} }); });
  expect(calls[0]!.body).toEqual({ includePrompt: true, note: null });
});

it("answers the failed-job question with the same words when it is waiting, so it is not asked again", async () => {
  state.support = "inbox";
  engagement.view = { questions: [{ key: "failed-job", jobId: "job_1" }] };
  await act(async () => { view = create(<FailureReport jobId="job_1" />); });
  expect(engagement.asked).toEqual([["failed-job", "job_1"]]);
  await type("A fox");
  await act(async () => { view!.root.findByType("form").props.onSubmit({ preventDefault() {} }); });
  expect(engagement.answers).toEqual([{ key: "failed-job", jobId: "job_1", text: "A fox" }]);
});

it("in the free app, sends nothing: the same box opens a filled-in GitHub issue with their words, or copies the report", async () => {
  state.support = "public";
  const writeText = vi.fn(async () => {});
  vi.stubGlobal("navigator", { clipboard: { writeText } });
  await act(async () => { view = create(<FailureReport jobId="job_1" />); });
  expect(text()).not.toContain("Send to Riff");
  await type("A fox");
  const link = view!.root.findByType("a");
  const url = new URL(link.props.href as string);
  expect(`${url.origin}${url.pathname}`).toBe("https://github.com/Kinggoz18/riff/issues/new");
  expect(url.searchParams.get("body")).toContain("What I was trying to make:\nA fox");
  expect(url.searchParams.get("body")).not.toContain("Prompt:");
  expect(link.props.target).toBe("_blank");
  expect(link.props.rel).toBe("noopener noreferrer");
  await act(async () => { buttons().find((b) => b.props.children === "Copy report")!.props.onClick(); });
  expect(writeText).toHaveBeenCalledWith(expect.stringContaining("Job: job_1"));
  expect(text()).toContain("Copied");
  expect(calls.every((c) => c.method === "GET")).toBe(true);
});

it("in the free app, reads the report with the prompt only once the box is ticked", async () => {
  state.support = "public";
  await act(async () => { view = create(<FailureReport jobId="job_1" />); });
  expect(calls.at(-1)!.url).toBe("/api/support/failure/job_1");
  await tick();
  expect(calls.at(-1)!.url).toBe("/api/support/failure/job_1?prompt=1");
  expect(new URL(view!.root.findByType("a").props.href as string).searchParams.get("body")).toContain("Prompt:\nA fox");
});

it("folded, waits behind one Tell us what happened button that opens the same box, and still thanks in place", async () => {
  state.support = "inbox";
  await act(async () => { view = create(<FailureReport jobId="job_1" fold />, { createNodeMock: () => ({ scrollIntoView() {}, querySelector: () => null }) }); });
  const opener = () => view!.root.findByProps({ className: "btn-quiet min-h-11 failure-report-open" });
  expect(opener().props.children).toBe("Tell us what happened");
  expect(opener().props["aria-expanded"]).toBe(false);
  // The box is there for a tall stage (CSS hides it on a short one until it is opened), and the button names it.
  expect(opener().props["aria-controls"]).toBe(view!.root.findByType("form").props.id);
  await act(async () => { opener().props.onClick(); });
  expect(opener().props["aria-expanded"]).toBe(true);
  expect(view!.root.findByProps({ className: "failure-report-fold" }).props["data-open"]).toBe(true);
  await type("A fox");
  await act(async () => { view!.root.findByType("form").props.onSubmit({ preventDefault() {} }); });
  expect(text()).toContain("Sent. Thank you.");
  expect(text()).not.toContain("Tell us what happened");
});

it("unfolded elsewhere (Recast, Usage, the Editor's sheet), shows the box with no extra button", async () => {
  state.support = "inbox";
  await act(async () => { view = create(<FailureReport jobId="job_1" />); });
  expect(text()).not.toContain("Tell us what happened");
});
