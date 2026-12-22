import type { PayCurrency } from "./billing.js";
import type { IsoTime } from "./types.js";

/**
 * Usage records, the getting-started list, short tips in place, short questions and email choices, where the service
 * offers them (`deployment.engagement` is "on"). The app's engagement API and screens call it; the build that offers it
 * supplies it. A usage record holds the person, the tool, the kind of job and the time, never a prompt or a file.
 */

/** Everything a usage record can say happened. */
export const EVENT_KINDS = [
  "signed_up",
  "verified",
  "tool_opened",
  "job_started",
  "job_succeeded",
  "job_failed",
  "exported",
  "downloaded",
  "credit_loaded",
  "plan_started",
  "plan_cancelled",
  "feedback_given",
  "email_opened",
  "email_clicked",
] as const;
export type EventKind = (typeof EVENT_KINDS)[number];

/**
 * What the browser may report. Everything else is recorded on the server, where it happens, so a page closed early or a
 * request made by hand can neither add nor lose a job, a payment or an email.
 */
export const BROWSER_EVENT_KINDS = ["tool_opened", "downloaded"] as const;
export type BrowserEventKind = (typeof BROWSER_EVENT_KINDS)[number];

/** The tools a usage record names. */
export const EVENT_TOOLS = ["home", "create-image", "create-video", "edit", "recast", "editor", "planner", "export", "library", "history", "explore", "settings"] as const;
export type EventTool = (typeof EVENT_TOOLS)[number];

/** One record the browser sends. `at` is the browser's clock; the service keeps it only when it is close to its own. */
export type BrowserEvent = { kind: BrowserEventKind; tool: EventTool; at: number };

/** The most records one batch may carry; a larger batch is refused whole. */
export const MAX_EVENT_BATCH = 50;

/** Reads one browser record, or null for anything that is not one. Nothing but the three fields is kept. */
export function parseBrowserEvent(raw: unknown): BrowserEvent | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.kind !== "string" || !(BROWSER_EVENT_KINDS as readonly string[]).includes(r.kind)) return null;
  if (typeof r.tool !== "string" || !(EVENT_TOOLS as readonly string[]).includes(r.tool)) return null;
  if (typeof r.at !== "number" || !Number.isFinite(r.at)) return null;
  return { kind: r.kind as BrowserEventKind, tool: r.tool as EventTool, at: Math.round(r.at) };
}

/** The getting-started steps, in order. Each ticks itself off from what the person has done. */
export const START_STEPS = ["verify", "load", "image", "video", "edit", "export"] as const;
export type StartStep = (typeof START_STEPS)[number];

/** Short lines shown in place, each in one spot of one screen. */
export const TIP_KEYS = ["low-balance", "auto-reload", "storage", "first-export", "monthly-credit", "plan-free-used", "plan-locked-model", "plan-second-load"] as const;
export type TipKey = (typeof TIP_KEYS)[number];

/** The short questions, each asked in the place it is about. */
export const QUESTION_KEYS = ["export-ease", "failed-job", "recast-match", "cancel-reason"] as const;
export type QuestionKey = (typeof QUESTION_KEYS)[number];

/** How a question is answered: a score from 1 to 5 with an optional comment, yes or no, one of a few reasons, or words. */
export type QuestionForm =
  | { kind: "score"; low: string; high: string; comment: string }
  | { kind: "yes-no" }
  | { kind: "choice"; choices: Array<{ key: string; label: string }> }
  | { kind: "text"; placeholder: string };

/**
 * A plan suggested to someone on the free plan: the plan's real benefit in words, written from its record ("Pro adds
 * 1,000 credits every month"), and its prices in the person's currency, for the one price component to show. Never offered to
 * someone who already pays for a plan.
 */
export type PlanHint = { id: string; name: string; benefit: string; prices: { month: number; year: number } | null; currency: PayCurrency };

/**
 * A line in place: what it says, where its link goes, if it has one, and, on the free plan, the plan it suggests (shown
 * after the words, with See plans as its one link).
 */
export type Tip = { key: TipKey; text: string; action: { label: string; href: string } | null; links: Array<{ label: string; href: string }>; plan: PlanHint | null };

