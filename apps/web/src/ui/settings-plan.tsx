"use client";

import { useCallback, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { formatCredits, type BillingSummary, type CreditWorth, type LoadQuote, type PayCurrency, type PlanInterval, type PlanOffer } from "@riff/core";
import { money } from "./pay-money";
import { getJson, sendJson } from "@/settings/api";
import { ErrorLine, FieldLabel } from "./fields";
import { Select } from "./select";
import { monthly } from "./plan-price";
import { credits, day, includedCreditLine } from "./plan-credit";
import { TipLine } from "./engagement/engagement-ui";
import { opensPlans, planLink, type PlanLink } from "./plan-link";

type Billing = { summary: BillingSummary; plans: PlanOffer[]; worth: CreditWorth };
type Problem = { message: string; hint: string } | null;
type View = "home" | "add" | "plans";

const dollars = (microUsd: number) => money(Math.round(microUsd / 10_000), "usd");


function room(bytes: number): string {
  const gb = bytes / 1024 ** 3;
  if (gb >= 1) return `${Number.isInteger(gb) ? gb : gb.toFixed(1)} GB`;
  return `${Math.max(0, Math.round(bytes / 1024 ** 2))} MB`;
}


/** A count put plainly: exact while small, then rounded down to a round figure, so a guide never reads as a promise. */
function about(n: number): number {
  if (n < 20) return n;
  if (n < 100) return Math.floor(n / 5) * 5;
  if (n < 1000) return Math.floor(n / 10) * 10;
  return Math.floor(n / 100) * 100;
}

/**
 * "about 250 images or 40 short videos": what an amount of credit buys on the default models, or only the images where
 * room is short. Empty when unknown.
 */
export function worthWords(microUsd: number, worth: CreditWorth, opts: { imagesOnly?: boolean } = {}): string {
  const images = worth.imageMicroUsd ? about(Math.floor(microUsd / worth.imageMicroUsd)) : 0;
  const videos = worth.videoMicroUsd && !opts.imagesOnly ? about(Math.floor(microUsd / worth.videoMicroUsd)) : 0;
  const parts = [images > 0 ? `${images.toLocaleString("en-US")} ${images === 1 ? "image" : "images"}` : "", videos > 0 ? `${videos.toLocaleString("en-US")} short ${videos === 1 ? "video" : "videos"}` : ""].filter(Boolean);
  return parts.length ? `about ${parts.join(" or ")}` : "";
}

const capitalised = (text: string) => (text ? text[0]!.toUpperCase() + text.slice(1) : text);

/** Why someone cannot pay, with the hint as a link where it points somewhere (the free app). */
/** How the payment page lets them pay, said before they leave for it: "Card or Google Pay" where it offers Google Pay. */
export function PayWays({ wallets }: { wallets?: BillingSummary["wallets"] }) {
  if (!wallets?.includes("google_pay")) return null;
  return <p className="text-xs text-muted" data-pay-ways="">Card or Google Pay</p>;
}

function CannotPay({ why, size = "text-xs" }: { why: NonNullable<BillingSummary["cannotPay"]>; size?: "text-xs" | "text-sm" }) {
  return (
    <p className={`${size} text-muted`} role="status">
      {why.message} {why.href ? <a className="underline underline-offset-2 hover:text-[color:var(--text)]" href={why.href}>{why.hint}</a> : why.hint}
    </p>
  );
}

const BRANDS: Record<string, string> = { visa: "Visa", mastercard: "Mastercard", amex: "American Express", verve: "Verve", discover: "Discover", jcb: "JCB", unionpay: "UnionPay" };
const cardBrand = (brand: string) => BRANDS[brand.toLowerCase()] ?? "card";

/**
 * Settings, Plan (where people pay from a balance): what credit they have, the plan they are on and its storage, and
 * automatic loads. Each step replaces the one before in place: the main view, adding credit, or choosing a plan. Money
 * is paid on the processor's own page; credit appears once the processor reports the payment.
 */
export function SettingsPlan() {
  const [billing, setBilling] = useState<Billing | null>(null);
  const [problem, setProblem] = useState<Problem>(null);
  const params = useSearchParams();
  // A "See plans" link elsewhere, or a link to one plan (the landing page, an email), opens the plans themselves.
  const [view, setView] = useState<View>(opensPlans(params) ? "plans" : "home");
  const paid = params?.get("payment") === "done";

  const load = useCallback(async () => {
    const res = await getJson<Billing>("/api/billing/summary");
    if (res.ok) {
      setBilling(res.data);
      setProblem(null);
    } else setProblem({ message: res.message, hint: res.hint });
    return res.ok ? res.data : null;
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (opensPlans(params)) setView("plans");
  }, [params]);

  // Back from paying: Paystack adds the payment's reference, which is read back at once; otherwise the credit arrives with
  // the processor's report, usually within seconds.
  const reference = params?.get("reference") ?? params?.get("trxref") ?? null;
  useEffect(() => {
    if (!paid) return;
    if (reference) void sendJson("/api/billing/confirm", "POST", { reference }).then(() => load());
    let tries = 0;
    const timer = setInterval(() => {
      tries += 1;
      void load();
      if (tries >= 10) clearInterval(timer);
    }, 3_000);
    return () => clearInterval(timer);
  }, [paid, reference, load]);

  if (!billing) {
    if (problem) return <div className="grid gap-4"><ErrorLine message={problem.message} hint={problem.hint} /><button type="button" className="btn-outline cut-sm min-h-11 w-fit px-4" onClick={() => void load()}>Try again</button></div>;
    return <div className="flex flex-col gap-4"><div className="skeleton h-11 w-full" /><div className="skeleton h-11 w-full" /><div className="skeleton h-11 w-2/3" /></div>;
  }
  if (view === "add") return <AddCredit billing={billing} onBack={() => setView("home")} />;
  if (view === "plans") return <ChoosePlan billing={billing} link={planLink(params, billing.plans, billing.summary.plan)} onBack={() => setView("home")} onChanged={async () => { await load(); setView("home"); }} />;
  return <PlanHome billing={billing} paid={paid} onAdd={() => setView("add")} onPlans={() => setView("plans")} onChanged={load} />;
}

function PlanHome({ billing, paid, onAdd, onPlans, onChanged }: { billing: Billing; paid: boolean; onAdd: () => void; onPlans: () => void; onChanged: () => Promise<unknown> }) {
  const { summary } = billing;
  const { credits: c, plan, storage } = summary;
  const included = includedCreditLine(c.monthlyLeftMicroUsd, plan.name, c.monthlyEndsAt);
  // Which renewal change is being sent, said on its button until the plan shows it.
  const [busy, setBusy] = useState<"cancel" | "resume" | null>(null);
  const [problem, setProblem] = useState<Problem>(null);
  const used = Math.min(100, Math.round((storage.usedBytes / storage.quotaBytes) * 100));
  const paidPlan = plan.interval !== null;
  // Where Riff Online is not sold, nothing else here leads anywhere: only the line and the free app.
  if (summary.cannotPay?.reason === "region") {
    return (
      <div className="settings-plan" data-billing-view="home">
        <section className="settings-plan-section" aria-label="Plan">
          <CannotPay why={summary.cannotPay} size="text-sm" />
        </section>
      </div>
    );
  }

  const renewal = async (action: "cancel" | "resume") => {
    if (busy) return;
    setBusy(action); setProblem(null);
    try {
      const res = await sendJson("/api/billing/" + action, "POST", {});
      if (!res.ok) setProblem({ message: res.message, hint: res.hint });
      else await onChanged();
    } finally { setBusy(null); }
  };

  return (
    <div className="settings-plan" data-billing-view="home">
      {paid ? <p className="text-sm text-muted" role="status">Payment received. Your credit appears here in a moment.</p> : null}
      <section className="settings-plan-section" aria-labelledby="plan-credit">
        <h2 id="plan-credit" className="label text-xs text-muted">Credit</h2>
        <p className="settings-plan-figure"><span className="font-mono">{credits(c.availableMicroUsd)}</span><span className="text-sm text-muted">credits · {balanceMoney(c, summary.currency)}</span></p>
        <CreditLine summary={summary} worth={billing.worth} />
        {included ? <p className="text-xs text-muted">{included}</p> : null}
        {c.heldMicroUsd > 0 ? <p className="text-xs text-muted">{credits(c.heldMicroUsd)} set aside for jobs that are running.</p> : null}
        <button type="button" className="btn-primary cut label min-h-11 w-fit px-8 text-sm" disabled={summary.cannotPay !== null} onClick={onAdd}>Add credit</button>
        {summary.cannotPay ? <CannotPay why={summary.cannotPay} /> : null}
        <TipLine keys={["plan-second-load", "auto-reload"]} className="eng-plan-note" seePlans={false} />
        {summary.autoReload?.paused === "authentication" || summary.autoReload?.paused === "declined" ? (
          <p className="text-xs text-muted" role="status">Automatic credit is paused: {summary.autoReload.paused === "authentication" ? "your bank asked to confirm a payment" : "your card was declined"}. Add credit once to start it again.</p>
        ) : null}
      </section>

      <section className="settings-plan-section" aria-labelledby="plan-plan">
        <h2 id="plan-plan" className="label text-xs text-muted">Plan</h2>
        <p className="settings-plan-name"><span>{plan.name}</span><span className="text-sm text-muted">{room(storage.usedBytes)} of {room(storage.quotaBytes)} used</span></p>
        <div className="settings-plan-meter" role="meter" aria-label="Storage used" aria-valuemin={0} aria-valuemax={100} aria-valuenow={used} data-full={used >= 100 || undefined}><span style={{ width: `${used}%` }} /></div>
        {plan.renewsAt ? <p className="text-xs text-muted">Renews on {day(plan.renewsAt)}, {plan.interval === "year" ? "yearly" : "monthly"}.</p> : null}
        {plan.endsAt ? <p className="text-xs text-muted">{plan.paidAhead ? `Paid until ${day(plan.endsAt)}. It doesn't renew; subscribe or add months in See plans.` : `Ends on ${day(plan.endsAt)}. Nothing more is charged.`}</p> : null}
        {used >= 100 ? <p className="text-xs text-muted">Your {room(storage.quotaBytes)} is full. Delete something or upgrade to keep making.</p> : null}
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" className="btn-outline cut label min-h-11 px-5 text-sm" onClick={onPlans}>See plans</button>
          {paidPlan && !plan.endsAt ? <button type="button" className="btn-quiet min-h-11" disabled={busy !== null} aria-busy={busy === "cancel" || undefined} onClick={() => void renewal("cancel")}>{busy === "cancel" ? "Cancelling…" : "Cancel plan"}</button> : null}
          {plan.endsAt && !plan.paidAhead ? <button type="button" className="btn-quiet min-h-11" disabled={busy !== null} aria-busy={busy === "resume" || undefined} onClick={() => void renewal("resume")}>{busy === "resume" ? "Keeping…" : `Keep ${plan.name}`}</button> : null}
        </div>
        {problem ? <ErrorLine message={problem.message} hint={problem.hint} /> : null}
      </section>

      <AutoCredit summary={summary} onChanged={onChanged} />
    </div>
  );
}

/**
 * One short line under the balance: what it buys, and when the next bought credit expires. While there is no credit of
 * one's own, the free images left instead.
 */
function CreditLine({ summary, worth }: { summary: BillingSummary; worth: CreditWorth }) {
  const { credits: c, freeImages } = summary;
  if (c.availableMicroUsd <= 0) {
    if (freeImages && freeImages.left > 0) return <p className="text-xs text-muted">{freeImages.left} free {freeImages.left === 1 ? "image" : "images"} left to try Riff.</p>;
    return null;
  }
  const buys = worthWords(c.availableMicroUsd, worth);
  const lapse = c.nextExpiry ? `${credits(c.nextExpiry.microUsd)} expire on ${day(c.nextExpiry.at)}` : "";
  const line = [capitalised(buys), lapse].filter(Boolean).join(" · ");
  return line ? <p className="text-xs text-muted">{line}.</p> : null;
}

/**
 * What the balance is worth in the person's own money: "$10" in dollars, where credit is counted, and "about ₦15,000"
 * or "about CA$14" elsewhere, at today's rate and to the whole unit, as the rate moves.
 */
function balanceMoney(c: BillingSummary["credits"], currency: PayCurrency): string {
  if (c.availableInCurrency === null) return dollars(c.availableMicroUsd);
  return `about ${money(Math.round(c.availableInCurrency / 100) * 100, currency)}`;
}

/** The symbol a typed amount is in: "$", "CA$", "₦". */
const currencySymbol = (currency: PayCurrency) => money(0, currency).replace(/[\d.,\s]/g, "");

/** A typed amount in the currency's smallest unit, or null while it is not a number yet. */
function typedMinor(text: string): number | null {
  const clean = text.replace(/[,\s]/g, "");
  if (!/^\d+(\.\d{0,2})?$/.test(clean)) return null;
  return Math.round(Number(clean) * 100);
}

function AddCredit({ billing, onBack }: { billing: Billing; onBack: () => void }) {
  const currency = billing.summary.currency;
  const offered = billing.summary.loadAmounts;
  // One of the offered amounts, in the person's currency; the second (about $10) until they pick.
  const [pick, setPick] = useState<number | null>(null);
  const chosen = pick ?? offered[1] ?? offered[0] ?? null;
  // An amount of the person's own, in their currency; while it holds text it is the choice, not the chips.
  const [own, setOwn] = useState<string | null>(null);
  // The last quote, kept on screen while the next one is worked out, so the lines don't jump between amounts.
  const [quoted, setQuoted] = useState<{ key: string; quote: LoadQuote } | null>(null);
  const [refused, setRefused] = useState<Problem>(null);
  const [problem, setProblem] = useState<Problem>(null);
  const [busy, setBusy] = useState(false);
  const ownMinor = own === null ? null : typedMinor(own);
  // What the quote and the payment ask for: the chosen chip or the typed amount, in the person's currency.
  const creditMinor = own === null ? chosen : ownMinor;
  const request = creditMinor === null ? null : { creditMinor };
  const requestKey = JSON.stringify(request);
  const quote = request ? quoted?.quote ?? null : null;
  const fresh = quoted !== null && quoted.key === requestKey;

  useEffect(() => {
    let live = true;
    setRefused(null);
    if (!request) return;
    // A typed amount is quoted once typing pauses; a chip at once. The server checks the amount again on payment.
    const timer = setTimeout(() => {
      void sendJson<LoadQuote>("/api/billing/quote", "POST", request).then((res) => {
        if (!live) return;
        if (res.ok) setQuoted({ key: requestKey, quote: res.data });
        else setRefused({ message: res.message, hint: res.hint });
      });
    }, own === null ? 0 : 350);
    return () => { live = false; clearTimeout(timer); };
    // requestKey stands for request, which is rebuilt every render.
  }, [requestKey]);

  const pay = async () => {
    if (!request) return;
    setBusy(true);
    setProblem(null);
    const res = await sendJson<{ url: string }>("/api/billing/load", "POST", { ...request, back: "/settings/plan" });
    if (res.ok) window.location.assign(res.data.url);
    else {
      setBusy(false);
      setProblem({ message: res.message, hint: res.hint });
    }
  };

  const line = (kind: string) => quote?.lines.find((l) => l.kind === kind)?.amountMinor ?? 0;
  // The credit this load adds, once it is quoted.
  const credit = quote?.creditMicroUsd ?? null;
  const buys = credit === null ? "" : worthWords(credit, billing.worth);
  const expiry = billing.summary.creditExpiry;
  // The fee and the total in one plain line (plan §5.2): the top-up fee is the same whatever the payment method.
  const fees = quote ? [line("topup-fee") > 0 ? `a ${money(line("topup-fee"), quote.currency)} top-up fee` : "", line("service-fee") > 0 ? `the Free plan's ${money(line("service-fee"), quote.currency)} service fee` : ""].filter(Boolean) : [];
  return (
    <div className="settings-plan" data-billing-view="add">
      <section className="settings-plan-section" aria-labelledby="add-credit">
        <h2 id="add-credit" className="label text-xs text-muted">Add credit</h2>
        <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="How much credit">
          {offered.map((value) => (
            <button key={value} type="button" role="radio" aria-checked={own === null && chosen === value} className={`chip cut ${own === null && chosen === value ? "chip-on" : ""}`} onClick={() => { setPick(value); setOwn(null); }}>{money(value, currency)}</button>
          ))}
          <label className={`chip cut settings-plan-own ${own !== null ? "chip-on" : ""}`} data-own-amount="">
            <span aria-hidden="true">{currencySymbol(currency)}</span>
            <input
              inputMode="decimal"
              autoComplete="off"
              aria-label={`Another amount, in ${currency.toUpperCase()}`}
              aria-invalid={refused !== null}
              aria-describedby={refused ? "own-amount-refused" : undefined}
              placeholder="Other"
              value={own ?? ""}
              maxLength={12}
              onFocus={() => setOwn((current) => current ?? "")}
              onBlur={() => setOwn((current) => (current === "" ? null : current))}
              onChange={(event) => setOwn(event.target.value)}
            />
          </label>
        </div>
        {refused ? <p id="own-amount-refused" className="text-xs text-[color:var(--blood-text)]" role="alert" data-amount-refused="">{refused.message} {refused.hint}</p> : (
          <>
            <p className={`text-sm transition-opacity ${request && !fresh && quote ? "opacity-60" : ""}`}>{credit === null ? <span className="text-muted">{own ? "Working out the credit…" : "Enter an amount."}</span> : <>{credits(credit)} credits{buys ? <span className="text-muted">, {buys}</span> : null}</>}</p>
            <p className={`settings-plan-total text-sm transition-opacity ${request && !fresh && quote ? "opacity-60" : ""}`} aria-busy={request !== null && !fresh} data-total="">
              {quote ? <>You pay <span className="font-mono font-semibold">{money(quote.totalMinor, quote.currency)}</span>{fees.length ? <span className="text-muted">, with {fees.join(" and ")}</span> : null}.</> : <span className="text-muted">{request ? "Working out the total…" : "\u00a0"}</span>}
            </p>
          </>
        )}
        <p className="settings-plan-note text-xs text-muted">
          {expiry.days === null ? "Credits don't expire" : `Credits expire ${expiry.days} days after purchase`} (<a className="underline underline-offset-2 hover:text-[color:var(--text)]" href={expiry.termsUrl} target="_blank" rel="noreferrer">Terms</a>).
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" className="btn-primary cut label min-h-11 w-fit px-8 text-sm" disabled={busy || !fresh || refused !== null} onClick={() => void pay()}>{busy ? "Opening…" : "Continue to payment"}</button>
          <button type="button" className="btn-quiet min-h-11" onClick={onBack}>Back</button>
        </div>
        <PayWays wallets={billing.summary.wallets} />
        {problem ? <ErrorLine message={problem.message} hint={problem.hint} /> : null}
      </section>
    </div>
  );
}

/** The total for `months`, rounded as the rule says, and its share off (hundredths of a percent); the server works it out again. */
function prepaidQuote(monthMinor: number, months: number, rule: NonNullable<PlanOffer["prepaid"]>): { totalMinor: number; offBps: number } {
  const offBps = rule.tiers.reduce((off, tier) => (months >= tier.from ? Math.max(off, tier.offBps) : off), 0);
  return { totalMinor: Math.round((monthMinor * months * (10_000 - offBps)) / 10_000 / rule.roundMinor) * rule.roundMinor, offBps };
}

type Cadence = PlanInterval | "ahead";

/**
 * Brings a plan card a link chose into view when it is not wholly in view already (a phone, where the cards stack). The
 * view starts on a clean edge one card gap under the page's header bar: the chosen card's top, or, where the page ends
 * too soon for that (the last card), the top of the nearest card above it that still leaves the chosen one wholly in view.
 * Instant when the person asks for less motion.
 */
function showCard(card: HTMLElement | null): void {
  if (!card) return;
  const pane = card.closest<HTMLElement>(".kit-canvas") ?? (document.scrollingElement as HTMLElement | null) ?? document.documentElement;
  const bar = card.closest(".kit-workspace")?.querySelector(".kit-canvas-header");
  const top = Math.max(bar?.getBoundingClientRect().bottom ?? 0, pane.getBoundingClientRect().top, 0);
  const bottom = Math.min(pane.getBoundingClientRect().bottom, window.innerHeight);
  const box = card.getBoundingClientRect();
  if (box.top >= top && box.bottom <= bottom) return;
  // The cards' own gap, so the card above ends right at the bar and nothing of it shows.
  const step = parseFloat(getComputedStyle(card.parentElement ?? card).rowGap) || 12;
  const room = pane.scrollHeight - pane.clientHeight - pane.scrollTop;
  const cards = Array.from(card.parentElement?.children ?? []).filter((el): el is HTMLElement => el instanceof HTMLElement);
  const earlier = cards.slice(0, cards.indexOf(card) + 1).reverse();
  // The first edge, from the chosen card up, that the page can scroll to and that keeps the chosen card wholly in view.
  const by = earlier.map(el => el.getBoundingClientRect().top - top - step).find(move => move <= room && box.bottom - move <= bottom) ?? Math.min(box.top - top - step, room);
  const behavior: ScrollBehavior = window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth";
  pane.scrollBy({ top: by, behavior });
}

/**
 * The plans side by side. A link may choose one plan and its billing (`PlanLink`): that plan is then the lifted one, its
 * button the one main action, and it is brought into view; the person still confirms it, and nothing is paid on opening.
 */
function ChoosePlan({ billing, link, onBack, onChanged }: { billing: Billing; link: PlanLink; onBack: () => void; onChanged: () => Promise<void> }) {
  const [cadence, setCadence] = useState<Cadence>(link.cadence);
  // Where several months at once are offered, how many; the plans share one rule.
  const rule = billing.plans.find((p) => p.prepaid)?.prepaid ?? null;
  const [months, setMonths] = useState(6);
  const [busy, setBusy] = useState<string | null>(null);
  const [problem, setProblem] = useState<Problem>(null);
  const current = billing.summary.plan;
  const best = billing.plans.reduce<PlanOffer | null>((top, p) => (p.monthlyCreditMicroUsd > (top?.monthlyCreditMicroUsd ?? 0) ? p : top), null);
  const ahead = cadence === "ahead" && rule !== null;
  const picked = link.plan;
  useEffect(() => {
    if (picked) showCard(document.getElementById(`plan-${picked}`)?.closest("article") ?? null);
  }, [picked]);

  const choose = async (plan: PlanOffer) => {
    setBusy(plan.id);
    setProblem(null);
    const body = ahead ? { planId: plan.id, interval: "month", months, back: "/settings/plan" } : { planId: plan.id, interval: cadence, back: "/settings/plan" };
    const res = await sendJson<{ url: string } | { changed: true }>("/api/billing/plan", "POST", body);
    if (!res.ok) {
      setBusy(null);
      setProblem({ message: res.message, hint: res.hint });
      return;
    }
    if ("url" in res.data) window.location.assign(res.data.url);
    else await onChanged();
  };

  return (
    <div className="settings-plan" data-billing-view="plans">
      <section className="settings-plan-section" aria-labelledby="choose-plan">
        <div className="settings-plan-head">
          <h2 id="choose-plan" className="label text-xs text-muted">Plans</h2>
          <div className="kit-view-switch" role="group" aria-label="How to pay">
            <button type="button" aria-pressed={cadence === "month"} onClick={() => setCadence("month")}>Monthly</button>
            <button type="button" aria-pressed={cadence === "year"} onClick={() => setCadence("year")}>Yearly <span className="settings-plan-save">Save 15%</span></button>
            {rule ? <button type="button" aria-pressed={cadence === "ahead"} onClick={() => setCadence("ahead")} data-pay-ahead="">Pay ahead</button> : null}
          </div>
        </div>
        {ahead ? (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-sm" data-ahead-months="">
            <span>Pay once for</span>
            <div className="w-40"><ChoiceSelect id="plan-months" value={months} options={Array.from({ length: rule.max - rule.min + 1 }, (_, i) => rule.min + i)} label={(n) => `${n} ${n === 1 ? "month" : "months"}`} onChange={setMonths} name="Months" /></div>
            <span className="text-muted">It doesn&apos;t renew.</span>
          </div>
        ) : null}
        <div className="settings-plan-cards">
          {billing.plans.map((plan) => {
            const subscribe = cadence !== "ahead" ? cadence : null;
            // A plan bought for some months can be followed by a subscription or more months.
            const mine = plan.id === current.id && (plan.prices === null || (!current.paidAhead && subscribe !== null && current.interval === subscribe));
            const quote = ahead && plan.prices ? prepaidQuote(plan.prices.month, months, rule) : null;
            const price = plan.prices ? (quote ? quote.totalMinor / months : cadence === "year" ? plan.prices.year / 12 : plan.prices.month) : 0;
            const struck = plan.prices && (cadence === "year" || (quote !== null && quote.offBps > 0)) ? plan.prices.month : null;
            // The plan a link chose is lifted in place of the best value, so its button is the one main action.
            const lifted = (picked ?? best?.id) === plan.id;
            const label = mine ? "Your plan" : busy === plan.id ? "Opening…"
              : quote ? `Pay for ${months} ${months === 1 ? "month" : "months"}`
              : current.paidAhead && plan.id === current.id && current.endsAt ? `Subscribe from ${day(current.endsAt)}`
              : `Choose ${plan.name}`;
            const subline = !plan.prices ? "Nothing to pay for the plan"
              : quote ? `A month, ${money(quote.totalMinor, plan.currency)} once for ${months} ${months === 1 ? "month" : "months"}${quote.offBps > 0 ? `, ${quote.offBps / 100}% off` : ""}`
              : cadence === "year" ? `A month, ${money(plan.prices.year, plan.currency)} billed once a year` : "A month, billed monthly";
            return (
              <article key={plan.id} className="settings-plan-card" data-best={lifted || undefined} aria-labelledby={`plan-${plan.id}`}>
                <div className="flex items-center justify-between gap-2">
                  <h3 id={`plan-${plan.id}`} className="text-sm font-semibold">{plan.name}</h3>
                  {best?.id === plan.id ? <span className="settings-plan-badge">Best value</span> : null}
                </div>
                <p className="text-xs text-muted">{plan.blurb}</p>
                <p className="settings-plan-price">
                  {struck !== null ? <s className="text-sm text-muted">{money(struck, plan.currency)}</s> : null}
                  <span className="font-mono">{money(monthly(price, plan.currency), plan.currency)}</span>
                </p>
                <p className="text-xs text-muted">{subline}</p>
                <button
                  type="button"
                  className={`${lifted && !mine ? "btn-primary" : "btn-outline"} cut label min-h-11 text-sm`}
                  disabled={mine || busy !== null || billing.summary.cannotPay !== null || (ahead && !plan.prices)}
                  onClick={() => void choose(plan)}
                >
                  {label}
                </button>
                <ul className="settings-plan-gets">
                  {plan.monthlyCreditMicroUsd > 0 ? <li>{formatCredits(plan.monthlyCreditMicroUsd)} every month{worthWords(plan.monthlyCreditMicroUsd, billing.worth, { imagesOnly: true }) ? ` (${worthWords(plan.monthlyCreditMicroUsd, billing.worth, { imagesOnly: true })})` : ""}</li> : null}
                  <li>{room(plan.storageBytes)} of storage</li>
                  <li>{plan.loadFeeBps > 0 ? `${plan.loadFeeBps / 100}% service fee on credit loads, at most ${dollars(plan.loadFeeCapMicroUsd)}` : "No service fee on credit loads"}</li>
                </ul>
              </article>
            );
          })}
        </div>
        <p className="text-xs text-muted">{ahead ? "The months follow any time you already have on the plan." : "A plan renews until you cancel it, then runs to the end of what you paid for."}</p>
        <PayWays wallets={billing.summary.wallets} />
        <button type="button" className="btn-quiet settings-plan-back min-h-11 w-fit" onClick={onBack}>Back</button>
        {problem ? <ErrorLine message={problem.message} hint={problem.hint} /> : null}
      </section>
    </div>
  );
}

const BELOW = [100, 200, 500, 1000].map((n) => n * 10_000);

function AutoCredit({ summary, onChanged }: { summary: BillingSummary; onChanged: () => Promise<unknown> }) {
  const auto = summary.autoReload;
  const [enabled, setEnabled] = useState(auto?.enabled ?? false);
  const [below, setBelow] = useState(auto?.belowMicroUsd ?? 2_000_000);
  // The amount and the monthly limit are in the person's currency, chosen from what the service offers there.
  const [amount, setAmount] = useState(auto?.amountMinor ?? 0);
  const [limit, setLimit] = useState(auto?.monthlyLimitMinor ?? 0);
  const inCurrency = (minor: number) => money(minor, auto?.currency ?? summary.currency);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<Problem>(null);

  const save = async () => {
    setBusy(true);
    setProblem(null);
    const res = await sendJson("/api/billing/auto-reload", "POST", { enabled, belowMicroUsd: below, amountMinor: amount, monthlyLimitMinor: limit });
    setBusy(false);
    if (!res.ok) setProblem({ message: res.message, hint: res.hint });
    else await onChanged();
  };

  return (
    <details className="disclosure" data-billing-auto="" id="automatic-loads">
      <summary className="label text-xs text-muted">Add credit automatically{auto?.enabled ? " · On" : ""}</summary>
      <div className="disclosure-body">
        {!auto ? <p className="text-xs text-muted">Add credit once to turn this on. It uses the card of your last payment.</p> : (
          <>
            <label className="settings-switch">
              <input type="checkbox" role="switch" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} />
              <span className="text-sm">Add credit when it runs low</span>
            </label>
            <div className="grid gap-3 sm:grid-cols-3">
              <div className="flex flex-col gap-2">
                <FieldLabel htmlFor="auto-below">When credit drops below</FieldLabel>
                <ChoiceSelect id="auto-below" value={below} options={BELOW} label={(v) => `${credits(v)} credits`} onChange={setBelow} />
              </div>
              <div className="flex flex-col gap-2">
                <FieldLabel htmlFor="auto-amount">Add</FieldLabel>
                <ChoiceSelect id="auto-amount" value={amount} options={summary.loadAmounts} label={inCurrency} onChange={setAmount} />
              </div>
              <div className="flex flex-col gap-2">
                <FieldLabel htmlFor="auto-limit">Most in a month</FieldLabel>
                <ChoiceSelect id="auto-limit" value={limit} options={auto.monthlyLimitChoices} label={inCurrency} onChange={setLimit} />
              </div>
            </div>
            <p className="text-xs text-muted">At most once a day, on {summary.card ? `your ${cardBrand(summary.card.brand)} ending ${summary.card.last4}` : "your saved card"}.</p>
            {auto.paused === "limit" ? <p className="text-xs text-muted">This month&apos;s limit is reached. It starts again next month.</p> : null}
            <button type="button" className="btn-outline cut label min-h-11 w-fit px-5 text-sm" disabled={busy} onClick={() => void save()}>{busy ? "Saving…" : "Save"}</button>
            {problem ? <ErrorLine message={problem.message} hint={problem.hint} /> : null}
          </>
        )}
      </div>
    </details>
  );
}

/** A pick from a few numbers, with the app's own Select; a saved value that is no longer offered stays listed. */
function ChoiceSelect({ id, value, options, label, onChange, name }: { id: string; value: number; options: number[]; label: (v: number) => string; onChange: (v: number) => void; name?: string }) {
  const all = options.includes(value) ? options : [...options, value].sort((a, b) => a - b);
  return <Select id={id} value={String(value)} options={all.map((v) => ({ value: String(v), label: label(v) }))} onChange={(v) => onChange(Number(v))} ariaLabel={name} />;
}
