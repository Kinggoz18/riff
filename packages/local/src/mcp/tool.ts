import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { creditsToMicroUsd, DEFAULT_PRESIGN_TTL_SEC, isQualityTier, isRiffError, LOCAL, MICRO_USD_PER_CREDIT, notFound, QUALITY_TIERS, toolShown, usdToMicros, type Asset, type Deployment, type Estimate, type HashFactory, type Job, type JobQueue, type McpSpendClaim, type MicroUsd, type Project, type QualityTier, type Repository, type Storage, type UsageMeter } from "@riff/core";
import type { AgentLog } from "../ledger/agent-log.js";
import type { GateStore } from "../ledger/gates.js";
import type { Ledger } from "../ledger/reservations.js";
import type { QaStore } from "../qa/store.js";
import type { SecretBox } from "../secrets/secrets.js";
import type { SettingsStore } from "../settings/settings-store.js";
import { LocalStorage } from "../storage/local-storage.js";
import type { QuoteEnv } from "../usage/quote-job.js";
import type { VoiceStore } from "../voice/voice-store.js";

export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };

/** A daily cap of the caller's own (an API key's or a signed-in app's), claimed before a job is queued. */
export type McpCallerCap = {
  /** Room for one request under the cap, keyed so that a replay is not counted twice; `again` says it was counted before. */
  claim(key: string, upToMicroUsd: MicroUsd): Promise<McpSpendClaim>;
  /** Gives the room back when the job did not start. */
  release(key: string): Promise<void>;
  dailyCapMicroUsd: MicroUsd | null;
};

/** What the person can spend now, where they pay from a balance, and the free generations they have left. */
export type McpBalance = { availableMicroUsd: MicroUsd; free: { left: number; models: readonly string[] } | null };

export type McpDeps = {
  ownerId: string;
  dataDir: string;
  repository: Repository;
  queue: JobQueue;
  settings: SettingsStore;
  version?: string;
  /** Needed only by the tools that start work, or read what it would cost. */
  spend?: { secrets: SecretBox; gates: GateStore; ledger: Ledger; storage: Storage; log: AgentLog; hash: HashFactory };
  /** Needed only by the Planner's tools: the saved voices of the cast, and the checks on each take. */
  film?: { voices: VoiceStore; qa: QaStore };
  /** The build's record: whether prices are in credits, and whether answers may name a model or its provider. The free app when unset. */
  deployment?: Deployment;
  /** Whether the spending tools are offered and run. The free app: its Settings switch. The online service: the caller's grant. */
  canSpend?: () => boolean;
  /** What a job, or a film, has cost so far. */
  usage?: UsageMeter;
  /** Which of the person's keys or apps is asking, where there can be more than one. */
  callerId?: string;
  cap?: McpCallerCap;
  /** Clips above `aboveMicroUsd` wait for a confirmation signed with `secret` that the app sends back after showing the price. */
  confirm?: { secret: Uint8Array; aboveMicroUsd: MicroUsd; now: () => number };
  /** Where people pay from a balance: what is on it, so a film's step it cannot cover is not started and left half made. */
  balance?: () => Promise<McpBalance | null>;
};

export type Tool = { name: string; description: string; inputSchema: Json; run: (args: Record<string, unknown>, deps: McpDeps) => Promise<Json> };

export const str = (v: unknown): string | undefined => (typeof v === "string" && v.trim() ? v.trim() : undefined);
export const bad = (message: string) => Object.assign(new Error(message), { rpcCode: -32602 });
export const toolError = (message: string) => Object.assign(new Error(message), { tool: true });
export const deploymentOf = (deps: McpDeps): Deployment => deps.deployment ?? LOCAL;
export const prepaid = (deps: McpDeps) => deploymentOf(deps).credits === "prepaid";
/** What is left when undefined values are dropped, as an answer carries it. */
export const plain = (value: unknown): Json => JSON.parse(JSON.stringify(value)) as Json;
/** An answer that is worth waiting a moment for, and no longer: null when it fails or takes over three seconds. */
export const soon = <T>(work: Promise<T>): Promise<T | null> => Promise.race([work.catch(() => null), new Promise<null>((done) => { setTimeout(() => done(null), 3000).unref?.(); })]);
/** Lengths a model takes, in words: "4 to 15 s" for every second between two, "5 or 10 s" for a list. */
export function secondsSaid(values: readonly number[], range = false): string {
  const every = range || (values.length > 2 && values.every((value, i) => i === 0 || value === values[i - 1]! + 1));
  return `${every ? `${values[0]} to ${values.at(-1)}` : values.length > 1 ? `${values.slice(0, -1).join(", ")} or ${values.at(-1)}` : values[0]} s`;
}
/** The most items one answer holds. */
export const PAGE_MAX = 100;
/** How many items one page of a list holds. */
export const pageLimit = (limit: unknown) => (typeof limit === "number" && limit >= 1 ? Math.min(PAGE_MAX, Math.floor(limit)) : 25);
/** The quality level a request asks for, or null when it names none. */
export function qualityOf(args: Record<string, unknown>): QualityTier | null {
  const value = str(args.quality)?.toLowerCase();
  if (value !== undefined && !isQualityTier(value)) throw bad(`quality must be ${QUALITY_TIERS.slice(0, -1).join(", ")} or ${QUALITY_TIERS.at(-1)}.`);
  return value ?? null;
}
/** How long a confirmation for a large clip stays good. */
export const CONFIRM_TTL_MS = 10 * 60 * 1000;

