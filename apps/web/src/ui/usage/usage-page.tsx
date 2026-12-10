"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useLedgerChange } from "./usage-events";
import { jobModel, OUTCOME_LABELS, shortModelName } from "@riff/core";
import { deployment } from "@/brand";
import type { readHistory, readHistoryTake } from "@/composition";
import { HISTORY_KIND_FILTERS, historyKind, historyKindLabel, historyRange, historyStatus, type HistoryKind, type HistoryRange, type HistoryStatus, type HistoryTab } from "@/history-target";
import { getJson } from "@/settings/api";
import { Canvas, CanvasHeader, EmptyState, Inspector, StatusDot, TakeReview, TakeSent, Workspace, useAppFrame } from "@/ui/kit";
import { AssetPicture } from "@/ui/library/asset-details";
import { PageControls, useCursorPages } from "@/ui/page-controls";
import { PriceAmount, SettledPrice } from "@/ui/price-line";
import { Select } from "@/ui/select";
import { MediaPreviewButton } from "@/ui/media-preview";
import { VideoThumbnail } from "@/ui/video-thumbnail";
import { ChargeLines, HistoryBalance, HistoryStorage, RefundWord } from "./history-money";
import { FailureReport } from "@/ui/failure-report";

type History = Awaited<ReturnType<typeof readHistory>>;
type Take = NonNullable<Awaited<ReturnType<typeof readHistoryTake>>>;
const rangeOptions = [{ value: "7", label: "7 days" }, { value: "30", label: "30 days" }, { value: "all", label: "All time" }];
const rangeNames: Record<HistoryRange, string> = { "7": "This week", "30": "Last 30 days", all: "All time" };
const kindOptions = [{ value: "", label: "All kinds" }, ...HISTORY_KIND_FILTERS.map((k) => ({ value: k.id, label: k.label }))];
const statusOptions = [{ value: "", label: "Any status" }, { value: "done", label: "Done" }, { value: "failed", label: "Failed" }, { value: "cancelled", label: "Cancelled" }];
const TABS: Array<[HistoryTab, string]> = [["takes", "Takes"], ["balance", "Balance"], ["storage", "Storage"]];

// Where History shows only what was paid for, it also has the person's statement and storage, and filters takes by kind and status.
const charges = deployment.history === "charges";

type View = { range: HistoryRange; kind: HistoryKind | null; status: HistoryStatus | null; tab: HistoryTab };

function historyHref(view: View, job?: string | null) {
  const params = new URLSearchParams();
  if (view.tab !== "takes") params.set("tab", view.tab);
  if (view.range !== "7") params.set("range", view.range);
  if (view.kind) params.set("kind", view.kind);
  if (view.status) params.set("status", view.status);
  if (job) params.set("job", job);
  return `/usage${params.size ? `?${params}` : ""}`;
}

function rowDay(at: string) {
  const day = new Date(at);
  return day.toLocaleDateString(undefined, { weekday: "long", month: "short", day: "numeric", year: "numeric" });
}

