"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { Dialog } from "@/ui/dialog";
import { PriceAmount } from "@/ui/price-line";
import { getJson } from "@/settings/api";
import { UsageHeaderTotal, usageTotalText } from "@/ui/usage/header-total";
import { useUsageTotal } from "@/ui/usage/usage-events";
import { useProviderKeys } from "./provider-pill";

type Outcome = "queued" | "working" | "ready" | "needs_you" | "failed";
type Row = { id: string; kind: string; outcome: Outcome; label: string; work: string; createdAt: string; href: string };
type Activity = { items: Row[]; working: number; attention: number; spent: { todayMicroUsd: number; weekMicroUsd: number } };

/** The status as a dot plus a word, never colour alone. */
export function StatusDot({ outcome, label }: { outcome: Outcome; label: string }) {
  return (
    <span className="status-dot-word">
      <span aria-hidden="true" className={`status-dot status-dot-${outcome}`} />
      {label}
    </span>
  );
}

function connectedCount(keys: { fal: boolean; replicate: boolean } | null): number {
  if (!keys) return 0;
  return Number(keys.fal) + Number(keys.replicate);
}

/** One button in the top bar: provider health, connected count, and Spent. It opens the tray; nothing is polled while the tray is closed. */
export function ActivityButton() {
  const [open, setOpen] = useState(false);
  const usage = useUsageTotal();
  const keys = useProviderKeys();
  const running = usage?.running === true;
  const connected = connectedCount(keys);
  const health = keys === null ? "idle" : connected > 0 ? "on" : "off";
  const connection = keys === null ? "" : connected === 0 ? " No provider connected." : connected === 1 ? " Provider connected." : " Providers connected.";
  const name = `Activity. ${running ? "Working. " : ""}${connected} · ${usageTotalText(usage)} spent.${connection}`;
  return (
    <>
      <button type="button" className="activity-button" aria-label={name} aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(true)}>
        <span aria-hidden="true" className={`status-dot status-dot-${health === "on" ? "ready" : health === "off" ? "failed" : "idle"}`} data-provider-health={health} />
        <span className="activity-count font-mono" data-activity-count data-health={health}>{connected}</span>
        <span aria-hidden="true" className="text-muted">·</span>
        <span className="activity-spent"><UsageHeaderTotal /></span>
      </button>
      {open ? <ActivityTray onClose={() => setOpen(false)} /> : null}
    </>
  );
}

function ActivityTray({ onClose }: { onClose: () => void }) {
  const [data, setData] = useState<Activity | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "error">("loading");
  const running = useUsageTotal()?.running === true;

  useEffect(() => {
    const controller = new AbortController();
    void getJson<Activity>("/api/activity", { signal: controller.signal }).then(got => {
      if (controller.signal.aborted) return;
      if (got.ok) { setData(got.data); setState("ready"); } else setState("error");
    }).catch(() => { if (!controller.signal.aborted) setState("error"); });
    return () => controller.abort();
    // The list refreshes when work starts or stops, through the one usage stream. It is never polled on its own.
  }, [running]);

  return (
    <Dialog label="Activity" className="activity-dialog" onClose={onClose}>
      <div className="activity-tray panel cut">
        <header className="activity-head">
          <p className="label">Activity</p>
          <button type="button" className="palette-esc label" data-dialog-initial="" onClick={onClose}>Close</button>
        </header>
        {state === "loading" ? <p className="activity-note" role="status">Loading…</p> : null}
        {state === "error" ? <p className="activity-note" role="alert">Activity could not be loaded. Close this and open it again.</p> : null}
        {state === "ready" && data && data.items.length === 0 ? <p className="activity-note">Nothing running. Work you start shows up here.</p> : null}
        {state === "ready" && data && data.items.length > 0 ? (
          <ul className="activity-list">
            {data.items.map(row => (
              <li key={row.id}>
                <Link href={row.href} className="activity-row" onClick={onClose}>
                  <StatusDot outcome={row.outcome} label={row.label} />
                  <span className="activity-work">{row.work}</span>
                </Link>
              </li>
            ))}
          </ul>
        ) : null}
        {state === "ready" && data ? <p className="activity-note activity-spent-line" data-activity-spent>Today <PriceAmount microUsd={data.spent.todayMicroUsd} /> · This week <PriceAmount microUsd={data.spent.weekMicroUsd} /></p> : null}
        <footer className="activity-foot">
          <UsageHeaderTotal />
          <Link href="/usage" className="activity-link" onClick={onClose}>All history →</Link>
        </footer>
      </div>
    </Dialog>
  );
}