/** Whether the Planner's tools are offered: this build has the Planner, and this server was given what they need. */
export const hasFilms = (deps: McpDeps): boolean => Boolean(deps.film && deps.spend && deps.usage) && toolShown(deploymentOf(deps), "planner");

/** What prices are read with: the same as the screens (`quoteJob`). */
export function quoteEnv(deps: McpDeps): QuoteEnv {
  const spend = deps.spend;
  if (!spend) throw toolError(offMessage(deps));
  return { ownerId: deps.ownerId, repository: deps.repository, queue: deps.queue, settings: deps.settings, secrets: spend.secrets, getStorage: () => spend.storage, dataDir: deps.dataDir };
}

/**
 * What an error says to an app: its words, and what to do about it. "Reload the page" is for a screen, and says nothing here.
 * An error nobody worded is noted for whoever runs this Riff and never sent: it can hold a path, a query or a provider's text.
 */
export function said(error: unknown): string {
  if (!isRiffError(error) && (error as { tool?: unknown } | null)?.tool !== true) {
    console.error("[riff] unexpected tool error", error);
    return "The tool could not run. Try again in a moment.";
  }
  const { message } = error as Error, hint = isRiffError(error) ? error.hint.trim() : "";
  return hint && !/^(?:Reload|Refresh)\b/.test(hint) && !message.includes(hint) ? `${message} ${hint}` : message;
}

/**
 * A price in the deployment's unit: credits where people pay from a balance; micro-dollars, and dollars to compare with
 * `maxUsd`, where they bring their own keys. A fraction is rounded up, so an app that gives back the price it was shown as
 * the most it will pay is never a hundredth short.
 */
export function priceOut(deps: McpDeps, micro: MicroUsd | null): Json {
  if (micro === null) return null;
  const hundredths = Math.ceil(micro / 100);
  return prepaid(deps) ? { credits: hundredths / 100 } : { microUsd: micro, usd: hundredths / 10_000 };
}

export type Quote = Estimate;
/**
 * What a request costs once through, and each way it may come to more: Riff makes some things again by itself, and what that
 * leads to is not known before it happens. A way is its parts, with how many times each of them may be made.
 */
export type Priced = { quote: Quote; most?: ReadonlyArray<ReadonlyArray<{ times: number; quote: Quote }>> };
/** The price of one job that may be made up to `times` times over. */
export const upToTimes = (quote: Quote, times: number): Priced => (times > 1 ? { quote, most: [[{ times, quote }]] } : { quote });

/**
 * A quote as an answer. The free app keeps its shape, model ids included, since there people choose models by id. Where
 * prices are in credits, every amount is in credits; where providers are not named, no model id is given either.
 */
export function quoteOut(deps: McpDeps, quote: Quote): Json {
  const names = deploymentOf(deps).providerNames === "shown";
  if (!prepaid(deps)) return plain({ oneTake: quote.oneTake, upTo: quote.upTo, lines: names ? quote.lines : quote.lines.map(({ model: _model, ...line }) => line) });
  return {
    oneTake: priceOut(deps, quote.oneTake),
    upTo: priceOut(deps, quote.upTo),
    lines: quote.lines.map((line) => ({ label: line.label, price: priceOut(deps, line.microUsd), ...(names ? { model: line.model } : {}), ...(line.later ? { later: true } : {}) })),
  };
}

