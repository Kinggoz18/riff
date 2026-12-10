import type { IsoTime, MicroUsd } from "./types.js";

/**
 * Plans, credits and payments, where people pay from a balance (`deployment.credits` is "prepaid"). The app's plan screen
 * and billing API call it; the build that has credits supplies it. Credits are dollars of model spend: 100 credits are $1,
 * and every figure here is in micro-dollars unless it says otherwise.
 */

/** How often a plan is paid for. */
export type PlanInterval = "month" | "year";

/** A currency a person pays in, by its ISO 4217 code in lower case. */
export type PayCurrency = "usd" | "cad" | "ngn";

/** One plan, as the person who is choosing sees it, with prices in the currency they pay in. */
export type PlanOffer = {
  id: string;
  name: string;
  /** One line on who the plan is for. */
  blurb: string;
  storageBytes: number;
  /** Riff's own fee on each credit load, in hundredths of a percent (250 is 2.5%), and the most it takes from one load. */
  loadFeeBps: number;
  loadFeeCapMicroUsd: MicroUsd;
  /** Credit added each month, spent before loaded credit, never carried into the next month. */
  monthlyCreditMicroUsd: MicroUsd;
  /** In the smallest unit of `currency` (cents, kobo). Null for a plan that costs nothing. */
  prices: { month: number; year: number } | null;
  currency: PayCurrency;
  /** Several months bought at once, where offered (null elsewhere): the months allowed, and each tier's share off in hundredths of a percent. */
  prepaid: { min: number; max: number; tiers: Array<{ from: number; offBps: number }>; roundMinor: number } | null;
};

export type PlanStatus = "active" | "past_due" | "ending";

/** The plan a person is on now. */
export type CurrentPlan = {
  id: string;
  name: string;
  interval: PlanInterval | null;
  status: PlanStatus;
  /** When the next payment is due, while the plan renews. */
  renewsAt: IsoTime | null;
  /** When the plan stops, once it was cancelled; it runs to the end of what was paid for. */
  endsAt: IsoTime | null;
  /** Bought for a set number of months: it runs to `endsAt` and does not renew. */
  paidAhead: boolean;
};

export type AutoReloadPause = "authentication" | "declined" | "limit";

/** Credit loaded on its own when the balance runs low, from the card of an earlier load. Off until the person turns it on. */
export type AutoReload = {
  enabled: boolean;
  /** Load when the credit the person can spend drops below this. */
  belowMicroUsd: MicroUsd;
  /** How much one automatic load adds, in the smallest unit of `currency`. */
  amountMinor: number;
  /** The most automatic loads may add in one calendar month, in the smallest unit of `currency`. */
  monthlyLimitMinor: number;
  /** The currency the two amounts above are in: the one the person pays in. */
  currency: PayCurrency;
  /** The monthly limits offered, in the smallest unit of `currency`, smallest first. The amounts are `loadAmounts`. */
  monthlyLimitChoices: number[];
  /** Why automatic loads stopped, until the person loads by hand or saves the settings again. */
  paused: AutoReloadPause | null;
};