export function UsagePage({ initialRange, initialJobId = null, initialKind = null, initialStatus = null, initialTab = "takes" }: { initialRange: HistoryRange; initialJobId?: string | null; initialKind?: HistoryKind | null; initialStatus?: HistoryStatus | null; initialTab?: HistoryTab }) {
  const { ready, update } = useAppFrame();
  const [range, setRange] = useState(initialRange);
  const [kind, setKind] = useState(charges ? initialKind : null);
  const [status, setStatus] = useState(charges ? initialStatus : null);
  const [tab, setTab] = useState<HistoryTab>(charges ? initialTab : "takes");
  const [result, setResult] = useState<History | null>(null);
  const [selectedId, setSelectedId] = useState(initialJobId);
  const [detail, setDetail] = useState<{ id: string; take: Take | null } | null>(null);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [chart, setChart] = useState(false);
  const [revision, refresh] = useState(0);
  // A cost recorded or settled while History is open updates its totals and takes, as it updates the header.
  useLedgerChange(() => refresh(value => value + 1));
  const pager = useCursorPages(`${range}:${kind ?? ""}:${status ?? ""}`);
  const { cursor, accept } = pager;
  const view: View = { range, kind, status, tab };

  useEffect(() => {
    const controller = new AbortController();
    const params = new URLSearchParams({ range });
    if (kind) params.set("kind", kind);
    if (status) params.set("status", status);
    if (cursor) params.set("cursor", cursor);
    setLoading(true);
    void getJson<History>(`/api/history?${params}`, { signal: controller.signal }).then(got => {
      if (controller.signal.aborted) return;
      setFailed(!got.ok);
      if (got.ok) { setResult(got.data); accept(got.data.nextCursor); }
      setLoading(false);
    }).catch(() => { if (!controller.signal.aborted) { setFailed(true); setLoading(false); } });
    return () => controller.abort();
  }, [range, kind, status, cursor, revision, accept]);

  useEffect(() => {
    if (!selectedId) return;
    const controller = new AbortController();
    const id = selectedId;
    void getJson<Take>(`/api/history?job=${encodeURIComponent(id)}`, { signal: controller.signal }).then(got => {
      if (!controller.signal.aborted) setDetail({ id, take: got.ok ? got.data : null });
    }).catch(() => { if (!controller.signal.aborted) setDetail({ id, take: null }); });
    return () => controller.abort();
  }, [selectedId, revision]);
  useEffect(() => { if (ready && selectedId) update({ inspector: true, tab: "review" }, false); }, [ready, selectedId, update]);

  const groups = new Map<string, History["items"]>();
  for (const row of result?.items ?? []) {
    const day = rowDay(row.at);
    const rows = groups.get(day) ?? [];
    rows.push(row);
    groups.set(day, rows);
  }
  const summary = result?.summary;
  const take = detail?.id === selectedId ? detail.take : undefined;
  function chooseRange(raw: string) {
    const next = historyRange(raw);
    setRange(next);
    window.history.replaceState(null, "", historyHref({ ...view, range: next }, selectedId));
  }
  function chooseKind(raw: string) {
    const next = historyKind(raw);
    setKind(next);
    window.history.replaceState(null, "", historyHref({ ...view, kind: next }, selectedId));
  }
  function chooseStatus(raw: string) {
    const next = historyStatus(raw);
    setStatus(next);
    window.history.replaceState(null, "", historyHref({ ...view, status: next }, selectedId));
  }
  function chooseTab(next: HistoryTab) {
    setTab(next);
    window.history.replaceState(null, "", historyHref({ ...view, tab: next }, next === "takes" ? selectedId : null));
  }
  function selectTake(id: string) {
    setSelectedId(id);
    update({ inspector: true, tab: "review" }, false);
    window.history.replaceState(null, "", historyHref(view, id));
  }
  const links = take ? <div className="history-detail-actions">
    {take.destination ? <Link className="btn-quiet" href={take.destination.href}>{take.destination.label}</Link> : null}
    {take.preview ? <a className="btn-quiet" href={`/api/media/${encodeURIComponent(take.preview.id)}?download=1`}>Download</a> : null}
  </div> : null;
  const detailState = selectedId ? <p role={take === null ? "alert" : "status"} className="text-muted">{take === null ? "That take could not be loaded." : "Loading the take…"}</p> : <p className="text-muted">Select a take to review it.</p>;
  const summaryLine = <div className="history-summary" data-history-summary="">
    <span>{rangeNames[range]} {summary ? <PriceAmount microUsd={summary.microUsd} estimated={summary.estimated} /> : null}</span>
    {summary ? <span className="history-summary-count"><span className="history-summary-separator" aria-hidden="true">· </span>{summary.takes} {summary.takes === 1 ? "take" : "takes"} · {summary.failed} failed{summary.failed > 0 && summary.noCharge ? <span className="history-no-charge"> (no charge)</span> : null}</span> : null}
  </div>;
  const tabs = charges ? <div className="kit-view-switch history-tabs" role="tablist" aria-label="History">
    {TABS.map(([id, label]) => <button key={id} type="button" role="tab" aria-selected={tab === id} onClick={() => chooseTab(id)}>{label}</button>)}
  </div> : null;
  const filters = (where: "wide" | "narrow") => <>
    <Select id={`history-kind-${where}`} ariaLabel="Kind" value={kind ?? ""} options={kindOptions} onChange={chooseKind} className="history-range" />
    <Select id={`history-status-${where}`} ariaLabel="Status" value={status ?? ""} options={statusOptions} onChange={chooseStatus} className="history-range" />
  </>;
  const takeActions = <>
    <Select id="history-range" ariaLabel="Range" value={range} options={rangeOptions} onChange={chooseRange} className="history-range" />
    {charges ? <span className="history-filters-wide contents">{filters("wide")}</span> : <button type="button" className="history-chart-toggle btn-quiet min-h-11" aria-pressed={chart} onClick={() => setChart(value => !value)}>Chart</button>}
  </>;

  if (charges && tab !== "takes") return <Workspace className="history-workspace">
    <CanvasHeader title="History" hideInspector actions={tab === "balance" ? <a className="btn-quiet history-download" href="/api/billing/statement?format=csv" download><span className="history-download-long">Download statement</span><span className="history-download-short">Download</span></a> : null}>{tabs}</CanvasHeader>
    <Canvas label="History canvas" className="history-canvas">
      <div className="history-column">{tab === "balance" ? <HistoryBalance /> : <HistoryStorage />}</div>
    </Canvas>
  </Workspace>;

  return <Workspace className="history-workspace">
    <CanvasHeader title="History" hideInspector actions={takeActions}>
      {charges ? tabs : summaryLine}
    </CanvasHeader>
    <Canvas label="History canvas" className="history-canvas">
      <div className="history-column">
        {charges ? <><div className="history-filters-narrow">{filters("narrow")}</div>{summaryLine}</> : null}
        {chart && result && !charges ? <UsageChart daily={result.daily} accuracy={result.accuracy} /> : null}
        {failed ? <EmptyState action={<button type="button" className="btn-quiet" onClick={() => refresh(value => value + 1)}>Try again</button>}>History could not be loaded.</EmptyState>
          : loading && !result ? <EmptyState><span role="status">Loading history…</span></EmptyState>
          : groups.size ? [...groups].map(([day, list]) => <section key={day} className="history-day" aria-label={day}>
            <h2 className="label text-muted">{day}</h2>
            <ul>{list.map(row => {
              const second = charges ? (row.kind ? historyKindLabel(row.kind) : null) ?? "" : row.model ? shortModelName(jobModel(deployment, row.model)) : "—";
              const cells = <>
                <div className="history-thumb">{row.preview ? row.preview.video ? <VideoThumbnail assetId={row.preview.id} hasPoster={row.preview.hasPoster} className="h-full w-full" /> : <AssetPicture id={row.preview.id} /> : <span aria-hidden="true">·</span>}</div>
                <span className="history-row-name" title={row.title}>{row.title}</span>
                <StatusDot status={charges && row.status === "cancelled" ? "Cancelled" : OUTCOME_LABELS[row.outcome]} />
                <span className="history-model font-mono" title={!charges && row.model ? jobModel(deployment, row.model) : undefined}>{second}</span>
                <span className="history-cost" data-history-cost="">{row.refund ? <RefundWord refund={row.refund} /> : <PriceAmount {...row.cost} />}</span>
              </>;
              return <li key={row.id} className="history-row" data-history-row={row.id}>
                {row.jobId ? <Link href={historyHref(view, row.jobId)} className="history-row-cells" aria-current={row.id === selectedId ? "true" : undefined} onClick={event => {
                  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
                  event.preventDefault(); selectTake(row.jobId!);
                }}>{cells}</Link> : <div className="history-row-cells">{cells}</div>}
              </li>;
            })}</ul>
          </section>) : <EmptyState action={kind || status ? undefined : <Link href="/generate" className="btn-quiet min-h-11 inline-flex items-center">Make a take</Link>}>{kind || status ? "No takes match." : "No takes yet."}</EmptyState>}
        {!failed && (pager.hasPrev || pager.hasNext) ? <PageControls page={pager.page} hasPrev={pager.hasPrev} hasNext={pager.hasNext} busy={loading} onPrev={pager.goPrev} onNext={pager.goNext} /> : null}
      </div>
    </Canvas>
    <Inspector name="Take details" availableTabs={charges ? ["review"] : ["sent", "review"]}
      sent={charges ? null : take ? <div className="history-detail">
        {take.title === take.sent.words || take.title === take.sent.prompt ? null : <p className="history-detail-title">{take.title}</p>}
        {take.sent.prompt || take.sent.words ? <TakeSent {...take.sent} /> : <p className="text-muted">This take has no saved model request.</p>}
        {links}
      </div> : detailState}
      review={take ? <div className="history-detail">
        {take.preview ? <MediaPreviewButton className="asset-preview" assetId={take.preview.id} kind={take.preview.video ? "video" : "image"} name={take.title}><AssetPicture id={take.preview.id} video={take.preview.video} hasPoster={take.preview.hasPoster} /></MediaPreviewButton> : null}
        <p className="history-detail-title">{take.title}</p>
        <div className="history-detail-actions"><StatusDot status={charges && take.status === "cancelled" ? "Cancelled" : OUTCOME_LABELS[take.outcome]} />{take.refund ? <RefundWord refund={take.refund} /> : <PriceAmount {...take.cost} />}</div>
        {take.model ? <p className={charges ? "text-muted" : "font-mono text-muted"}>{jobModel(deployment, take.model)}</p> : null}
        {charges ? null : <p className="font-mono text-muted" data-history-job="">{take.jobId}</p>}
        {take.error ? <p>{take.error.message} {take.error.hint}</p> : null}
        {take.status === "failed" && take.jobId ? <FailureReport key={take.jobId} jobId={take.jobId} /> : null}
        {charges && (take.sent.words || take.sent.prompt) && take.title !== (take.sent.words || take.sent.prompt) ? <div className="history-asked"><p className="label field-label">You asked for</p><p>{take.sent.words || take.sent.prompt}</p></div> : null}
        {take.qa ? <TakeReview jobId={take.jobId} status={take.status} qa={take.qa} onChange={() => refresh(value => value + 1)} readOnly /> : null}
        {links}
        {charges ? <ChargeLines charges={take.charges} refund={take.refund} cancelled={take.status === "cancelled"} />
          : take.charges.length ? <details className="history-charges"><summary className="btn-quiet">Recorded calls</summary>
            <ul>{take.charges.map(charge => <li key={charge.id}><span>{charge.model ? jobModel(deployment, charge.model) : null}</span><SettledPrice microUsd={charge.costMicroUsd} source={charge.costSource} estimate={charge.estimateMicroUsd} free={charge.freeMicroUsd} /></li>)}</ul>
          </details> : null}
      </div> : detailState} />
  </Workspace>;
}