export function offMessage(deps: McpDeps): string {
  return deploymentOf(deps).mcpHttp === "on"
    ? "This key or app may only read. Allow it to start jobs in Settings, Connect apps."
    : "Paid tools are off. Turn on Let other apps start paid jobs in Settings, Advanced.";
}

/** Signs what a confirmation stands for: this person, this request and its price, until `expiresAt`. */
function confirmation(deps: McpDeps, fields: string[], expiresAt: number): string {
  const body = Buffer.from(String(expiresAt)).toString("base64url");
  const mac = createHmac("sha256", deps.confirm!.secret).update([deps.ownerId, ...fields, String(expiresAt)].join("\u0000")).digest("base64url");
  return `${body}.${mac}`;
}

function confirmationValid(deps: McpDeps, fields: string[], token: string): boolean {
  const [body, mac] = token.split(".");
  if (!body || !mac) return false;
  const expiresAt = Number(Buffer.from(body, "base64url").toString());
  if (!Number.isFinite(expiresAt) || expiresAt < deps.confirm!.now()) return false;
  const want = Buffer.from(confirmation(deps, fields, expiresAt).split(".")[1]!);
  const got = Buffer.from(mac);
  return want.length === got.length && timingSafeEqual(want, got);
}

/** What one spending call would start: its price, whether a large one waits for the person, and how to start it. */
export type SpendPlan = Priced & {
  /** Above a set price it waits for the person's confirmation: a clip does, and any step of a film. One sound or picture does not. */
  large: boolean;
  /** What a confirmation stands for beside the request itself and its price. */
  binds?: readonly string[];
  /**
   * One request that leads to many calls: it is not started where the person's balance cannot cover it. Of these are the
   * pictures it makes, those of each model with their own price, which free generations may pay for.
   */
  run?: { pictures: ReadonlyArray<{ count: number; quote: Quote }> };
  start: () => Promise<Started>;
};

/** The jobs a request led to, and what the app is told of them. */
export type Started = { jobs: readonly Job[]; answer: { [key: string]: Json } };

export function maySpend(deps: McpDeps): boolean {
  return (deps.canSpend ?? (() => deps.settings.getMcpSpend()))();
}

/** The same value however it was written: a list keeps its order, and the fields of an object have none. */
const inOrder = (value: unknown): unknown =>
  Array.isArray(value) ? value.map(inOrder)
    : value && typeof value === "object" ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1)).map(([key, item]) => [key, inOrder(item)]))
    : value;

/**
 * One name for a request, from the tool, the caller's key and everything it asks. What only says how it may be answered is left
 * out: its limit, its key as an argument, and its confirmation. Its jobs go by this name (their `groupId`), so the same request
 * sent again is known whatever became of them, and another request sent under the same key is another one.
 */
export function requestId(tool: string, key: string, args: Record<string, unknown>): string {
  const { maxUsd: _u, maxCredits: _c, idempotencyKey: _k, confirmToken: _t, ...asks } = args;
  return `mcp-${createHash("sha256").update(JSON.stringify([tool, key, inOrder(asks)])).digest("hex").slice(0, 40)}`;
}

/** Every job one request has led to so far, the first one first. */
export async function runOf(deps: McpDeps, run: string): Promise<Job[]> {
  return (await deps.queue.list({ ownerId: deps.ownerId, groupId: run }, { limit: 200 })).items.reverse();
}

/** The line's name without how many shots it is for ("Draft · 5 shots"). */
const labelOf = (label: string) => label.split(" · ")[0]!;
/** The lines of a quote that make something, by name. The rest look at what was made, or at what was given. */
const MAKES: ReadonlySet<string> = new Set(["Plan", "Still", "Draft", "Extra takes", "HD", "Upscale", "Edit", "Background removal", "Join"]);

/**
 * What a job costs once through, its checks included and a later HD left out. Null where something it makes has no listed
 * price, or where a part of the bill could not be worked out (a line with no model, such as the seconds of a clip that is
 * sent). A check with no listed price is left out of the sum, and the app is told of it (`notCounted`).
 */
export function onceThrough(quote: Quote): MicroUsd | null {
  const own = quote.lines.filter((line) => !line.later), makes = own.filter((line) => MAKES.has(labelOf(line.label)));
  if (!makes.length || own.some((line) => line.microUsd === null && (line.model === "" || MAKES.has(labelOf(line.label))))) return null;
  return own.reduce((sum, line) => sum + (line.microUsd ?? 0), 0);
}

/** The checks that are asked once more when their answer cannot be read. */
const ASKED_AGAIN: ReadonlySet<string> = new Set(["QA", "Checking the pictures"]);