export type BillingSummary = {
  plan: CurrentPlan;
  credits: {
    /** What the person holds: loaded credit plus what is left of this month's plan credit. */
    balanceMicroUsd: MicroUsd;
    /** Set aside for calls that are running. */
    heldMicroUsd: MicroUsd;
    /** What a new call can use: the balance less what is held. */
    availableMicroUsd: MicroUsd;
    /**
     * What `availableMicroUsd` is worth in the person's currency (`BillingSummary.currency`), in its smallest unit, at
     * the rate loads are quoted at today. Null where that currency is the dollar, since credit is counted in dollars,
     * and while loads in it are not open.
     */
    availableInCurrency: number | null;
    /** What is left of this month's plan credit, spent first, and when it lapses. */
    monthlyLeftMicroUsd: MicroUsd;
    monthlyEndsAt: IsoTime | null;
    /** The next bought credit to lapse: when, and how much of what is left lapses then. Null when none will. */
    nextExpiry: { at: IsoTime; microUsd: MicroUsd } | null;
  };
  /** How long bought credit lasts (null for never), and the Terms that say so, shown before anyone pays. */
  creditExpiry: { days: number | null; termsUrl: string };
  /**
   * Free images every account gets, on a set list of models (`provider:id`). `locked` is true while the person has no
   * credit of their own: Create then offers only those models, and the rest wait for credit. Null where there are none.
   */
  freeImages: { left: number; total: number; models: string[]; locked: boolean } | null;
  storage: { usedBytes: number; quotaBytes: number };
  currency: PayCurrency;
  /**
   * The amounts Add credit offers, in the smallest unit of `currency`, smallest first: none below the smallest load,
   * each rounded to a figure that reads cleanly in that currency. Empty while loads in it are not open.
   */
  loadAmounts: number[];
  /** The card a load was last paid with, for automatic loads. */
  card: { brand: string; last4: string } | null;
  /** Null until the first load succeeds, since automatic loads charge the card of an earlier load. */
  autoReload: AutoReload | null;
  /**
   * Why this person cannot pay right now, in words for them; else null. `region`: not sold where they are, and then
   * nothing else on the plan screen applies; `unconfirmed`: an email still to confirm; `closed`: payments not open yet.
   * `href`, when set, is where the hint points (the free app, for a country where this is not sold).
   */
  cannotPay: { reason: "region" | "unconfirmed" | "closed"; message: string; hint: string; href?: string | null } | null;
  /** Ways to pay beside a card on this person's payment page, said under Pay; absent or empty for card only. */
  wallets?: Array<"google_pay">;
};

/**
 * One line of what a load costs, in the smallest unit of the quote's currency: the credit, the Free plan's service fee,
 * and the top-up fee every load carries, whatever the payment method.
 */
export type QuoteLine = { kind: "credits" | "service-fee" | "topup-fee"; amountMinor: number };

/**
 * What credit buys, as a guide: one picture and one short clip on the default models, by their listed prices. Null
 * where a model lists no price.
 */
export type CreditWorth = { imageMicroUsd: MicroUsd | null; videoMicroUsd: MicroUsd | null; videoSec: number };

export type LoadQuote = {
  creditMicroUsd: MicroUsd;
  currency: PayCurrency;
  lines: QuoteLine[];
  totalMinor: number;
};

/**
 * How much credit to load: one of the amounts offered (`creditMicroUsd`), or an amount the person typed in their own
 * currency (`creditMinor`, in its smallest unit), which becomes whole cents of credit at the quoting rate. Either way
 * the same limits apply, and a refusal names them in the person's currency.
 */
export type LoadAmount = { creditMicroUsd: MicroUsd } | { creditMinor: number };

/**
 * One line of a person's statement, newest first: credit added or taken (`creditMicroUsd`, signed), and what was paid for it
 * where it was a payment (`paid`). A payment is one line with its fees; a plan payment adds no credit. A job's charges are
 * one line, and so are its refunds.
 */
export type StatementLine = {
  id: string;
  at: IsoTime;
  kind: "load" | "fee" | "plan" | "plan-credit" | "charge" | "refund" | "correction" | "lapsed";
  /** The job a charge or refund was for, and its kind ("image", "video", "edit", "recast", "export"). */
  job: { id: string; kind: string } | null;
  creditMicroUsd: MicroUsd;
  /**
   * What the person paid on this line, in their own currency's smallest unit: a payment's whole total (its credit and
   * every fee together) on the payment's one line. Null for a line that moves credit only.
   */
  paid: { minor: number; currency: PayCurrency } | null;
  /** The charge is the listed-price estimate, because the provider's bill never came. */
  estimated: boolean;
  /** A short note an admin gave for a correction. */
  note: string | null;
};