function UsageChart({ daily, accuracy }: { daily: History["daily"]; accuracy: History["accuracy"] }) {
  const max = Math.max(1, ...daily.map(day => day.microUsd));
  const calls = daily.reduce((sum, day) => sum + day.calls, 0);
  const unreported = daily.reduce((sum, day) => sum + day.unreported, 0);
  return <section className="history-chart" aria-label="Daily spend">
    <header><h2 className="text-sm font-semibold">Daily spend</h2><p className="text-muted">{calls} {calls === 1 ? "call" : "calls"}{unreported ? ` · ${unreported} with no reported cost` : ""}</p></header>
    {daily.length ? <>
      <p className="text-muted">Costs by day in UTC. Missing reports use the listed estimate when available.</p>
      <div className="usage-chart" role="img" aria-label="Daily spend. Exact amounts follow in the chart data.">
        {daily.map(day => <div key={day.day} className="usage-chart-column">
          <span className="usage-chart-value"><PriceAmount microUsd={day.microUsd} /></span>
          <div className="usage-chart-well"><div className="usage-chart-bar" style={{ height: `${day.microUsd / max * 100}%` }} /></div>
          <span className="font-mono text-muted">{day.day.slice(5)}</span>
        </div>)}
      </div>
      <details className="history-charges"><summary className="btn-quiet">Chart data</summary>
        <div className="overflow-x-auto"><table className="w-full text-left text-sm"><caption className="sr-only">Daily spend in UTC</caption><thead><tr><th scope="col">Day</th><th scope="col">Calls</th><th scope="col">Cost</th><th scope="col">Estimated</th><th scope="col">Unreported</th></tr></thead><tbody>{daily.map(day => <tr key={day.day}><th scope="row" className="py-2 font-mono font-normal">{day.day}</th><td>{day.calls}</td><td><PriceAmount microUsd={day.microUsd} /></td><td><PriceAmount microUsd={day.estimatedMicroUsd} /></td><td>{day.unreported}</td></tr>)}</tbody></table></div>
      </details>
      {accuracy.length ? <details className="history-charges"><summary className="btn-quiet">Estimate accuracy</summary><ul>{accuracy.map(row => <li key={row.model}><span>{jobModel(deployment, row.model)} · {row.rows} {row.rows === 1 ? "call" : "calls"}</span><span>Listed <PriceAmount microUsd={row.estimateMicroUsd} /> · Reported <PriceAmount microUsd={row.reportedMicroUsd} /></span></li>)}</ul></details> : null}
    </> : <p className="text-muted">No recorded spend in this range.</p>}
  </section>;
}
