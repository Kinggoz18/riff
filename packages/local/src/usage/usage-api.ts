import {
  estimate,
  paidAmount,
  parseRolePick,
  runningProviderNames,
  type EstimateJob,
  type EstimateSettings,
  type Id,
  type IsoTime,
  type JobQueue,
  type MicroUsd,
  type PageRequest,
  type RateTable,
  type UsageEntry,
  type UsageMeter,
} from "@riff/core";

export type PublicUsageRow = {
  id: string;
  jobId: string | null;
  provider: UsageEntry["provider"];
  at: string;
  kind: UsageEntry["kind"];
  model: string;
  /** How much of the model's unit the call used (1 image, 5 seconds), for a take's charge breakdown. */
  units: UsageEntry["units"];
  unit: UsageEntry["unit"];
  costMicroUsd: MicroUsd;
  costSource: UsageEntry["costSource"];
  estimateMicroUsd: MicroUsd | null;
  /** The part a free generation paid for, where there are free generations. */
  freeMicroUsd?: MicroUsd;
};

export type SpentTotal = {
  microUsd: MicroUsd;
  estimated: boolean;
  running: boolean;
  /** Clips, stills, Recast runs and plans queued or working, for the Activity button. */
  count: number;
};

/** A usage row as the browser gets it: no bill, and no provider where this deployment does not name one. */
export function publicUsageRow(row: UsageEntry): PublicUsageRow {
  return {
    id: row.id,
    jobId: row.jobId,
    provider: runningProviderNames().providerNames === "hidden" ? null : row.provider,
    at: row.at,
    kind: row.kind,
    model: row.model,
    units: row.units,
    unit: row.unit,
    costMicroUsd: row.costMicroUsd,
    costSource: row.costSource,
    estimateMicroUsd: row.estimateMicroUsd,
    ...(row.freeMicroUsd ? { freeMicroUsd: row.freeMicroUsd } : {}),
  };
}

async function allEntries(usage: UsageMeter, userId: Id, filter: { since?: IsoTime; until?: IsoTime }): Promise<UsageEntry[]> {
  const items: UsageEntry[] = [];
  let cursor: string | undefined;
  for (;;) {
    const page = await usage.list(userId, filter, cursor ? { cursor, limit: 200 } : { limit: 200 });
    items.push(...page.items);
    if (!page.nextCursor) break;
    cursor = page.nextCursor;
  }
  return items;
}

export type ModelAccuracy = { model: string; rows: number; estimateMicroUsd: MicroUsd; reportedMicroUsd: MicroUsd };

type DailyRow = { day: string; microUsd: number; estimatedMicroUsd: number; calls: number; unreported: number };

function summarize(items: UsageEntry[]): {
  totalMicroUsd: MicroUsd;
  reported: boolean;
  estimated: boolean;
  accuracy: ModelAccuracy[];
  daily: DailyRow[];
} {
  let totalMicroUsd = 0;
  let reported = false;
  let estimated = false;
  const byModel = new Map<string, ModelAccuracy>();
  const byDay = new Map<string, DailyRow>();
  for (const row of items) {
    const day = row.at.slice(0, 10);
    const daily = byDay.get(day) ?? { day, microUsd: 0, estimatedMicroUsd: 0, calls: 0, unreported: 0 };
    // Totals and the chart count what the person paid: a free generation's part is left out (`paidAmount`).
    const paid = paidAmount(row);
    daily.calls += 1;
    daily.microUsd += paid.microUsd;
    if (paid.estimated) daily.estimatedMicroUsd += paid.microUsd;
    if (row.costSource !== "reported") daily.unreported += 1;
    byDay.set(day, daily);
    totalMicroUsd += paid.microUsd;
    if (row.costSource === "reported") reported = true;
    if (paid.estimated) estimated = true;
    const acc = byModel.get(row.model) ?? { model: row.model, rows: 0, estimateMicroUsd: 0, reportedMicroUsd: 0 };
    acc.rows += 1;
    acc.estimateMicroUsd += row.estimateMicroUsd ?? 0;
    if (row.costSource === "reported") acc.reportedMicroUsd += row.costMicroUsd;
    byModel.set(row.model, acc);
  }
  return { totalMicroUsd, reported, estimated, accuracy: [...byModel.values()], daily: [...byDay.values()].sort((a, b) => a.day.localeCompare(b.day)) };
}