export type Statement = { lines: StatementLine[]; nextCursor: string | null };

/** What fills the person's storage: the total against their plan's room, and their largest files first. */
export type StorageDetail = {
  usedBytes: number;
  quotaBytes: number;
  largest: Array<{ assetId: string; name: string | null; kind: string; bytes: number; createdAt: IsoTime }>;
};

/** Where a request came from: its address, and the country the network says it is in (null when unknown). */
export type BillingMeta = { ip: string; country: string | null };

/** What the person changes about automatic loads. */
/** The two amounts are in the person's currency (`AutoReload.currency`). */
export type AutoReloadInput = Pick<AutoReload, "enabled" | "belowMicroUsd" | "amountMinor" | "monthlyLimitMinor">;

/**
 * Contract:
 * - Every call acts for the signed-in person (`userId`) only.
 * - Money moves only on a payment processor's verified report (`event`), each one processed once however often or in
 *   whatever order it arrives. Starting a load or a plan only returns the processor's page to pay on; coming back from
 *   it adds nothing.
 * - Refunds go to the balance, never to a card.
 * - A request from a country or a card where Riff is not sold is refused with RiffError "region_unavailable".
 * - `assertRoom` rejects with "storage_full" when `bytes` more would pass the person's storage, so an upload is refused
 *   before it is kept.
 * - `event` answers 200 for a report it processed or has seen before, 400 for one whose signature does not verify, and
 *   500 when it could not process it now, so the processor sends it again.
 */
export interface BillingService {
  /** With `meta`, the request's country is noted, so someone where Riff is not sold is told before they try to pay. */
  summary(userId: string, meta?: BillingMeta): Promise<BillingSummary>;
  /** Where someone in a country where this is not sold can get the free app instead, for pages shown before sign-in. */
  freeAppUrl(): Promise<string | null>;
  /** Of these jobs, the ones a free generation pays for, so a running one adds nothing to what the person has spent. */
  freeGenerationJobs(userId: string, jobIds: readonly string[]): Promise<string[]>;
  plans(userId: string): Promise<PlanOffer[]>;
  quoteLoad(userId: string, input: LoadAmount): Promise<LoadQuote>;
  /** `back` is a path of this app the processor's page returns to. */
  startLoad(userId: string, input: LoadAmount & { back: string }, meta: BillingMeta): Promise<{ url: string }>;
  /** A page to pay on, or `changed` when a plan already paid for was moved to the new one without a new payment page. */
  /** A subscription at `interval`, or with `months`, that many months where `PlanOffer.prepaid` offers it. */
  startPlan(userId: string, input: { planId: string; interval: PlanInterval; back: string; months?: number }, meta: BillingMeta): Promise<{ url: string } | { changed: true }>;
  /** The plan runs to the end of what was paid for, then the person is on the free plan. Nothing is refunded. */
  cancelPlan(userId: string): Promise<BillingSummary>;
  /** Undoes a cancel while the paid time has not ended. */
  resumePlan(userId: string): Promise<BillingSummary>;
  setAutoReload(userId: string, input: AutoReloadInput): Promise<BillingSummary>;
  /** Someone came back from a payment page with its reference: their own open payment is read back from the processor now. */
  confirmPayment(userId: string, reference: string): Promise<BillingSummary>;
  assertRoom(userId: string, bytes: number): Promise<void>;
  /** The person's statement (History's Balance tab and its download), a page at a time. */
  statement(userId: string, page?: { cursor?: string | null; limit?: number }): Promise<Statement>;
  /** Storage used, the plan's room and the largest files (History's Storage tab). */
  storageDetail(userId: string, limit?: number): Promise<StorageDetail>;
  /** A processor's report: its name in the route, the body exactly as sent, and the request's headers. */
  event(processor: string, body: string, headers: { get(name: string): string | null }): Promise<{ status: number }>;
}
