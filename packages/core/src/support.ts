import type { Id, IsoTime, Job, JobKind } from "./types.js";
import { isId } from "./ids.js";
import { planJobTool, type DeploymentTool } from "./deployment.js";

/**
 * How people reach Riff: the contact page, a failed job ("Send this to Riff") and a piece of content (the Report button).
 * A failed job's report is built here from the job itself, never from what a page sends, so it holds only what the person
 * chose to share.
 */

/** Where the free app's reports go: an issue on the public repository, opened by the person. */
export const REPORT_REPOSITORY_URL = "https://github.com/Kinggoz18/riff";

/** A failed job, as reported. `prompt` and `inputs` are there only when the person ticked "Include my prompt and pictures". */
export type FailureReport = {
  jobId: Id;
  tool: string;
  kind: JobKind;
  model: string | null;
  error: { code: string; message: string } | null;
  /** The job's plain settings (shape, length, quality and the like): never text the person wrote, a file, a path or a key. */
  settings: Record<string, string | number | boolean>;
  at: IsoTime;
  prompt?: string;
  /** The ids of the pictures and clips the job used. */
  inputs?: string[];
};

/** Payload fields a report never carries as a setting: what the person wrote, their files, and anything that could be a secret or a path. */
const PRIVATE_SETTING = /prompt|text|words|name|note|script|caption|lyrics|reference|asset|path|url|key|token|secret|file|email|project|shot|group|hash|id$/i;
const MAX_SETTING_CHARS = 120;
const MAX_SETTINGS = 40;

const TOOL: Partial<Record<JobKind, string>> = {
  video: "Create",
  image: "Create",
  recast: "Recast",
  edit: "Editor",
  trim: "Editor",
  stitch: "Editor",
  export: "Editor",
  cutout: "Assets",
  plan: "Planner",
};

const PLAN_TOOL_NAME: Record<DeploymentTool | "create", string> = { planner: "Planner", blocking: "Scene blocking", "recast-guided": "Recast", extensions: "Extensions", create: "Create" };

function inputIds(payload: Record<string, unknown>): string[] {
  const ids = new Set<string>();
  for (const key of ["startImageAssetId", "lastImageAssetId", "sourceAssetId", "assetId", "motionGuideAssetId"]) {
    const value = payload[key];
    if (typeof value === "string" && value) ids.add(value);
  }
  const refs = Array.isArray(payload.references) ? payload.references : [];
  for (const ref of refs) {
    const id = ref && typeof ref === "object" ? (ref as { source?: { id?: unknown } }).source?.id : undefined;
    if (typeof id === "string" && id) ids.add(id);
  }
  return [...ids].slice(0, 20);
}

/** The report of a failed job. The prompt and the pictures it used are included only when the person asked. */
export function buildFailureReport(job: Job, opts: { includePrompt: boolean }): FailureReport {
  const payload = job.payload && typeof job.payload === "object" ? (job.payload as Record<string, unknown>) : {};
  const settings: Record<string, string | number | boolean> = {};
  for (const [key, value] of Object.entries(payload)) {
    if (Object.keys(settings).length >= MAX_SETTINGS) break;
    if (PRIVATE_SETTING.test(key)) continue;
    if (typeof value === "number" && Number.isFinite(value)) settings[key] = value;
    else if (typeof value === "boolean") settings[key] = value;
    else if (typeof value === "string" && value.length <= MAX_SETTING_CHARS && !/[\\/]/.test(value)) settings[key] = value;
  }
  const model = [payload.model, payload.requestedModel].find((v): v is string => typeof v === "string" && v.length > 0) ?? null;
  const prompt = [payload.userText, payload.prompt].find((v): v is string => typeof v === "string" && v.trim().length > 0);
  return {
    jobId: job.id,
    // A plan job is named by what it was for: Create's Improve is Create's, not the Planner's.
    tool: job.kind === "plan" ? PLAN_TOOL_NAME[planJobTool(payload) ?? "create"] : TOOL[job.kind] ?? job.kind,
    kind: job.kind,
    model,
    error: job.error ? { code: job.error.code, message: job.error.message } : null,
    settings,
    at: job.finishedAt ?? job.updatedAt,
    ...(opts.includePrompt ? { ...(prompt ? { prompt: prompt.slice(0, 4000) } : {}), inputs: inputIds(payload) } : {}),
  };
}

