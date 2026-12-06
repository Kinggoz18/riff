import { capabilitiesFromSchema, normalizeOpenApi, type OpenApiSchema } from "../schema.js";
import { parseModelId, type CatalogModel, type Prediction, type PredictionStatus, type PredictionUrls } from "../models.js";
import { billedLine } from "../../usage/settle.js";
import type { BilledLine } from "../../types.js";

const QUEUE = "https://queue.fal.run";

function httpUrl(value: string | null | undefined): string | null {
  return value && /^https?:\/\//i.test(value) ? value : null;
}

/** Queue polls use owner/app only. Extra endpoint path segments return 405. */
export function falOwnerApp(endpointId: string): string {
  return endpointId.split("/").filter(Boolean).slice(0, 2).join("/");
}

export function falCanonicalQueueUrls(endpointId: string, requestId: string): { get: string; cancel: string; result: string } {
  const base = `${QUEUE}/${falOwnerApp(endpointId)}/requests/${requestId}`;
  return { get: `${base}/status`, cancel: `${base}/cancel`, result: base };
}

export function resolveFalQueueUrls(
  endpointId: string,
  requestId: string,
  returned?: PredictionUrls | null,
): { get: string; cancel: string; result: string } {
  const fallback = falCanonicalQueueUrls(endpointId, requestId);
  return {
    get: httpUrl(returned?.get) ?? fallback.get,
    cancel: httpUrl(returned?.cancel) ?? fallback.cancel,
    result: httpUrl(returned?.result) ?? fallback.result,
  };
}

function rec(v: unknown): Record<string, unknown> | null {
  return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
}

function str(v: unknown, fallback = ""): string {
  return typeof v === "string" ? v : fallback;
}

const BLOCKED = "openrouter/";

export function isBlockedEndpoint(id: string): boolean {
  return id.toLowerCase().startsWith(BLOCKED);
}

export function parseFalCatalogModel(body: unknown): CatalogModel | null {
  const row = rec(body);
  if (!row) return null;
  const id = str(row.endpoint_id) || str(row.id);
  if (!parseModelId(id) || isBlockedEndpoint(id)) return null;
  const meta = rec(row.metadata) ?? row;
  const name = str(meta.display_name) || str(meta.name) || id;
  return {
    id,
    name,
    description: str(meta.description),
    versionId: id,
    schema: null,
    caps: capabilitiesFromSchema(null),
    rates: {},
    provider: "fal",
  };
}

export function parseFalModelList(body: unknown): { items: CatalogModel[]; next: string | null } {
  const row = rec(body);
  const raw = row && Array.isArray(row.models) ? row.models : Array.isArray(body) ? body : [];
  const items: CatalogModel[] = [];
  for (const item of raw) {
    const m = parseFalCatalogModel(item);
    if (m) items.push(m);
  }
  const cursor = typeof row?.next_cursor === "string" ? row.next_cursor : typeof row?.next === "string" ? row.next : "";
  const next = cursor.length > 0 && row?.has_more !== false ? cursor : null;
  return { items, next };
}

export function mapFalStatus(raw: string): PredictionStatus {
  const s = raw.toUpperCase();
  if (s === "IN_QUEUE" || s === "QUEUED") return "starting";
  if (s === "IN_PROGRESS" || s === "PROCESSING") return "processing";
  if (s === "COMPLETED" || s === "OK") return "succeeded";
  if (s === "FAILED" || s === "ERROR") return "failed";
  if (s === "CANCELED" || s === "CANCELLED") return "canceled";
  return "processing";
}

export function jobId(endpointId: string, requestId: string): string {
  return `${endpointId}::${requestId}`;
}

export function splitJobId(id: string): { endpointId: string; requestId: string } | null {
  const i = id.lastIndexOf("::");
  if (i <= 0 || i === id.length - 2) return null;
  return { endpointId: id.slice(0, i), requestId: id.slice(i + 2) };
}

export function parseFalSubmit(body: unknown, endpointId: string): Prediction | null {
  const row = rec(body);
  if (!row) return null;
  const requestId = str(row.request_id) || str(row.id);
  if (!requestId) return null;
  const statusUrl = str(row.status_url);
  const cancelUrl = str(row.cancel_url);
  const responseUrl = str(row.response_url);
  return {
    id: jobId(endpointId, requestId),
    status: mapFalStatus(str(row.status) || "IN_QUEUE"),
    output: null,
    error: null,
    costUsd: null,
    urls: { get: statusUrl || null, cancel: cancelUrl || null, result: responseUrl || null },
  };
}

export function parseFalStatus(body: unknown, id: string): Prediction | null {
  const row = rec(body);
  if (!row) return null;
  const status = mapFalStatus(str(row.status));
  const err = typeof row.error === "string" && row.error.length > 0 ? row.error : null;
  return {
    id,
    status: err && status === "succeeded" ? "failed" : status,
    output: row.output ?? row.response ?? null,
    error: err,
    // Fal's queue never says what a request cost; its bill does, afterwards (`parseFalBillingEvents`).
    costUsd: null,
    urls: { get: str(row.status_url) || null, cancel: str(row.cancel_url) || null, result: str(row.response_url) || null },
  };
}

export function parseFalResult(body: unknown, id: string): Prediction {
  const row = rec(body);
  const err = row && typeof row.error === "string" && row.error.length > 0 ? row.error : null;
  const payload = row && (row.video !== undefined || row.images !== undefined || row.image !== undefined || row.output !== undefined || row.audio_url !== undefined || row.vocals !== undefined || row.target !== undefined)
    ? body
    : (row?.output ?? body);
  return {
    id,
    status: err ? "failed" : "succeeded",
    output: payload,
    error: err,
    costUsd: null,
    urls: { get: str(row?.status_url) || null, cancel: str(row?.cancel_url) || null, result: str(row?.response_url) || null },
  };
}

export function parseFalOpenApi(body: unknown): OpenApiSchema {
  if (body && typeof body === "object") return normalizeOpenApi(body as OpenApiSchema);
  return {};
}

/** Where Fal's bill lines come from, kept on each settled usage row. */
export const FAL_BILLING_SOURCE = "fal billing events";

/**
 * One page of `GET /v1/models/billing-events`: each event's request id and its bill line (quantity × unit price, less any
 * discount, in USD), and the cursor of the next page. An event without a request id or a usable `cost_total` is skipped.
 */
export function parseFalBillingEvents(body: unknown): { events: Array<{ requestId: string; line: BilledLine }>; next: string | null } {
  const row = rec(body);
  const raw = row && Array.isArray(row.billing_events) ? row.billing_events : [];
  const events: Array<{ requestId: string; line: BilledLine }> = [];
  for (const item of raw) {
    const event = rec(item);
    const requestId = str(event?.request_id);
    if (!event || !requestId) continue;
    const line = billedLine({
      unit: event.unit,
      quantity: event.quantity ?? event.output_units,
      unitPriceUsd: event.unit_price,
      subtotalUsd: event.cost_subtotal,
      discountUsd: event.cost_discount,
      totalUsd: event.cost_total,
    });
    if (line) events.push({ requestId, line });
  }
  const next = str(row?.next_cursor);
  return { events, next: next && row?.has_more !== false ? next : null };
}
