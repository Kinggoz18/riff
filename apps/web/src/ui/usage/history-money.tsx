"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useLedgerChange } from "./usage-events";
import { formatCredits, formatPrice, jobModel, paidAmount, type Statement, type StatementLine, type StorageDetail } from "@riff/core";
import { deployment } from "@/brand";
import { historyKindLabel } from "@/history-target";
import { getJson } from "@/settings/api";
import { EmptyState } from "@/ui/kit";
import { PageControls, useCursorPages } from "@/ui/page-controls";
import { money } from "@/ui/pay-money";
import { PriceAmount } from "@/ui/price-line";

/**
 * History where people pay from a balance (`deployment.history` "charges"): what a take cost and why, the person's statement
 * (Balance) and what fills their storage (Storage). Work is priced as everywhere else (`formatPrice`: credits online), and
 * money the person paid is in their own currency.
 */

type Charge = { id: string; model: string; units?: number; unit?: string; costMicroUsd: number; costSource: "reported" | "settling" | "not_reported"; estimateMicroUsd: number | null; freeMicroUsd?: number };

/** A failed take's charges are given back: it reads "Refunded", or "Not charged" when nothing was charged. */
export function RefundWord({ refund }: { refund: "refunded" | "not-charged" }) {
  return <span className="font-mono text-muted" data-history-refund={refund}>{refund === "refunded" ? "Refunded" : "Not charged"}</span>;
}

function unitWords(units: number, unit: string): string {
  const n = Number.isInteger(units) ? units.toLocaleString("en-US") : String(Math.round(units * 100) / 100);
  const name = unit.replace(/_/g, " ");
  return `${n} ${units === 1 || name.endsWith("s") ? name : `${name}s`}`;
}

/** What a take cost, call by call: unit × quantity × price, or "Free generation", or how a failed take was settled. */
export function ChargeLines({ charges, refund, cancelled = false }: { charges: Charge[]; refund: "refunded" | "not-charged" | null; cancelled?: boolean }) {
  if (!charges.length) return refund ? <p className="text-sm text-muted">{refund === "refunded" ? "It failed, so what it cost went back to your balance." : cancelled ? "It was cancelled before anything was charged." : "It failed before anything was charged."}</p> : null;
  return <section className="history-cost-lines" aria-label="What it cost">
    <p className="label field-label">What it cost</p>
    <ul>{charges.map((charge) => {
      const paid = paidAmount({ costSource: charge.costSource, costMicroUsd: charge.costMicroUsd, estimateMicroUsd: charge.estimateMicroUsd, freeMicroUsd: charge.freeMicroUsd ?? 0 });
      const each = charge.units && charge.units > 0 && paid.microUsd > 0 ? paid.microUsd / charge.units : null;
      return <li key={charge.id}>
        <span className="history-cost-what">
          <span>{jobModel(deployment, charge.model)}</span>
          {charge.units && charge.unit && each !== null && charge.units !== 1 ? <span className="text-muted">{unitWords(charge.units, charge.unit)} × {formatPrice(Math.round(each))}</span> : charge.units && charge.unit ? <span className="text-muted">{unitWords(charge.units, charge.unit)}</span> : null}
        </span>
        {/* A call nobody priced or reported is never shown as costing nothing. */}
        <PriceAmount microUsd={paid.microUsd} estimated={paid.estimated} free={paid.free} unreported={charge.costSource !== "reported"} />
      </li>;
    })}</ul>
    {refund === "refunded" ? <p className="text-sm text-muted">It failed, so this went back to your balance.</p> : null}
  </section>;
}

const LINE_WORDS: Record<StatementLine["kind"], string> = {
  load: "Credit added",
  fee: "Fee",
  plan: "Plan payment",
  "plan-credit": "Monthly plan credit",
  charge: "Charged",
  refund: "Refunded",
  correction: "Balance corrected",
  lapsed: "Credit expired",
};

function lineTitle(line: StatementLine): string {
  const kind = line.job ? historyKindLabel(line.job.kind as Parameters<typeof historyKindLabel>[0]) ?? "Job" : null;
  if (line.kind === "charge") return kind ?? "Charged";
  if (line.kind === "refund") return kind ? `${kind} refunded` : "Refunded";
  return LINE_WORDS[line.kind];
}

function signedCredits(microUsd: number): string {
  return `${microUsd > 0 ? "+" : "−"}${formatCredits(Math.abs(microUsd))}`;
}

const dayOf = (at: string) => new Date(at).toLocaleDateString(undefined, { weekday: "long", month: "short", day: "numeric", year: "numeric" });