/** The most a person writes beside a failed job's report. */
export const MAX_FAILURE_NOTE = 2000;

/** The report as plain text, for Copy report and the body of an issue, with what the person wrote first, if anything. */
export function failureReportText(report: FailureReport, note: string | null = null): string {
  const lines = [
    ...(note?.trim() ? ["What I was trying to make:", note.trim().slice(0, MAX_FAILURE_NOTE), ""] : []),
    `Job: ${report.jobId}`,
    `Tool: ${report.tool} (${report.kind})`,
    `Model: ${report.model ?? "not named"}`,
    `Error: ${report.error ? `${report.error.code}: ${report.error.message}` : "none recorded"}`,
    `When: ${report.at}`,
    `Settings: ${Object.entries(report.settings).map(([k, v]) => `${k}=${String(v)}`).join(", ") || "none"}`,
  ];
  if (report.prompt !== undefined) lines.push("", "Prompt:", report.prompt);
  if (report.inputs?.length) lines.push("", `Inputs: ${report.inputs.join(", ")}`);
  return lines.join("\n");
}

/** A new issue on the free app's repository, filled in with the report, for the person to look over and submit. */
export function failureIssueUrl(report: FailureReport, opts: { note?: string | null; repositoryUrl?: string } = {}): string {
  const repositoryUrl = opts.repositoryUrl ?? REPORT_REPOSITORY_URL;
  const title = `A ${report.tool} job failed: ${report.error?.code ?? "unknown error"}`;
  const body = `<!-- Look this over before you submit: remove anything you'd rather not share. -->\n\n\`\`\`\n${failureReportText(report, opts.note ?? null).slice(0, 6000)}\n\`\`\`\n`;
  return `${repositoryUrl}/issues/new?${new URLSearchParams({ title, body })}`;
}

/** Why someone reports a piece of content (Terms 12.1). */
export const CONTENT_REPORT_REASONS = [
  ["illegal", "Illegal content"],
  ["consent", "Someone shown without consent"],
  ["copyright", "Copyright"],
  ["other", "Something else"],
] as const;
export type ContentReportReason = (typeof CONTENT_REPORT_REASONS)[number][0];
export const MAX_REPORT_NOTE = 1000;

export function isContentReportReason(value: unknown): value is ContentReportReason {
  return CONTENT_REPORT_REASONS.some(([id]) => id === value);
}

/** What someone writes to Riff about, on the contact page. The first is the default. */
export const CONTACT_TOPICS = [
  ["help", "Help using Riff"],
  ["billing", "Billing"],
  ["problem", "Report a problem"],
  ["press", "Partnership or press"],
  ["other", "Something else"],
] as const;
export type ContactTopic = (typeof CONTACT_TOPICS)[number][0];
export const MAX_CONTACT_MESSAGE = 5000;
/** A job id or a link the message is about. */
export const MAX_CONTACT_LINK = 500;
export const MAX_EMAIL = 254;

export function isContactTopic(value: unknown): value is ContactTopic {
  return CONTACT_TOPICS.some(([id]) => id === value);
}

export function contactTopicLabel(topic: ContactTopic): string {
  return CONTACT_TOPICS.find(([id]) => id === topic)?.[1] ?? "Something else";
}

/** A ticket's number as people see it, in emails and on the admin's Inbox: "RIFF-1042". */
export function ticketRef(number: number): string {
  return `RIFF-${number}`;
}

/** A plain check that a string looks like an email address: one @, something either side, a dot in the domain, no spaces. */
export function looksLikeEmail(value: string): boolean {
  return value.length <= MAX_EMAIL && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
}

// WHATWG URL is global in Node 20+ and browsers; core ships without DOM or Node typings, so declare only what is used.
declare const URL: new (input: string) => { protocol: string; hostname: string; username: string; password: string; href: string };

/** What the contact page's "Job or link" is: one of the person's job ids, or an https link. */
export type ContactLink = { kind: "job"; jobId: Id } | { kind: "link"; href: string; host: string };

export type ContactLinkParse = { ok: true; value: ContactLink | null } | { ok: false; message: string; hint: string };