/** The most a request may come to: the dearest of the ways it may go, with every check asked twice. Null as `onceThrough` is. */
export function mostOf({ quote, most = [] }: Priced): MicroUsd | null {
  let top = 0;
  for (const way of [[{ times: 1, quote }], ...most]) {
    let sum = 0;
    for (const part of way) {
      const once = onceThrough(part.quote);
      if (once === null) return null;
      sum += part.times * (once + part.quote.lines.reduce((n, line) => n + (!line.later && ASKED_AGAIN.has(labelOf(line.label)) ? line.microUsd ?? 0 : 0), 0));
    }
    top = Math.max(top, sum);
  }
  return top;
}

/** A check by what it is for, where a line's own label says it too shortly for someone who has never seen the app. */
const CHECK_SAYS: Record<string, string> = { QA: "the check of each clip", "Checking the pictures": "the check of each picture", Tags: "the tags it gets in the library" };

/** The checks a price leaves out because no price is listed for them. They are short calls to a model that reads, and are charged as they are used. */
export function notCounted(quote: Quote): { notCounted?: string } {
  const names = quote.lines.filter((line) => !line.later && line.microUsd === null && line.model !== "" && !MAKES.has(labelOf(line.label))).map((line) => CHECK_SAYS[labelOf(line.label)] ?? labelOf(line.label).toLowerCase());
  return names.length ? { notCounted: `No price is listed for ${[...new Set(names)].join(" or ")}, so it is not in this price.` } : {};
}

/**
 * The least limit that lets a job start, under the argument's own name, so an app gives back what it was told: the job with its
 * checks, and all that Riff may make again by itself. Nothing where there is no listed price.
 */
export function leastLimit(deps: McpDeps, priced: Priced): { [key: string]: Json } {
  const most = mostOf(priced), amount = most === null ? null : (priceOut(deps, most) as { credits?: number; usd?: number });
  return amount === null ? {} : { [limitName(deps)]: (amount.credits ?? amount.usd)!, ...notCounted(priced.quote) };
}

/**
 * What the person can spend, where that falls short of a run's price, less the pictures free generations pay for; null where it
 * covers it. With fewer free ones than pictures, they are taken to pay for the cheapest. A picture made again because of a fault
 * is not counted: without credit for one, the first picture stays.
 */
async function shortOfCredit(deps: McpDeps, plan: SpendPlan, price: MicroUsd): Promise<MicroUsd | null> {
  const balance = plan.run ? await deps.balance?.() : null;
  if (!balance) return null;
  const free = plan.run!.pictures.flatMap(({ count, quote }) => {
    const { review } = quote, still = quote.lines.find((line) => labelOf(line.label) === "Still")?.microUsd;
    return still && review?.output && balance.free?.models.includes(`${review.output.model.provider}:${review.model}`) ? Array.from({ length: count }, () => still / count) : [];
  }).sort((a, b) => a - b).slice(0, balance.free?.left ?? 0).reduce((sum, one) => sum + one, 0);
  return price - free > Math.max(0, balance.availableMicroUsd) ? balance.availableMicroUsd : null;
}

/**
 * Requests being answered in this process, so a second copy of one waits for the first one's answer instead of racing it. A copy
 * is the same request from the same person through the same key or app: two people can ask the same thing in the same words at
 * the same moment, and neither may be given the other's answer.
 */
const answering = new Map<string, Promise<Json>>();

type SpendCall = {
  /** Checks and prices the request, and says how to start it. `run` is its name, which its jobs carry. */
  prepare: (run: string) => Promise<SpendPlan>;
  /** What the app is told when this very request was made before, of the jobs it led to. */
  repeated?: (jobs: readonly Job[]) => { [key: string]: Json } | Promise<{ [key: string]: Json }>;
};

/**
 * Every spending tool runs through here, in the same order: may this caller spend, the most it may cost, whether this very
 * request was made before, the listed price (the call and the checks inside it; a later HD is its own job), the balance
 * behind a run of many calls, the person's confirmation for a large one, the caller's own daily limit, and only then the
 * job. Room claimed under the limit is given back when nothing new was started for it.
 */
