import { describe, expect, it } from "vitest";
import { buildFailureReport, contactLinkText, failureIssueUrl, failureReportText, isContentReportReason, MAX_CONTACT_LINK, parseContactLink, REPORT_REPOSITORY_URL } from "./support.js";
import { newId } from "./ids.js";
import type { Job } from "./types.js";

function failed(payload: Record<string, unknown>): Job {
  return {
    id: "job_1",
    ownerId: "usr_1",
    kind: "video",
    status: "failed",
    payload,
    attempts: 1,
    maxAttempts: 3,
    timeoutMs: 60_000,
    idempotencyKey: null,
    groupId: null,
    runAfter: "2026-12-08T10:00:00.000Z",
    checkpoint: null,
    progress: null,
    result: null,
    error: { code: "provider_rejected", message: "The model could not make this clip.", hint: "Try again." },
    cancelRequested: false,
    createdAt: "2026-12-08T10:00:00.000Z",
    updatedAt: "2026-12-08T10:01:00.000Z",
    startedAt: "2026-12-08T10:00:01.000Z",
    finishedAt: "2026-12-08T10:01:00.000Z",
  };
}

const payload = {
  userText: "A red fox runs through snow",
  model: "fake/video-1",
  aspect: "16:9",
  seconds: 5,
  audio: false,
  startImageAssetId: "ast_start",
  references: [{ source: { id: "ast_ref" } }],
  projectId: "prj_1",
  apiKey: "sk-test",
  outputPath: "/srv/riff/out.mp4",
  folder: "C:\\data",
  styleNote: "my own words",
  startedFrom: "create",
};

describe("a failed job's report", () => {
  it("names a plan job's tool by what it was for, so Create's Improve is never reported as the Planner's", () => {
    const plan = (payload: Record<string, unknown>) => buildFailureReport({ ...failed(payload), kind: "plan" }, { includePrompt: false }).tool;
    expect(plan({ mode: "improve", improve: { modelId: null } })).toBe("Create, Improve prompt");
    expect(plan({ mode: "improve", improve: { planner: true } })).toBe("Planner, Improve prompt");
    expect(plan({ short: "A short." })).toBe("Planner, Plan");
    expect(plan({ mode: "scene" })).toBe("Scene blocking, Layout draft");
    expect(plan({ mode: "tailor" })).toBe("Recast, Tailored direction");
  });
  it("names the screen the job was started on and the model it ran on, whatever its kind", () => {
    const improve = { op: "fix", modelId: "maker/edit-1", take: { sourceJobId: "job_0", shotId: "sht_1", projectId: "prj_1" }, startedFrom: "planner" };
    const report = buildFailureReport({ ...failed(improve), kind: "edit" }, { includePrompt: false });
    expect([report.tool, report.model]).toEqual(["Planner, Improve clip", "maker/edit-1"]);
    expect(failureReportText(report)).toContain("Tool: Planner, Improve clip (edit)");
  });
  it("carries the job, tool, model, error, plain settings and time, and nothing the person wrote unless asked", () => {
    const report = buildFailureReport(failed(payload), { includePrompt: false });
    expect(report).toEqual({
      jobId: "job_1",
      tool: "Create, Clip",
      kind: "video",
      model: "fake/video-1",
      error: { code: "provider_rejected", message: "The model could not make this clip." },
      settings: { aspect: "16:9", seconds: 5, audio: false },
      at: "2026-12-08T10:01:00.000Z",
    });
    const text = failureReportText(report);
    for (const kept of ["A red fox", "ast_start", "ast_ref", "prj_1", "sk-test", "/srv/", "C:\\", "my own words"]) expect(text).not.toContain(kept);
  });

  it("adds the prompt and the pictures it used when the person ticks the box", () => {
    const report = buildFailureReport(failed(payload), { includePrompt: true });
    expect(report.prompt).toBe("A red fox runs through snow");
    expect(report.inputs).toEqual(["ast_start", "ast_ref"]);
    expect(report.settings).not.toHaveProperty("apiKey");
    const text = failureReportText(report);
    expect(text).toContain("Prompt:\nA red fox runs through snow");
    expect(text).toContain("Inputs: ast_start, ast_ref");
  });

  it("opens a filled-in issue on the public repository for the person to look over", () => {
    const report = buildFailureReport(failed(payload), { includePrompt: false });
    const url = new URL(failureIssueUrl(report));
    expect(`${url.origin}${url.pathname}`).toBe(`${REPORT_REPOSITORY_URL}/issues/new`);
    expect(url.searchParams.get("title")).toBe("Create, Clip failed: provider_rejected");
    expect(url.searchParams.get("body")).toContain("Job: job_1");
    expect(url.searchParams.get("body")).not.toContain("A red fox");
    const withPrompt = new URL(failureIssueUrl(buildFailureReport(failed(payload), { includePrompt: true })));
    expect(withPrompt.searchParams.get("body")).toContain("A red fox runs through snow");
  });

  it("puts what the person wrote first in the copied report and the issue, and leaves it out when they wrote nothing", () => {
    const report = buildFailureReport(failed(payload), { includePrompt: false });
    expect(failureReportText(report, "  A fox for the opening shot ")).toMatch(/^What I was trying to make:\nA fox for the opening shot\n\nJob: job_1/);
    expect(failureReportText(report, "   ")).toMatch(/^Job: job_1/);
    expect(new URL(failureIssueUrl(report, { note: "A fox" })).searchParams.get("body")).toContain("What I was trying to make:\nA fox");
  });

  it("knows only the four reasons to report a work", () => {
    for (const reason of ["illegal", "consent", "copyright", "other"]) expect(isContentReportReason(reason)).toBe(true);
    for (const reason of ["spam", "", null, 1]) expect(isContentReportReason(reason)).toBe(false);
  });
});

