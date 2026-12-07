"use client";

import { MAX_EVENT_BATCH, type BrowserEvent, type EventTool } from "@riff/core";
import { deployment } from "@/brand";

/**
 * Usage records from the browser: which tool was opened, and when something was downloaded. They wait in memory and go
 * in one small request when the page is idle or hidden (`sendBeacon`), so they never hold up a screen. The free app, and
 * any build without engagement, records nothing.
 */
const ON = deployment.engagement === "on";
const URL_EVENTS = "/api/engagement/events";
/** The same tool opened again within this time is one record, not several. */
const REOPEN_MS = 30 * 60_000;
const SEEN_KEY = "riff.tool-seen";

let pending: BrowserEvent[] = [];
let scheduled = false;
let listening = false;

function flush(): void {
  scheduled = false;
  if (pending.length === 0) return;
  const batch = pending.slice(0, MAX_EVENT_BATCH);
  pending = pending.slice(MAX_EVENT_BATCH);
  const body = JSON.stringify({ events: batch });
  const sent = typeof navigator.sendBeacon === "function" && navigator.sendBeacon(URL_EVENTS, new Blob([body], { type: "application/json" }));
  if (!sent) void fetch(URL_EVENTS, { method: "POST", body, headers: { "content-type": "application/json" }, keepalive: true }).catch(() => undefined);
  if (pending.length) schedule();
}

function schedule(): void {
  if (scheduled) return;
  scheduled = true;
  if (typeof window.requestIdleCallback === "function") window.requestIdleCallback(flush, { timeout: 10_000 });
  else window.setTimeout(flush, 2_000);
  if (!listening) {
    listening = true;
    // A page that is closed or hidden sends what it holds straight away.
    document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") flush(); });
    window.addEventListener("pagehide", flush);
  }
}

function add(event: BrowserEvent): void {
  if (!ON || typeof window === "undefined") return;
  pending.push(event);
  if (pending.length > MAX_EVENT_BATCH * 2) pending = pending.slice(-MAX_EVENT_BATCH * 2);
  schedule();
}

/** A tool was opened. Opening it again within half an hour adds nothing. */
export function recordToolOpened(tool: EventTool): void {
  if (!ON || typeof window === "undefined") return;
  const now = Date.now();
  let seen: Record<string, number> = {};
  try {
    seen = JSON.parse(window.sessionStorage.getItem(SEEN_KEY) ?? "{}") as Record<string, number>;
  } catch {
    seen = {};
  }
  if (typeof seen[tool] === "number" && now - seen[tool] < REOPEN_MS) return;
  seen[tool] = now;
  try {
    window.sessionStorage.setItem(SEEN_KEY, JSON.stringify(seen));
  } catch {
    // Private windows may refuse storage: the record is still sent.
  }
  add({ kind: "tool_opened", tool, at: now });
}

/** Something was downloaded from a tool. */
export function recordDownload(tool: EventTool): void {
  add({ kind: "downloaded", tool, at: Date.now() });
}