export async function startGuarded(tool: string, args: Record<string, unknown>, deps: McpDeps, call: SpendCall): Promise<Json> {
  if (!maySpend(deps) || !deps.spend) throw toolError(offMessage(deps));
  const limit = limitName(deps), key = str(args.idempotencyKey), max = args[limit];
  if (!key || key.length > 80) throw bad("idempotencyKey is required (up to 80 characters).");
  if (typeof max !== "number" || !Number.isFinite(max) || max < 0) throw bad(`${limit} must be a number, 0 for work that is free.`);
  const run = requestId(tool, key, args), copy = JSON.stringify([deps.ownerId, deps.callerId ?? null, run, max, str(args.confirmToken) ?? null]);
  const going = answering.get(copy);
  if (going) return going;
  const answer = answerOnce(tool, args, deps, call, run, prepaid(deps) ? creditsToMicroUsd(max) : usdToMicros(max)).finally(() => answering.delete(copy));
  answering.set(copy, answer);
  return answer;
}

async function answerOnce(tool: string, args: Record<string, unknown>, deps: McpDeps, call: SpendCall, run: string, maxMicro: MicroUsd): Promise<Json> {
  const limit = limitName(deps), before = await runOf(deps, run);
  if (before.length) return { ...(await (call.repeated ?? ((jobs) => jobOut(jobs[0]!)))(before)), repeated: true };
  const plan = await call.prepare(run);
  const estimate = quoteOut(deps, plan.quote);
  if (plan.quote.reviewError) return { refused: plan.quote.reviewError, estimate };
  const once = onceThrough(plan.quote), price = mostOf(plan);
  if (once === null || price === null) return { refused: "No price listed for this job, so it was not started.", estimate };
  const most = leastLimit(deps, plan);
  if (price > maxMicro) return { refused: once <= maxMicro ? `It may cost more than ${limit} if parts of it have to be made or checked again, so it was not started.` : `The listed price is above ${limit}, so it was not started.`, estimate, ...most };

  const have = await shortOfCredit(deps, plan, once);
  if (have !== null) return { refused: "The person's credit does not cover this, so it was not started. They can add credit in Settings, Plan.", estimate, ...most, available: priceOut(deps, Math.max(0, have)) };

  if (deps.confirm && plan.large && price > deps.confirm.aboveMicroUsd) {
    const fields = [run, ...(plan.binds ?? []), String(price)];
    const token = str(args.confirmToken);
    if (!token) {
      const expiresAt = deps.confirm.now() + CONFIRM_TTL_MS;
      return { needsConfirmation: { confirmToken: confirmation(deps, fields, expiresAt), price: priceOut(deps, price), expiresInSec: CONFIRM_TTL_MS / 1000, say: `Show the person this price. If they agree, call ${tool} again with the same arguments and this confirmToken.` }, estimate };
    }
    if (!confirmationValid(deps, fields, token)) throw toolError(`That confirmation is not for this request or has expired. Call ${tool} again without confirmToken to get a new one.`);
  }

  let own = false;
  if (deps.cap) {
    const room = await deps.cap.claim(run, price);
    if (!room.ok) return { refused: "This key or app has reached its daily limit, so the job was not started. The person can raise it in Settings, Connect apps.", spentToday: priceOut(deps, room.spentMicroUsd), dailyLimit: priceOut(deps, deps.cap.dailyCapMicroUsd), estimate };
    own = !room.again;
  }
  // Only the request that took the room gives it back: a repeat that fails leaves the job the first one started, and its room.
  const giveBack = async () => { if (own) await deps.cap?.release(run); };
  try {
    const started = await plan.start();
    // What was made before from the very same things is given back as it is, and costs nothing now.
    if (!started.jobs.some((job) => job.groupId === run)) await giveBack();
    return { ...started.answer, estimate, ...most };
  } catch (e) {
    await giveBack();
    throw e;
  }
}

/** A job, as every tool that starts one answers with it. */
export const jobOut = (job: { id: string; kind: string; status: string }): { [key: string]: Json } => ({ job: { id: job.id, kind: job.kind, status: job.status } });
/** One job started for a request. */
export const oneJob = (job: Job): Started => ({ jobs: [job], answer: jobOut(job) });

/** A library item of this person's, of the kind a tool needs, or the error that says which argument is wrong. */
export async function ownAsset(deps: McpDeps, id: unknown, kind: "image" | "video" | "audio", arg: string) {
  const assetId = str(id);
  if (!assetId) throw bad(`${arg} is required.`);
  const row = await deps.repository.getAsset(assetId);
  if (!row || row.ownerId !== deps.ownerId) throw notFound(`The ${kind === "image" ? "picture" : kind === "video" ? "clip" : "sound"} in ${arg}`);
  if (row.kind !== kind) throw bad(`${arg} must be ${kind === "image" ? "a picture" : kind === "video" ? "a clip" : "a sound"} from the library.`);
  return row;
}