/**
 * A question the screens may ask now. `jobId` ties it to the job it is about (the failed job, the export, the Recast take).
 * The screen shows it only where it belongs and never while a job of the person's is running.
 */
export type Question = { key: QuestionKey; text: string; form: QuestionForm; jobId: string | null };

export type EngagementState = {
  /** The getting-started list, until every step is done or it is dismissed. `collapsed`: shown as a chip. */
  start: { title: string; steps: Array<{ key: StartStep; label: string; href: string; done: boolean }>; collapsed: boolean } | null;
  /** Lines that apply now, at most one of each. A screen shows only the ones that belong on it. */
  tips: Tip[];
  /**
   * Questions the person may be asked now; the screen about each one shows it, and only one at a time. Empty when the
   * person was asked something too recently. The cancel question is not here: it comes with the cancel.
   */
  questions: Question[];
  /** The cancel question, when it is on: shown beside the cancel, optional, and never in its way. */
  cancelQuestion: Question | null;
  /** The Feedback link, always there while it is on: its words, and the hint in its box. */
  feedback: { label: string; placeholder: string } | null;
};

/** An answer: one of the form's fields, and an optional comment. */
export type QuestionAnswer = {
  key: QuestionKey | "feedback";
  jobId?: string | null;
  score?: number | null;
  choice?: string | null;
  text?: string | null;
};

/** The longest comment kept; longer text is refused rather than cut. */
export const MAX_ANSWER_TEXT = 2000;

/** Which emails a person gets, apart from the ones that run their account. */
export type EmailChoices = {
  /** Tips to help them get started and use the service. On by default; verified addresses only. */
  product: boolean;
  /** News and offers. Off until they turn it on; verified addresses only. */
  marketing: boolean;
  /** The address is not verified yet, so neither kind is sent until it is. */
  verified: boolean;
};

/** What an unsubscribe link stopped, for the page that confirms it. */
export type Unsubscribed = { category: "product" | "marketing" };

/** Where a click in an email goes on to, or null for a link that is not one of ours. */
export type EmailClick = { url: string } | null;

/**
 * Contract:
 * - Every call with a `userId` acts for that signed-in person only.
 * - `record` keeps only browser kinds and tools it knows, never more than `MAX_EVENT_BATCH` at once, and stamps each with
 *   the person's id and a time close to the service's own. It never fails the page: a refused batch changes nothing.
 * - `state` never names a provider or a model, and returns `start: null` once the list is done or dismissed, for good.
 * - `answer` keeps the answer and its job id only; the text is the person's own words, at most `MAX_ANSWER_TEXT` long.
 * - Email tokens are single-purpose and unguessable; an unknown token answers null and changes nothing.
 */
export interface EngagementService {
  record(userId: string, events: readonly BrowserEvent[]): Promise<void>;
  state(userId: string): Promise<EngagementState>;
  /**
   * Hides the getting-started list for good (`start`), folds it to a chip or opens it again (`collapse`), or puts a tip
   * or question away. `seen`: a question was only shown, not put away, so the limit on how often one is asked counts it.
   */
  dismiss(userId: string, input: { key: "start" | TipKey | QuestionKey; collapse?: boolean | null; jobId?: string | null; seen?: boolean }): Promise<EngagementState>;
  answer(userId: string, input: QuestionAnswer): Promise<EngagementState>;
  emailChoices(userId: string): Promise<EmailChoices>;
  setEmailChoices(userId: string, input: { product?: boolean; marketing?: boolean }): Promise<EmailChoices>;
  /** An unsubscribe link or the mail client's one-click request. */
  unsubscribe(token: string): Promise<Unsubscribed | null>;
  /** An email was opened (its picture was loaded). */
  opened(token: string): Promise<void>;
  /** A link in an email was followed: where it goes. */
  clicked(token: string, link: number): Promise<EmailClick>;
  /** The email service's report of a bounce or a complaint: the body exactly as sent, and the request's headers. */
  mailEvent(body: string, headers: { get(name: string): string | null }): Promise<{ status: number }>;
}

/** The time a browser record is kept at: its own when within the last hour and not ahead of the service, else the service's. */
export function eventTime(browserAt: number, now: number): IsoTime {
  const at = browserAt <= now && browserAt >= now - 60 * 60_000 ? browserAt : now;
  return new Date(at).toISOString();
}