describe("the contact page's job or link", () => {
  const ok = (raw: string) => { const got = parseContactLink(raw); if (!got.ok) throw new Error(got.message); return got.value; };
  const refused = (raw: string) => { const got = parseContactLink(raw); return got.ok ? null : got.message; };

  it("keeps a job id, or an https link to a named site, in its checked form", () => {
    expect(ok("")).toBeNull();
    // A job id as Riff makes one, typed in lower case with spaces around it.
    const jobId = newId("job");
    expect(ok(`  ${jobId.toLowerCase()}  `)).toEqual({ kind: "job", jobId });
    expect(ok("https://app.riffstudioai.com/library/generated?id=ast_1")).toEqual({ kind: "link", href: "https://app.riffstudioai.com/library/generated?id=ast_1", host: "app.riffstudioai.com" });
    // A bare site is read as https.
    expect(ok("riffstudioai.com/tools/ai-video-editor")).toMatchObject({ kind: "link", href: "https://riffstudioai.com/tools/ai-video-editor" });
    expect(contactLinkText(ok("HTTPS://Example.COM/a"))).toBe("https://example.com/a");
  });

  it("refuses anything that is not one, so nothing unchecked reaches the ticket or a screen", () => {
    for (const raw of ["javascript:alert(1)", "data:text/html,<b>x</b>", "file:///etc/passwd", "ftp://example.com/x", "http://example.com/x", "mailto:" + "a" + "@b.co"]) expect(refused(raw), raw).toBe(raw.startsWith("data") ? "That isn't a job id or a link." : "Only https links can be added.");
    expect(refused("https://user:secret" + "@" + "example.com/")).toBe("Leave any name or password out of the link.");
    for (const raw of ["https://127.0.0.1/admin", "https://[::1]/", "https://localhost:3000/", "https://intranet/"]) expect(refused(raw), raw).toBe("Link to a website by its name.");
    for (const raw of ["https://example.com/a b", "<script>", "https://example.com/\"onmouseover=", "job_123", "hello there"]) expect(refused(raw), raw).not.toBeNull();
    expect(refused(`https://example.com/${"a".repeat(MAX_CONTACT_LINK)}`)).toBe("That link is too long.");
  });
});