/** A film of this person's, whoever asks. */
export async function ownFilm(deps: McpDeps, id: unknown): Promise<Project> {
  const filmId = str(id);
  if (!filmId) throw bad("filmId is required.");
  const project = await deps.repository.getProject(filmId);
  if (!project || project.ownerId !== deps.ownerId) throw notFound("The film");
  return project;
}

/** Where in its film a library item belongs, in words an app can use: the film, the shot's number and what it is. */
export async function placeOut(deps: McpDeps, asset: Asset, shotNumbers: Map<string, Promise<Map<string, number>>>): Promise<{ film?: string; shot?: number; part?: string }> {
  const place = asset.place;
  if (!place) return {};
  let numbers = shotNumbers.get(place.projectId);
  if (!numbers) {
    numbers = (async () => {
      const project = await deps.repository.getProject(place.projectId), out = new Map<string, number>();
      if (!project || project.ownerId !== deps.ownerId) return out;
      let cursor: string | undefined;
      do { const page = await deps.repository.listShots(project.id, { limit: 200, ...(cursor ? { cursor } : {}) }); for (const shot of page.items) out.set(shot.id, shot.index + 1); cursor = page.nextCursor ?? undefined; } while (cursor);
      return out;
    })();
    shotNumbers.set(place.projectId, numbers);
  }
  const shot = place.shotId ? (await numbers).get(place.shotId) : undefined;
  const part = { clip: "clip", hd: "HD clip", start: "picture", end: "end picture", cast: "cast picture", film: "cut", "film-hd": "HD cut" }[place.part];
  return { film: place.projectId, ...(shot ? { shot } : {}), part };
}

/** What `mediaOut` gives here, in the words of a description. */
export const mediaWords = (deps: McpDeps) => (deploymentOf(deps).identity === "single" ? "file is where it is on this computer" : `link opens it for ${Math.round(DEFAULT_PRESIGN_TTL_SEC / 60)} minutes, for anyone who has it`);

/**
 * How to get a file: where it is on this computer, for the one person whose computer it is; else a link anyone who has it can
 * open until it expires, made for its owner only. Nothing where a storage can make neither.
 */
export async function mediaOut(deps: McpDeps, asset: Asset): Promise<{ file?: string; link?: string; linkExpiresInSec?: number }> {
  const storage = deps.spend?.storage;
  if (!storage || asset.ownerId !== deps.ownerId) return {};
  if (storage instanceof LocalStorage) return deploymentOf(deps).identity === "single" ? { file: storage.filePath(asset.storageKey) } : {};
  const link = await storage.presignGet(asset.storageKey, DEFAULT_PRESIGN_TTL_SEC).catch(() => null);
  return link ? { link, linkExpiresInSec: DEFAULT_PRESIGN_TTL_SEC } : {};
}

export const limitName = (deps: McpDeps) => (prepaid(deps) ? "maxCredits" : "maxUsd");
export const limitProps = (deps: McpDeps): Record<string, Json> => ({
  [limitName(deps)]: { type: "number", description: prepaid(deps) ? `In credits. ${usdToMicros(1) / MICRO_USD_PER_CREDIT} are $1.` : "In US dollars." },
  idempotencyKey: { type: "string", description: "A name you make up for this request. A new request gets a new one." },
  ...(deps.confirm ? { confirmToken: { type: "string", description: "From needsConfirmation, once the person has said yes to its price." } } : {}),
});

/** The lines every spending tool's description shares: the limit, the replay key, the confirmation and the daily limit. */
export function guardWords(deps: McpDeps, tool: string): string[] {
  const limit = limitName(deps);
  return [
    `Give ${limit}, the most this one job may cost with its checks, and an idempotencyKey; the same request sent again with the same key returns the same job.`,
    `If the price is above ${limit}, or there is no listed price, nothing starts and the answer says which ${limit} it needs.`,
    ...confirmWords(deps, tool, "A clip"),
  ];
}

/** The confirmation and the daily limit, where there are any. */
export function confirmWords(deps: McpDeps, tool: string, what: string): string[] {
  return [
    deps.confirm ? `${what} above a set price returns needsConfirmation instead of starting: show the person the price, then call ${tool} again with confirmToken.` : "",
    (deps.cap?.dailyCapMicroUsd ?? null) !== null ? "What you start counts toward the daily limit the person gave you." : "",
  ].filter(Boolean);
}