export function HistoryBalance() {
  const [page, setPage] = useState<Statement | null>(null);
  const [failed, setFailed] = useState(false);
  const [loading, setLoading] = useState(true);
  const [revision, refresh] = useState(0);
  // A charge recorded or settled while the statement is open shows its settled amount.
  useLedgerChange(() => refresh((v) => v + 1));
  const pager = useCursorPages("balance");
  const { cursor, accept } = pager;
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    void getJson<Statement>(`/api/billing/statement${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ""}`, { signal: controller.signal }).then((got) => {
      if (controller.signal.aborted) return;
      setFailed(!got.ok);
      if (got.ok) { setPage(got.data); accept(got.data.nextCursor); }
      setLoading(false);
    }).catch(() => { if (!controller.signal.aborted) { setFailed(true); setLoading(false); } });
    return () => controller.abort();
  }, [cursor, revision, accept]);
  if (failed) return <EmptyState action={<button type="button" className="btn-quiet" onClick={() => refresh((v) => v + 1)}>Try again</button>}>Your balance could not be loaded.</EmptyState>;
  if (loading && !page) return <EmptyState><span role="status">Loading your balance…</span></EmptyState>;
  if (!page?.lines.length) return <EmptyState action={<Link href="/settings/plan" className="btn-quiet min-h-11 inline-flex items-center">Add credit</Link>}>Nothing on your balance yet.</EmptyState>;
  const groups = new Map<string, StatementLine[]>();
  for (const line of page.lines) groups.set(dayOf(line.at), [...(groups.get(dayOf(line.at)) ?? []), line]);
  return <>
    {[...groups].map(([day, lines]) => <section key={day} className="history-day" aria-label={day}>
      <h2 className="label text-muted">{day}</h2>
      <ul>{lines.map((line) => <li key={line.id} className="history-line" data-statement-line={line.kind}>
        <span className="history-line-what">
          <span>{lineTitle(line)}</span>
          {line.note ? <span className="text-sm text-muted">{line.note}</span> : null}
        </span>
        <span className="history-line-amount font-mono">
          {line.creditMicroUsd !== 0 ? <span data-sign={line.creditMicroUsd < 0 ? "minus" : "plus"}>{signedCredits(line.creditMicroUsd)}{line.estimated ? " est." : ""}</span> : null}
          {line.paid ? <span className="text-muted" data-paid="">{money(line.paid.minor, line.paid.currency)} paid</span> : null}
        </span>
      </li>)}</ul>
    </section>)}
    {pager.hasPrev || pager.hasNext ? <PageControls page={pager.page} hasPrev={pager.hasPrev} hasNext={pager.hasNext} busy={loading} onPrev={pager.goPrev} onNext={pager.goNext} /> : null}
  </>;
}

function room(bytes: number): string {
  if (bytes < 1024 ** 2) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  if (bytes < 1024 ** 3) return `${Math.round(bytes / 1024 ** 2)} MB`;
  const gb = bytes / 1024 ** 3;
  return `${gb >= 10 ? Math.round(gb) : Math.round(gb * 10) / 10} GB`;
}

const KIND_WORDS: Record<string, string> = { image: "Picture", video: "Clip", audio: "Sound" };

export function HistoryStorage() {
  const [detail, setDetail] = useState<StorageDetail | null>(null);
  const [failed, setFailed] = useState(false);
  const [revision, refresh] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    void getJson<StorageDetail>("/api/billing/storage", { signal: controller.signal }).then((got) => {
      if (controller.signal.aborted) return;
      setFailed(!got.ok);
      if (got.ok) setDetail(got.data);
    }).catch(() => { if (!controller.signal.aborted) setFailed(true); });
    return () => controller.abort();
  }, [revision]);
  if (failed) return <EmptyState action={<button type="button" className="btn-quiet" onClick={() => refresh((v) => v + 1)}>Try again</button>}>Your storage could not be loaded.</EmptyState>;
  if (!detail) return <EmptyState><span role="status">Loading your storage…</span></EmptyState>;
  const used = Math.min(100, Math.round((detail.usedBytes / detail.quotaBytes) * 100));
  return <div className="history-storage">
    <section className="settings-plan-section" aria-label="Storage used">
      <p className="settings-plan-name"><span>{room(detail.usedBytes)} of {room(detail.quotaBytes)} used</span></p>
      <div className="settings-plan-meter" role="meter" aria-label="Storage used" aria-valuemin={0} aria-valuemax={100} aria-valuenow={used} data-full={used >= 100 || undefined}><span style={{ width: `${used}%` }} /></div>
      {used >= 100 ? <p className="text-xs text-muted">Your {room(detail.quotaBytes)} is full. Delete something below, or <Link className="underline underline-offset-2" href="/settings/plan">get more room</Link>.</p>
        : used >= 80 ? <p className="text-xs text-muted">Nearly full. Delete what you no longer need, or <Link className="underline underline-offset-2" href="/settings/plan">get more room</Link>.</p> : null}
    </section>
    {detail.largest.length ? <section className="history-day" aria-label="Largest files">
      <h2 className="label text-muted">Largest files</h2>
      <ul>{detail.largest.map((file) => <li key={file.assetId} className="history-line">
        <span className="history-line-what">
          <Link className="history-line-link" href={`/library?id=${encodeURIComponent(file.assetId)}`}>{file.name || KIND_WORDS[file.kind] || "File"}</Link>
          <span className="text-sm text-muted">{KIND_WORDS[file.kind] ?? "File"} · {new Date(file.createdAt).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" })}</span>
        </span>
        <span className="history-line-amount font-mono">{room(file.bytes)}</span>
      </li>)}</ul>
      <p className="text-xs text-muted history-storage-note">Open a file in Assets to delete it and free up space.</p>
    </section> : <EmptyState>No files yet.</EmptyState>}
  </div>;
}