const LINK_HINT = "Paste a job id (job_…) or an https link.";

/**
 * Reads "Job or link" before it is kept or shown. A job id is kept as the id. A link must be https, to a named host (not
 * an address or this computer), with no name or password in it and no spaces; a bare "example.com/page" is read as https.
 * Anything else is refused with a plain reason, so nothing a person types becomes a link nobody checked.
 */
export function parseContactLink(raw: unknown): ContactLinkParse {
  const text = typeof raw === "string" ? raw.trim() : "";
  if (!text) return { ok: true, value: null };
  if (text.length > MAX_CONTACT_LINK) return { ok: false, message: "That link is too long.", hint: `Keep it under ${MAX_CONTACT_LINK} characters.` };
  // Control characters, spaces and angle brackets never belong in an id or a link.
  if (/[\u0000-\u0020\u007f-\u009f<>"`\\]/.test(text)) return { ok: false, message: "That isn't a job id or a link.", hint: LINK_HINT };
  const job = /^job_([0-9a-z]{26})$/i.exec(text);
  if (job) {
    const id = `job_${job[1]!.toUpperCase()}`;
    return isId(id, "job") ? { ok: true, value: { kind: "job", jobId: id } } : { ok: false, message: "That job id isn't one Riff makes.", hint: LINK_HINT };
  }
  const withScheme = /^[a-z][a-z0-9+.-]*:/i.test(text) ? text : /^[a-z0-9-]+(?:\.[a-z0-9-]+)+(?:[/?#:]|$)/i.test(text) ? `https://${text}` : null;
  if (!withScheme) return { ok: false, message: "That isn't a job id or a link.", hint: LINK_HINT };
  let url: InstanceType<typeof URL>;
  try { url = new URL(withScheme); } catch { return { ok: false, message: "That link can't be read.", hint: LINK_HINT }; }
  if (url.protocol !== "https:") return { ok: false, message: "Only https links can be added.", hint: LINK_HINT };
  if (url.username || url.password) return { ok: false, message: "Leave any name or password out of the link.", hint: "Paste the link without them." };
  const host = url.hostname.toLowerCase();
  const isAddress = /^\d+(?:\.\d+){3}$/.test(host) || host.startsWith("[");
  if (isAddress || host === "localhost" || host.endsWith(".localhost") || !/^(?:[a-z0-9-]+\.)+[a-z][a-z0-9-]*$/.test(host)) return { ok: false, message: "Link to a website by its name.", hint: LINK_HINT };
  if (url.href.length > MAX_CONTACT_LINK) return { ok: false, message: "That link is too long.", hint: `Keep it under ${MAX_CONTACT_LINK} characters.` };
  return { ok: true, value: { kind: "link", href: url.href, host } };
}

/** A parsed "Job or link" as it is kept on the ticket: the job id, or the checked link. */
export function contactLinkText(link: ContactLink | null): string | null {
  return link ? link.kind === "job" ? link.jobId : link.href : null;
}

/** A message from the contact page. `accountId` is null for a visitor; `ip` only counts how often an address writes. */
export type ContactMessage = { accountId: Id | null; email: string; topic: ContactTopic; message: string; link: string | null; ip: string };

/**
 * The support inbox, where the deployment has one (`deployment.support` is "inbox"); null in the free app, which never
 * sends anything by itself. Every way in becomes a ticket with a number the person is told, and the admin answers by email.
 * - contact keeps a message from the contact page and emails the sender a confirmation with the ticket's number.
 * - sendFailure keeps one ticket per failed job and person, with the job attached and what the person wrote as its first
 *   message; a second answers "already-sent".
 * - reportContent keeps a report of a work and emails the reporter a confirmation.
 * Each refuses with "rate_limited" past the sender's daily share (by account, address and IP together).
 */
export interface SupportDesk {
  contact(input: ContactMessage): Promise<{ ref: string }>;
  sendFailure(userId: Id, report: FailureReport, note: string | null): Promise<{ status: "sent" | "already-sent"; ref: string }>;
  reportContent(userId: Id, input: { workId: string; title: string; reason: ContentReportReason; note: string | null }): Promise<{ ref: string }>;
}