export async function listUsage(opts: {
  ownerId: string;
  usage: UsageMeter;
  since?: IsoTime;
  until?: IsoTime;
  page?: PageRequest;
}): Promise<{
  totalMicroUsd: MicroUsd;
  rows: PublicUsageRow[];
  nextCursor: string | null;
  reported: boolean;
  estimated: boolean;
  accuracy: ModelAccuracy[];
  daily: DailyRow[];
}> {
  const filter = { since: opts.since, until: opts.until };
  const page = await opts.usage.list(opts.ownerId, filter, opts.page);
  const sums = opts.page?.cursor
    ? { totalMicroUsd: 0, reported: false, estimated: false, accuracy: [], daily: [] }
    : summarize(await allEntries(opts.usage, opts.ownerId, filter));
  return { ...sums, rows: page.items.map(publicUsageRow), nextCursor: page.nextCursor };
}

/** What the calls made by these jobs cost the person (`paidAmount`): reported cost, else the listed-rate estimate, less any free generation. */
export async function usageForJobs(opts: { ownerId: string; usage: UsageMeter; jobIds: Iterable<string> }): Promise<{ microUsd: MicroUsd; estimated: boolean }> {
  const wanted = new Set(opts.jobIds);
  let microUsd = 0;
  let estimated = false;
  if (!wanted.size) return { microUsd, estimated };
  for (const row of await allEntries(opts.usage, opts.ownerId, {})) {
    if (!row.jobId || !wanted.has(row.jobId)) continue;
    const paid = paidAmount(row);
    microUsd += paid.microUsd;
    if (paid.estimated) estimated = true;
  }
  return { microUsd, estimated };
}

export type HeaderModels = { preview: string; final: string; image: string };

function roleId(raw: string | undefined): string {
  return parseRolePick(raw ?? "")?.id ?? "";
}

export async function usageHeaderTotal(opts: {
  ownerId: string;
  usage: UsageMeter;
  queue: JobQueue;
  rates?: RateTable;
  settings?: EstimateSettings;
  models?: HeaderModels;
  roles?: Record<string, string>;
  /** Of these running jobs, the ones a free generation pays for, which add nothing to the figure (the online service). */
  freeJobs?: (jobIds: string[]) => Promise<ReadonlySet<string>>;
}): Promise<SpentTotal> {
  const entries = await allEntries(opts.usage, opts.ownerId, {});
  const listed = summarize(entries);
  const recorded = new Set(entries.map((row) => row.jobId).filter((id): id is string => Boolean(id)));
  const models = opts.models ?? {
    preview: roleId(opts.roles?.videoPreview),
    final: roleId(opts.roles?.videoFinal),
    image: roleId(opts.roles?.image),
  };
  let running = false;
  let count = 0;
  let inFlight = 0;
  let inFlightEst = false;
  let cursor: string | undefined;
  for (;;) {
    const page = await opts.queue.list({ ownerId: opts.ownerId, status: ["queued", "running"] }, cursor ? { cursor, limit: 50 } : { limit: 50 });
    const free = opts.freeJobs ? await opts.freeJobs(page.items.map((job) => job.id)) : null;
    for (const job of page.items) {
      if (job.status !== "queued" && job.status !== "running") continue;
      if (!["video", "image", "recast", "plan", "qa", "tag", "describe", "upscale"].includes(job.kind)) continue;
      running = true;
      if (job.kind === "video" || job.kind === "image" || job.kind === "recast" || job.kind === "plan") count += 1;
      if (recorded.has(job.id) || free?.has(job.id)) continue;
      if (!opts.rates || !opts.settings) continue;
      const payload = job.payload as { durationSec?: number; quality?: string; n?: number; model?: string; resolution?: string };
      const durationSec = typeof payload.durationSec === "number" ? payload.durationSec : 4;
      if (!["video", "image"].includes(job.kind)) continue;
      // Priced as it was sent, on its own model at its own size: a model can ask four times as much for its largest size.
      const own = payload.model?.trim(), size = payload.resolution ? { resolution: payload.resolution } : {};
      const jobEst: EstimateJob =
        job.kind === "image"
          ? { kind: "image", count: typeof payload.n === "number" && payload.n >= 1 ? Math.floor(payload.n) : 1, model: own || models.image, ...size }
          : payload.quality === "final"
            ? { kind: "hd", durationSec, finalModel: own || models.final, ...size }
            : { kind: "video", durationSec, previewModel: own || models.preview, finalModel: models.final, ...size };
      const est = estimate(jobEst, opts.rates, opts.settings);
      if (est.oneTake !== null) {
        inFlight += est.oneTake;
        inFlightEst = true;
      }
    }
    if (!page.nextCursor) break;
    cursor = page.nextCursor;
  }
  return {
    microUsd: listed.totalMicroUsd + inFlight,
    estimated: listed.estimated || inFlightEst,
    running,
    count,
  };
}
