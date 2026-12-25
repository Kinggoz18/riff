import {
  assertEditPayload, EDIT_RESULT, EDIT_ROLE, editPartSec, editUnits, isAspectRatio, notFound, parseRolePick, PART_MIN_SEC, PART_OPS, PIECE_SHOTS_MAX, plannerProjectOf, QUALITY_TIERS, RECAST_MODELS, RECAST_TRIM_IN_EDITOR_HINT, recastLengthIssue,
  type AspectRatio, type AssetKind, type EditOp, type Job, type MicroUsd, type ModelOverride, type ModelRole, type ReferenceUse,
} from "@riff/core";
import { enqueueCutoutJob } from "../jobs/cutout-api.js";
import { carryingPick, enqueueEditJob, readEditChoices, type EditSheetChoices } from "../jobs/edit-api.js";
import { enqueueImageJob } from "../jobs/image-api.js";
import { enqueueImproveTake } from "../jobs/improve-api.js";
import { enqueueRecastJob, type EnqueueRecastBody } from "../jobs/recast-api.js";
import { clipTakes } from "../jobs/film-steps.js";
import { recastSourceLimits } from "../jobs/recast-length.js";
import { stampStart } from "../jobs/start-scope.js";
import { stopPlannerWork } from "../jobs/stop-work.js";
import { withToolWork } from "../jobs/tool-work.js";
import { enqueueVideoJob } from "../jobs/video-api.js";
import { modelsLine, pickModel } from "../settings/model-choices.js";
import { quoteJob, type JobQuoteQuery } from "../usage/quote-job.js";
import { clipLimitsLine, filmReadTools, filmSpendTools } from "./films.js";
import {
  bad, CONFIRM_TTL_MS, guardWords, hasFilms, leastLimit, limitName, limitProps, maySpend, mediaOut, mediaWords, offMessage, oneJob, ownAsset, ownFilm, PAGE_MAX, pageLimit, placeOut, plain, priceOut, qualityOf, quoteEnv, quoteOut, said, secondsSaid, soon, startGuarded, str, toolError, upToTimes,
  type Json, type McpBalance, type McpCallerCap, type McpDeps, type Priced, type Quote, type Tool,
} from "./tool.js";

export { CONFIRM_TTL_MS };
export type { McpBalance, McpCallerCap, McpDeps };

export const MCP_PROTOCOL = "2025-06-18";

export type RpcRequest = { jsonrpc: "2.0"; id?: number | string; method: string; params?: Record<string, unknown> };
export type RpcResponse = { jsonrpc: "2.0"; id: number | string | null; result?: Json; error?: { code: number; message: string } };

/** What a job costs, asked as Riff's own screens ask it (`quoteJob`): on the model that will run, at the length and size it makes. */
const priced = (deps: McpDeps, query: Partial<JobQuoteQuery> & { kind: string }): Promise<Quote> =>
  quoteJob(quoteEnv(deps), { durationSec: 4, shots: 1, count: 1, packs: 1, motionGuide: "fast", upscale: false, missing: false, ...query });

/** Which of the models an edit is picked from: its own, or, where that one cannot do it, those of the job it goes to. */
const editRole = async (deps: McpDeps, op: McpEditOp): Promise<ModelRole> => (await carryingPick(quoteEnv(deps), op))?.role ?? EDIT_ROLE[op];

/** The model a job is asked to be made on, by name or by quality; null for the one that work runs on already. */
const pickFor = (deps: McpDeps, role: ModelRole, args: Record<string, unknown>): ModelOverride | null => {
  const quality = qualityOf(args), model = str(args.model);
  return quality || model ? pickModel({ settings: deps.settings, secrets: quoteEnv(deps).secrets }, role, { model, quality }) : null;
};
/** Quality and model for one job, as beside Let it rip. `names` says which models there are, where that is one short list. */
const pickProps = (names = ""): Record<string, Json> => ({
  quality: { type: "string", enum: [...QUALITY_TIERS], description: "The level it is made at, which decides the model and the price. Left out, the one set in Settings." },
  model: { type: "string", description: `A model by name instead. ${names || "A name Riff does not have is answered with the ones it has."}` },
});

/** A part of the picture, marked as the Editor marks one. */
const REGION = { type: "object", description: "The part of the picture to change, as fractions of it from its top left corner: x, y, w and h from 0 to 1. Left out, all of it.", properties: { x: { type: "number" }, y: { type: "number" }, w: { type: "number" }, h: { type: "number" } } } satisfies Json;

/** The library kinds a file can be, and `cast`: the people, products, places and styles saved with their pictures. */
const LIBRARY_KINDS = ["image", "video", "audio", "cast"] as const;

/** Cast members first, then saved sets of pictures: two lists read as one, so the cursor says which of them it is in. */
async function castPage(deps: McpDeps, limit: number, cursor: string | undefined): Promise<Json> {
  const items: Json[] = [], SETS = "sets:";
  let next: string | null = cursor ?? "";
  if (!next.startsWith(SETS)) {
    const people = await deps.repository.listAvatars(deps.ownerId, { limit, ...(next ? { cursor: next } : {}) });
    for (const row of people.items) items.push(plain({ id: row.id, kind: "cast", is: "person", name: row.name, looks: row.look || undefined, pictures: row.views.length, createdAt: row.createdAt }));
    next = people.nextCursor ?? SETS;
  }
  if (next.startsWith(SETS) && items.length < limit) {
    const at = next.slice(SETS.length), sets = await deps.repository.listReferences(deps.ownerId, undefined, { limit: limit - items.length, ...(at ? { cursor: at } : {}) });
    const is = { character: "person", object: "product", location: "place", style: "style" } as const;
    for (const row of sets.items) items.push(plain({ id: row.id, kind: "cast", is: is[row.kind], name: row.name, looks: row.notes || undefined, pictures: row.assetIds.length, createdAt: row.createdAt }));
    next = sets.nextCursor ? `${SETS}${sets.nextCursor}` : null;
  }
  return { items, nextCursor: next };
}

/** Read-only tools. No stage names appear in any output. */
function readTools(deps: McpDeps): Tool[] {
  const films = hasFilms(deps);
  return [
    {
      name: "list_assets",
      description: `List the library, newest first: pictures, clips and sounds by name, each with the film and shot it was made for. kind: cast lists the people, products, places and styles saved with their pictures${films ? "; plan_film takes their ids as its cast, and the id of any picture too" : ""}. filmId keeps to the files of one film.`,
      inputSchema: { type: "object", properties: { kind: { type: "string", enum: [...LIBRARY_KINDS] }, filmId: { type: "string" }, cursor: { type: "string" }, limit: { type: "number" } } },
      async run(args, deps) {
        const kind = str(args.kind), cursor = str(args.cursor), limit = pageLimit(args.limit);
        if (kind && !(LIBRARY_KINDS as readonly string[]).includes(kind)) throw bad("kind must be image, video, audio or cast.");
        if (kind === "cast") {
          if (args.filmId !== undefined) throw bad(`cast is not listed by film.${films ? " get_film says who is in one." : ""}`);
          return castPage(deps, limit, cursor);
        }
        const film = args.filmId === undefined ? null : await ownFilm(deps, args.filmId);
        const page = await deps.repository.listAssets(deps.ownerId, { ...(kind ? { kind: kind as AssetKind } : {}), ...(film ? { projectId: film.id } : {}) }, { limit, ...(cursor ? { cursor } : {}) });
        const shots = new Map<string, Promise<Map<string, number>>>();
        const items = await Promise.all(page.items.map(async (row) => ({ id: row.id, kind: row.kind, name: row.name ?? null, durationSec: row.durationSec, width: row.width, height: row.height, createdAt: row.createdAt, ...(await placeOut(deps, row, shots)) })));
        return plain({ items, nextCursor: page.nextCursor });
      },
    },
    {
      name: "get_asset",
      description: `One library item by id, or several by ids, each with the film and shot it was made for and how to open it: ${mediaWords(deps)}.`,
      inputSchema: { type: "object", properties: { id: { type: "string" }, ids: { type: "array", items: { type: "string" } } } },
      async run(args, deps) {
        const shots = new Map<string, Promise<Map<string, number>>>();
        const item = async (id: string) => {
          const row = await deps.repository.getAsset(id);
          return !row || row.ownerId !== deps.ownerId ? null : {
            id: row.id, kind: row.kind, name: row.name ?? null, contentType: row.contentType, bytes: row.bytes, durationSec: row.durationSec, width: row.width, height: row.height, createdAt: row.createdAt,
            ...(await placeOut(deps, row, shots)), ...(await mediaOut(deps, row)),
          };
        };
        if (args.ids !== undefined) {
          const ids = Array.isArray(args.ids) ? args.ids.flatMap((id) => str(id) ?? []) : [];
          if (!ids.length || ids.length > PAGE_MAX) throw bad(`ids must be a list of 1 to ${PAGE_MAX} ids.`);
          return plain({ items: await Promise.all(ids.map(async (id) => (await item(id)) ?? { id, found: false })) });
        }
        const id = str(args.id), found = id ? await item(id) : null;
        if (!id) throw bad("Give id or ids.");
        if (!found) throw notFound("The asset");
        return plain(found);
      },
    },
    ...filmReadTools(deps),
    {
      name: "estimate",
      description: [
        `The listed price of a job before it runs. ${limitName(deps)} in the answer is the least limit that lets it start: one take with its checks, and what Riff may make again by itself.`,
        `For an edit, give op (${MCP_EDIT_OPS.join(", ")}) and the clip's length in durationSec (for extend, the seconds added); for a recast, the source clip's length; for a reshoot, the jobId of its take.`,
        "quality or model prices it on another model than the one in use.",
        films ? "plan is the planning of a film, one price whatever its length or quality; get_film prices each step after it." : "",
      ].filter(Boolean).join(" "),
      inputSchema: { type: "object", properties: { kind: { type: "string", enum: [...ESTIMATE_KINDS, ...(films ? ["plan"] : [])] }, op: { type: "string", enum: [...MCP_EDIT_OPS] }, durationSec: { type: "number" }, count: { type: "number" }, jobId: { type: "string" }, ...pickProps() }, required: ["kind"] },
      async run(args, deps) {
        const kind = str(args.kind), out = (price: Priced): Json => ({ ...(quoteOut(deps, price.quote) as { [key: string]: Json }), ...leastLimit(deps, price) });
        if (kind === "plan" && films) return out({ quote: await priced(deps, { kind: "plan", film: true, planReview: true, durationSec: 0 }) });
        if (!ESTIMATE_KINDS.some((row) => row === kind)) throw bad(`kind must be ${ESTIMATE_KINDS.slice(0, -1).join(", ")} or ${ESTIMATE_KINDS.at(-1)}.`);
        const op = MCP_EDIT_OPS.find((row) => row === str(args.op));
        if (kind === "edit" && !op) throw bad(`op must be one of ${MCP_EDIT_OPS.join(", ")}.`);
        const durationSec = typeof args.durationSec === "number" && args.durationSec > 0 ? args.durationSec : 4;
        const count = typeof args.count === "number" && args.count >= 1 ? Math.min(8, Math.floor(args.count)) : 1;
        if (kind === "reshoot" && str(args.jobId)) return out(await reshootQuote(deps, await ownTake(deps, args.jobId)));
        const role = kind === "edit" ? await editRole(deps, op!) : kind === "image" ? "image" : kind === "hd" ? "videoFinal" : kind === "video" ? "videoPreview" : null;
        if (!role && (args.quality !== undefined || args.model !== undefined)) throw bad(kind === "recast" ? "Recast runs on the Recast model chosen in Settings." : "A reshoot runs on the model of its take: give jobId.");
        const pick = role ? pickFor(deps, role, args) : null;
        if (kind === "video" || kind === "image") return out(await newTakeQuote(deps, kind, { ...(kind === "video" ? { durationSec } : {}), count, modelOverride: pick }));
        if (kind === "recast") return out(await recastQuote(deps, { durationSec }));
        const quote = await priced(deps, { kind: kind!, durationSec: kind === "edit" ? editUnits({ op: op!, seconds: durationSec, durationSec }) : durationSec, count: kind === "hd" ? count : 1, ...(op && kind === "edit" ? { op } : {}), modelOverride: pick });
        return out(upToTimes(quote, kind === "reshoot" ? clipTakes(deps.settings.getQa()) : 1));
      },
    },
    {
      name: "job_status",
      description: "Where a job stands: queued, running, succeeded, failed or cancelled, with its progress, the library items it made, the film and shot it is for, and what it has cost so far.",
      inputSchema: { type: "object", properties: { id: { type: "string" } }, required: ["id"] },
      async run(args, deps) {
        const id = str(args.id);
        if (!id) throw bad("id is required.");
        const job = await deps.queue.get(id);
        if (!job || job.ownerId !== deps.ownerId) throw notFound("The job");
        const result = (job.result ?? {}) as { assetId?: unknown; assetIds?: unknown };
        const assetIds = Array.isArray(result.assetIds) ? result.assetIds.filter((v): v is string => typeof v === "string") : typeof result.assetId === "string" ? [result.assetId] : [];
        const progress = job.progress as { label?: unknown; fraction?: unknown; etaSec?: unknown } | null;
        const spent = deps.usage ? await deps.usage.total(deps.ownerId, { jobId: job.id }) : null;
        return plain({
          id: job.id,
          kind: job.kind,
          status: job.status,
          progress: progress ? { label: typeof progress.label === "string" ? progress.label : null, fraction: typeof progress.fraction === "number" ? progress.fraction : null, etaSec: typeof progress.etaSec === "number" ? progress.etaSec : null } : null,
          assetIds,
          ...(await filmOfJob(deps, job)),
          error: job.error ? { message: job.error.message, hint: job.error.hint } : null,
          ...(spent === null ? {} : { spent: priceOut(deps, spent) }),
        });
      },
    },
  ];
}

const ESTIMATE_KINDS = ["video", "image", "hd", "reshoot", "edit", "recast"] as const;

/** What a recast is priced with: pictures of people, the clip itself, and its sound, whose voice is taken out to be kept. */
const RECAST_SENDS = { hasReferences: true, hasGuide: true, hasAudio: true } as const;

/**
 * What a recast costs. Every shot of the clip is looked at for who is in it, and how many it has is known once it is read: one
 * is in the price, and as many as are ever looked at in the most it may come to.
 */
async function recastQuote(deps: McpDeps, query: Partial<JobQuoteQuery>): Promise<Priced> {
  const ask = (looks: number) => priced(deps, { ...query, kind: "recast", ...RECAST_SENDS, looks });
  return { quote: await ask(1), most: [[{ times: clipTakes(deps.settings.getQa()), quote: await ask(PIECE_SHOTS_MAX) }]] };
}

/** The film a job belongs to and the number of the shot it is for, where it belongs to one of this person's. */
async function filmOfJob(deps: McpDeps, job: Pick<Job, "payload">): Promise<{ film?: string; shot?: number }> {
  const filmId = plannerProjectOf(job.payload), film = filmId ? await deps.repository.getProject(filmId) : null;
  if (!film || film.ownerId !== deps.ownerId) return {};
  const p = (job.payload ?? {}) as { shotId?: unknown; take?: { shotId?: unknown } }, shotId = str(p.shotId) ?? str(p.take?.shotId);
  const shot = shotId ? await deps.repository.getShot(shotId) : null;
  return { film: film.id, ...(shot?.projectId === film.id ? { shot: shot.index + 1 } : {}) };
}

/**
 * The generative edits an AI app may start: the Editor's own, less a voiceover and a lip sync, which need the person's own
 * word that the voice or face is theirs or used with permission. An app cannot give that word for them.
 */
export const MCP_EDIT_OPS = ["fix", "extend", "bridge", "reframe", "upscale", "sfx", "music"] as const satisfies readonly EditOp[];
type McpEditOp = (typeof MCP_EDIT_OPS)[number];
/** The edits that may work on a part of a clip (`PART_OPS`): only that part is sent to the model and priced. */
export const MCP_PART_OPS: readonly McpEditOp[] = MCP_EDIT_OPS.filter((op) => PART_OPS.includes(op));

/** What the edits' models take now, read as the Editor's sheet reads it: with a model picked for one edit, that one's. Null when it cannot be read in time. */
async function editLimits(deps: McpDeps, pick?: { op: McpEditOp; model: ModelOverride } | null): Promise<EditSheetChoices | null> {
  return deps.spend ? soon(readEditChoices({ settings: deps.settings, secrets: deps.spend.secrets, pick })) : null;
}

/** One line for edit_clip's description: the longest part each edit takes now, so an app chooses a part before it asks. */
async function partLimitsLine(deps: McpDeps): Promise<string> {
  const limits = await editLimits(deps);
  const parts = MCP_PART_OPS.flatMap((op) => (limits?.clips[op]?.maxSec ? [`${op} up to ${limits.clips[op]!.maxSec} s`] : []));
  return [
    parts.length ? `The longest part each takes at a time: ${parts.join(", ")}.` : "",
    limits?.seconds?.length ? `extend adds ${secondsSaid(limits.seconds)}.` : "",
  ].filter(Boolean).join(" ");
}

/** One line for recast_video's description: the clips its model takes now. */
async function recastLimitsLine(deps: McpDeps): Promise<string> {
  const model = RECAST_MODELS.find((row) => row.key === deps.settings.getRecast().videoModel);
  const limits = deps.spend && model?.direct ? await soon(recastSourceLimits({ settings: deps.settings, secrets: deps.spend.secrets, pick: { provider: model.provider, id: model.draft } })) : null;
  return limits ? `It takes clips of ${secondsSaid([limits.minSec, limits.maxSec], true)} now.` : "";
}

/** A finished or failed take of this person's that can be made again. */
async function ownTake(deps: McpDeps, raw: unknown): Promise<Job> {
  const id = str(raw);
  if (!id) throw bad("jobId is required.");
  const job = await deps.queue.get(id);
  if (!job || job.ownerId !== deps.ownerId) throw notFound("The take in jobId");
  if (job.kind !== "video" && job.kind !== "image") throw bad("Reshoot makes a picture or a clip again: give the jobId of one.");
  return job;
}

/** What a new picture or clip costs. A picture its check finds a fault in is made once more; a clip as often as Settings allow. */
async function newTakeQuote(deps: McpDeps, kind: "video" | "image", query: Partial<JobQuoteQuery>): Promise<Priced> {
  const checks = deps.settings.getQa(), checked = checks.pictureCheck !== false;
  return kind === "video" ? upToTimes(await priced(deps, { kind, ...query }), clipTakes(checks)) : upToTimes(await priced(deps, { kind, pictureCheck: true, ...query }), checked ? 2 : 1);
}

/** What making a take again costs: on the model it was made on, at its own length and size. A picture made again is not checked again. */
async function reshootQuote(deps: McpDeps, job: Job): Promise<Priced> {
  const p = (job.payload ?? {}) as Record<string, unknown>;
  return job.kind === "image" ? { quote: await priced(deps, { kind: "image", jobId: job.id, durationSec: 0 }) }
    : upToTimes(await priced(deps, { kind: "reshoot", jobId: job.id, durationSec: typeof p.durationSec === "number" ? p.durationSec : 4, hasAudio: p.generateAudio === true }), clipTakes(deps.settings.getQa()));
}

/** Tools that can spend. They exist only while the caller may spend, and each call must name the most it may cost. */
function spendingTools(deps: McpDeps): Tool[] {
  const limit = limitName(deps);
  const env = deps.spend ? { settings: deps.settings, secrets: deps.spend.secrets } : null;
  const clips = env ? modelsLine(env, "videoPreview") : "", pictures = env ? modelsLine(env, "image") : "";
  const films = hasFilms(deps);
  return [
    ...filmSpendTools(deps),
    {
      name: "create_job",
      description: [`Start one video or image job.${films ? " For a film of several shots, use plan_film." : ""}`, ...guardWords(deps, "create_job")].join(" "),
      inputSchema: { type: "object", properties: { kind: { type: "string", enum: ["video", "image"] }, prompt: { type: "string" }, durationSec: { type: "number" }, aspectRatio: { type: "string" }, ...pickProps([clips && `Clips. ${clips}`, pictures && `Pictures. ${pictures}`].filter(Boolean).join(" ")), ...limitProps(deps) }, required: ["kind", "prompt", limit, "idempotencyKey"] },
      async run(args, deps) {
        return startGuarded("create_job", args, deps, { prepare: async (run) => {
          const kind = str(args.kind);
          if (kind !== "video" && kind !== "image") throw bad("kind must be video or image.");
          const prompt = str(args.prompt);
          if (!prompt) throw bad("prompt is required.");
          const durationSec = typeof args.durationSec === "number" && args.durationSec > 0 ? args.durationSec : 4;
          const aspectRatio = typeof args.aspectRatio === "string" ? args.aspectRatio : "";
          const role = kind === "video" ? "videoPreview" : "image", pick = pickFor(deps, role, args);
          // A clip from an app is made on the model Settings name, not the one a router would choose for it: that is what is priced.
          const standing = kind === "video" ? parseRolePick(deps.settings.getModelRoles()[role] ?? "") : null;
          const price = await newTakeQuote(deps, kind, { ...(kind === "video" ? { durationSec } : {}), ...(aspectRatio ? { aspectRatio } : {}), modelOverride: pick ?? (standing ? { provider: standing.provider, id: standing.id } : null) });
          const spend = deps.spend!;
          const common = { ownerId: deps.ownerId, queue: deps.queue, settings: deps.settings, secrets: spend.secrets, repository: deps.repository, hash: spend.hash };
          const body = { prompt, groupId: run, idempotencyKey: run, chainKey: run, ...(aspectRatio ? { aspectRatio } : {}), ...(kind === "video" ? { durationSec } : {}), ...(pick ? { modelOverride: pick } : {}) };
          return {
            ...price, large: kind === "video",
            start: async () => oneJob(kind === "video"
              ? await enqueueVideoJob({ ...common, body, storage: spend.storage, dataDir: deps.dataDir, gates: spend.gates, ledger: spend.ledger, log: spend.log })
              : await enqueueImageJob({ ...common, body })),
          };
        } });
      },
    },
    {
      name: "edit_clip",
      description: [
        `Change a clip in the library with one of the Editor's edits; the result is a new library item and the clip stays as it was.${films ? " The clip of a film's shot is changed with improve_take, which puts it back in the film." : ""}`,
        "op: fix changes how a marked area looks (prompt, region); extend adds seconds to the end; bridge makes a clip that leads from assetId to secondAssetId; reframe changes the shape (aspectRatio); upscale makes it sharper; sfx makes sound effects for it (prompt); music makes an instrumental bed from prompt and durationSec, with no clip.",
        `startMs and endMs, in the clip's own time, choose the part to edit for ${MCP_PART_OPS.join(", ")}: only that part is sent and priced (at least ${PART_MIN_SEC} s). Fix puts the change back into the whole clip, and a sound lands under its part; reframe and upscale make the part a new clip.`,
        ...guardWords(deps, "edit_clip"),
      ].join(" "),
      inputSchema: {
        type: "object",
        properties: {
          op: { type: "string", enum: [...MCP_EDIT_OPS] }, assetId: { type: "string" }, secondAssetId: { type: "string" }, prompt: { type: "string" },
          seconds: { type: "number", description: "For extend: the seconds to add." }, aspectRatio: { type: "string" },
          region: REGION,
          startMs: { type: "number" }, endMs: { type: "number" }, durationSec: { type: "number", description: "For music: how long it plays." },
          ...pickProps(),
          ...limitProps(deps),
        },
        required: ["op", limit, "idempotencyKey"],
      },
      async run(args, deps) {
        return startGuarded("edit_clip", args, deps, { prepare: async (run) => {
          const op = MCP_EDIT_OPS.find((o) => o === str(args.op));
          if (!op) throw bad(`op must be one of ${MCP_EDIT_OPS.join(", ")}.`);
          const source = op === "music" ? null : await ownAsset(deps, args.assetId, "video", "assetId");
          if (op === "bridge") await ownAsset(deps, args.secondAssetId, "video", "secondAssetId");
          const pick = pickFor(deps, await editRole(deps, op), args);
          const clipSec = source ? source.durationSec ?? 4 : typeof args.durationSec === "number" && args.durationSec > 0 ? args.durationSec : 30;
          const part = { op, startMs: typeof args.startMs === "number" ? args.startMs : null, endMs: typeof args.endMs === "number" ? args.endMs : null };
          // A part goes in place of the whole: it is what is priced, and what must fit the model.
          const durationSec = source ? editPartSec(part, clipSec) : clipSec;
          const limits = MCP_PART_OPS.includes(op) || op === "extend" ? await editLimits(deps, pick ? { op, model: pick } : null) : null;
          const limit = source ? limits?.clips[op] : undefined;
          if (limit?.maxSec && durationSec > limit.maxSec + 0.05) throw toolError(`This edit takes up to ${limit.maxSec} s at a time, and ${part.startMs === null ? "the clip" : "this part"} is ${Math.round(durationSec * 10) / 10} s. Give startMs and endMs for a part of at most ${limit.maxSec} s.`);
          if (limit?.minSec && durationSec < limit.minSec) throw toolError(`This edit needs at least ${limit.minSec} s. Give startMs and endMs for a longer part.`);
          const body: Record<string, unknown> = {
            op, assetId: source?.id ?? null, secondAssetId: op === "bridge" ? str(args.secondAssetId) : null, prompt: str(args.prompt) ?? "",
            seconds: args.seconds, aspectRatio: args.aspectRatio, region: args.region, startMs: args.startMs, endMs: args.endMs, durationSec: clipSec,
            ...(pick ? { modelOverride: pick } : {}),
          };
          // The edit's own rules (a prompt for a fix, a shape for reframe, and so on) are checked before it is priced.
          const edit = assertEditPayload({ ...body, provider: "check", modelId: "check" });
          // Its model makes the seconds and shapes it lists and no others, so one it does not make is refused, not made as another.
          if (op === "extend" && limits?.seconds?.length && !limits.seconds.includes(edit.seconds!)) throw toolError(`This edit adds ${secondsSaid(limits.seconds)}, not ${edit.seconds} s.`);
          if (op === "reframe" && limits?.aspects?.length && isAspectRatio(edit.aspectRatio) && !limits.aspects.includes(edit.aspectRatio as AspectRatio)) throw toolError(`This edit makes ${limits.aspects.join(", ")}. Give aspectRatio as one of those.`);
          const quote = await priced(deps, { kind: "edit", op, durationSec: editUnits({ op, seconds: edit.seconds, durationSec }), modelOverride: pick });
          const spend = deps.spend!;
          return {
            quote, large: EDIT_RESULT[op] === "video",
            start: async () => oneJob(await enqueueEditJob({ ownerId: deps.ownerId, body, groupId: run, queue: deps.queue, repository: deps.repository, settings: deps.settings, secrets: spend.secrets, hash: spend.hash })),
          };
        } });
      },
    },
    {
      name: "recast_video",
      description: [
        "Recast a clip from the library: the people in it become the people in the pictures, one picture each, and the motion, camera and sound stay.",
        "Say who becomes whom in prompt; people are also matched by where they stand, left to right. A clip shorter or longer than the Recast model takes is refused before anything is spent, and can be trimmed in the Editor. The draft it makes is a new library item.",
        ...guardWords(deps, "recast_video"),
      ].join(" "),
      inputSchema: {
        type: "object",
        properties: {
          sourceAssetId: { type: "string" },
          people: { type: "array", items: { type: "object", properties: { assetId: { type: "string" }, name: { type: "string" } }, required: ["assetId"] } },
          prompt: { type: "string" },
          ...limitProps(deps),
        },
        required: ["sourceAssetId", "people", limit, "idempotencyKey"],
      },
      async run(args, deps) {
        return startGuarded("recast_video", args, deps, { prepare: async (run) => {
          // An AI app gives one picture for each person and a sentence; that is the one-step route. Riff's own guided route
          // needs choices made on its screen, so it is not offered here.
          const model = RECAST_MODELS.find((row) => row.key === deps.settings.getRecast().videoModel);
          if (!model?.direct) throw toolError("Recast from an AI app runs on the one-step Recast model. Choose it in Settings, or recast this clip in the app.");
          const source = await ownAsset(deps, args.sourceAssetId, "video", "sourceAssetId");
          // The clip's known length against the one-step model's own limits; nothing is read from the clip itself.
          const issue = recastLengthIssue(source.durationSec ?? 0, await recastSourceLimits({ settings: deps.settings, secrets: deps.spend?.secrets, pick: { provider: model.provider, id: model.draft } }));
          if (issue) throw toolError(`${issue.message} ${issue.kind === "short" ? issue.hint : RECAST_TRIM_IN_EDITOR_HINT}`);
          if (!Array.isArray(args.people) || args.people.length === 0) throw bad("people needs one picture for each person.");
          const references: ReferenceUse[] = [];
          for (const [i, raw] of args.people.entries()) {
            const person = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
            const picture = await ownAsset(deps, person.assetId, "image", `people[${i}].assetId`);
            const name = str(person.name);
            references.push({ source: { type: "asset", id: picture.id }, role: "identity", strength: 1, ...(name ? { character: name.slice(0, 60) } : {}) });
          }
          const prompt = str(args.prompt) ?? "";
          const body: EnqueueRecastBody = { mode: model.modes?.[0] ?? "transfer", motionGuide: "fast", sourceAssetId: source.id, references, prompt, replaceRole: null, quality: "draft", durationSec: source.durationSec ?? undefined, groupId: run };
          const price = await recastQuote(deps, { sourceAssetId: source.id, durationSec: source.durationSec ?? 4 });
          const spend = deps.spend!;
          return {
            ...price, large: true,
            start: async () => oneJob(await withToolWork(deps.queue, deps.ownerId, "recast", () => enqueueRecastJob({ ownerId: deps.ownerId, body, queue: deps.queue, hash: spend.hash, gates: spend.gates, settings: deps.settings, secrets: spend.secrets, repository: deps.repository, storage: spend.storage, dataDir: deps.dataDir }))),
          };
        } });
      },
    },
    {
      name: "remove_background",
      description: [
        "Take the background out of a picture or a clip in the library; the result is a new library item and the original stays as it was.",
        ...guardWords(deps, "remove_background"),
      ].join(" "),
      inputSchema: { type: "object", properties: { assetId: { type: "string" }, ...limitProps(deps) }, required: ["assetId", limit, "idempotencyKey"] },
      async run(args, deps) {
        return startGuarded("remove_background", args, deps, { prepare: async (run) => {
          const id = str(args.assetId);
          if (!id) throw bad("assetId is required.");
          const row = await deps.repository.getAsset(id);
          if (!row || row.ownerId !== deps.ownerId) throw notFound("The picture or clip in assetId");
          if (row.kind !== "image" && row.kind !== "video") throw bad("assetId must be a picture or a clip from the library.");
          const media = row.kind;
          const quote = await priced(deps, { kind: media === "video" ? "matte" : "cutout", durationSec: row.durationSec ?? 4 });
          const spend = deps.spend!;
          return {
            quote, large: media === "video",
            start: async () => oneJob(await enqueueCutoutJob({ ownerId: deps.ownerId, assetId: row.id, name: row.name, groupId: run, media, queue: deps.queue, repository: deps.repository, settings: deps.settings, secrets: spend.secrets, hash: spend.hash })),
          };
        } });
      },
    },
    {
      name: "improve_take",
      description: [
        `Improve a finished take (its jobId${films ? ", for a shot of a film as get_film lists it" : ""}, or a picture's assetId) with one change, as the app's Improve does; the result is a new take and the original stays in the library.`,
        "kind, for a clip: look changes how something looks and keeps the motion (change, optional region, optional startSec and endSec); motion makes the marked seconds again on the take's own model, where that can start from a frame (change, startSec and endSec); cut ends the clip at startSec and hold freezes the frame at startSec to the end, both free. A picture takes change, an optional region, and optional aspectRatio and resolution; with no aspectRatio it keeps the picture's own shape.",
        films ? "An improved clip or picture of a film goes into its shot by itself, in place of the one it was made from, which get_film then lists under others: edit_plan's take or picture puts it back." : "",
        ...guardWords(deps, "improve_take"),
      ].filter(Boolean).join(" "),
      inputSchema: {
        type: "object",
        properties: {
          jobId: { type: "string" }, assetId: { type: "string", description: "For a picture, in place of its jobId." }, kind: { type: "string", enum: ["look", "motion", "cut", "hold"] }, change: { type: "string", description: "What should be different, in plain words." },
          region: REGION,
          startSec: { type: "number" }, endSec: { type: "number" }, aspectRatio: { type: "string" }, resolution: { type: "string" },
          ...limitProps(deps),
        },
        required: [limit, "idempotencyKey"],
      },
      async run(args, deps) {
        return startGuarded("improve_take", args, deps, { prepare: async (run) => {
          const jobId = str(args.jobId);
          const assetId = str(args.assetId);
          if (!jobId && !assetId) throw bad("Give jobId or assetId.");
          const kind = str(args.kind) ?? "look";
          if (!["look", "motion", "cut", "hold"].includes(kind)) throw bad("kind must be look, motion, cut or hold.");
          const job = jobId ? await deps.queue.get(jobId) : null;
          if (jobId && (!job || job.ownerId !== deps.ownerId)) throw notFound("The take in jobId");
          const result = job?.result as { assetId?: string; assetIds?: string[] } | null;
          const made = job ? (job.kind === "image" ? result?.assetIds?.[0] : result?.assetId) : assetId;
          const row = made ? await deps.repository.getAsset(made) : null;
          if (!row || row.ownerId !== deps.ownerId) throw notFound(job ? "The finished take in jobId" : "The picture in assetId");
          if (row.kind !== "image" && row.kind !== "video") throw bad("Improve works on a picture or a clip.");
          if (!job && row.kind === "video") throw bad("For a clip, give the jobId of the take that made it.");
          const clip = row.kind === "video";
          const start = typeof args.startSec === "number" ? args.startSec : null;
          const end = typeof args.endSec === "number" ? args.endSec : null;
          const spanSec = clip ? (start !== null && end !== null ? Math.max(0, end - start) : row.durationSec ?? 4) : 0;
          const free = clip && (kind === "cut" || kind === "hold");
          // A cut or a hold is made on this computer or server with no model: it is free.
          const quote: Quote = free ? { oneTake: 0 as MicroUsd, upTo: 0 as MicroUsd, lines: [{ label: "Edit", model: "riff-local", microUsd: 0 as MicroUsd }] }
            : await priced(deps, clip ? {
              kind: "edit", op: "fix",
              // Seconds made again run on the model the take itself was made on, so that is the one priced, or the one that says it cannot.
              ...(kind === "motion" ? { jobId: job!.id, remake: end !== null && end < (row.durationSec ?? 0) - 0.05 ? "inside" as const : "to-end" as const, durationSec: spanSec } : { durationSec: editUnits({ op: "fix", seconds: null, durationSec: spanSec }) }),
            } : { kind: "image-edit", durationSec: 0, ...(str(args.resolution) ? { resolution: str(args.resolution) } : {}) });
          const spend = deps.spend!;
          return {
            quote, large: clip && !free,
            start: async () => oneJob(await enqueueImproveTake({
              ownerId: deps.ownerId, groupId: run, jobId: job?.id ?? "", assetId: job ? undefined : row.id, kind, change: args.change, region: args.region, startSec: args.startSec, endSec: args.endSec,
              ...(clip ? {} : { aspectRatio: args.aspectRatio, resolution: args.resolution }),
              replayKey: run, queue: deps.queue, settings: deps.settings, secrets: spend.secrets, repository: deps.repository, hash: spend.hash,
            })),
          };
        } });
      },
    },
    {
      name: "reshoot",
      description: [
        `Make a take again from the same words and pictures (a jobId from create_job, a picture or a clip), on the model picked for it, else the one in use now; the new take sits beside the first, which stays.${films ? " A film's shots are made again with make_film, again: true." : ""}`,
        ...guardWords(deps, "reshoot"),
      ].join(" "),
      inputSchema: { type: "object", properties: { jobId: { type: "string" }, ...limitProps(deps) }, required: ["jobId", limit, "idempotencyKey"] },
      async run(args, deps) {
        return startGuarded("reshoot", args, deps, { prepare: async (run) => {
          const job = await ownTake(deps, args.jobId);
          const p = (job.payload ?? {}) as Record<string, unknown>;
          if (typeof p.prompt !== "string" || !p.prompt) throw bad("That take has no words to make again from.");
          // Made on its own, a film's take would cost the same and be in no film.
          const place = films ? await filmOfJob(deps, job) : {};
          if (place.film && place.shot) throw toolError(`That is shot ${place.shot} of a film. Make it again there: make_film with filmId ${place.film}, step ${job.kind === "image" ? "pictures" : "clips"}, shots [${place.shot}] and again: true.`);
          const spend = deps.spend!;
          const common = { ownerId: deps.ownerId, queue: deps.queue, settings: deps.settings, secrets: spend.secrets, repository: deps.repository, hash: spend.hash };
          const price = await reshootQuote(deps, job);
          if (job.kind === "image") {
            const body = { retry: true, reshoot: job.id, groupId: run, idempotencyKey: run, output: "still", mode: "text", prompt: p.prompt, resolution: p.resolution, n: p.n, viewAngleId: p.viewAngleId, useAs: p.useAs ?? "keyframe", aspectRatio: p.aspectRatio ?? "16:9", stylePresetId: p.stylePresetId ?? null, stylePackId: p.stylePackId ?? null, references: p.references ?? [] };
            return { ...price, large: false, start: async () => oneJob(await enqueueImageJob({ ...common, body: body as never })) };
          }
          const body = {
            retry: true, reshoot: job.id, groupId: run, chainKey: run, prompt: p.prompt, mode: p.mode === "image" || p.mode === "style" ? p.mode : "text", resolution: p.resolution, durationSec: typeof p.durationSec === "number" ? p.durationSec : 4, aspectRatio: p.aspectRatio ?? "16:9",
            startImageAssetId: p.startImageAssetId ?? null, lastImageAssetId: p.lastImageAssetId ?? null, cameraPresetId: p.cameraPresetId ?? null, stylePresetId: p.stylePresetId ?? null,
            generateAudio: p.generateAudio === true, motionGuide: p.motionGuide ?? null, references: p.references ?? [],
          };
          return { ...price, large: true, start: async () => oneJob(await enqueueVideoJob({ ...common, body: body as never, storage: spend.storage, dataDir: deps.dataDir, gates: spend.gates, ledger: spend.ledger, log: spend.log })) };
        } });
      },
    },
    {
      name: "cancel_job",
      description: `Cancel a queued job you started. A job already running is left to finish.${films ? " With filmId instead of id, everything still waiting for that film is stopped, and what is running starts nothing after it." : ""}`,
      inputSchema: { type: "object", properties: { id: { type: "string" }, ...(films ? { filmId: { type: "string" } } : {}) }, ...(films ? {} : { required: ["id"] }) },
      async run(args, deps) {
        if (!maySpend(deps) || !deps.spend) throw toolError(offMessage(deps));
        const id = str(args.id);
        if (films && !id && args.filmId !== undefined) {
          const film = await ownFilm(deps, args.filmId);
          return plain({ ok: true, film: film.id, stopped: await stopPlannerWork({ ownerId: deps.ownerId, projectId: film.id, queue: deps.queue, repository: deps.repository }) });
        }
        if (!id) throw bad(films ? "Give id or filmId." : "id is required.");
        const job = await deps.queue.get(id);
        if (!job || job.ownerId !== deps.ownerId) throw notFound("The job");
        const cancelled = await deps.queue.cancel(id);
        return plain({ ok: Boolean(cancelled), status: (cancelled ?? job).status });
      },
    },
  ];
}

/** The JSON-RPC side of an MCP server: one request in, one response out (null for a notification). */
export function createMcpHandler(given: McpDeps, extraTools: Tool[] = []) {
  const deps: McpDeps = { ...given, queue: stampStart(given.queue, () => "ai-app") };
  // Built for each request: the models a description names follow the person's keys and Settings, which can change meanwhile.
  const offered = (): Tool[] => [...readTools(deps), ...(maySpend(deps) ? spendingTools(deps) : []), ...extraTools];
  /** What a tool's words add from the models in use now. */
  const more: Record<string, (deps: McpDeps) => Promise<string>> = { edit_clip: partLimitsLine, recast_video: recastLimitsLine, plan_film: clipLimitsLine };
  return async function handle(msg: RpcRequest): Promise<RpcResponse | null> {
    const id = msg.id ?? null;
    const ok = (result: Json): RpcResponse => ({ jsonrpc: "2.0", id, result });
    const fail = (code: number, message: string): RpcResponse => ({ jsonrpc: "2.0", id, error: { code, message } });
    if (msg.id === undefined) return null;
    switch (msg.method) {
      case "initialize":
        return ok({ protocolVersion: MCP_PROTOCOL, capabilities: { tools: {} }, serverInfo: { name: "riff", version: deps.version ?? "0.0.0" } });
      case "ping":
        return ok({});
      case "tools/list": {
        const tools = await Promise.all(offered().map(async (t) => {
          const line = await more[t.name]?.(deps);
          return { name: t.name, description: line ? `${t.description} ${line}` : t.description, inputSchema: t.inputSchema };
        }));
        return ok({ tools });
      }
      case "tools/call": {
        const name = str(msg.params?.name);
        // A spending tool that is off is still found, so its answer says where to turn it on.
        const tool = [...offered(), ...spendingTools(deps)].find((t) => t.name === name);
        if (!tool) return fail(-32602, `Unknown tool ${name ?? ""}.`);
        const args = msg.params?.arguments && typeof msg.params.arguments === "object" ? (msg.params.arguments as Record<string, unknown>) : {};
        try {
          return ok({ content: [{ type: "text", text: JSON.stringify(await tool.run(args, deps)) }] });
        } catch (e) {
          if ((e as { rpcCode?: number }).rpcCode) return fail((e as { rpcCode: number }).rpcCode, (e as Error).message);
          return ok({ content: [{ type: "text", text: said(e) }], isError: true });
        }
      }
      default:
        return fail(-32601, `Method not found: ${msg.method}`);
    }
  };
}

/** Newline-delimited JSON-RPC over a pair of streams, as MCP's stdio transport defines it. */
export function serveStdio(handle: ReturnType<typeof createMcpHandler>, input: AsyncIterable<string | Buffer>, write: (line: string) => void): Promise<void> {
  return (async () => {
    let buffer = "";
    const pending: Promise<void>[] = [];
    const dispatch = (line: string) => {
      let msg: RpcRequest;
      try {
        msg = JSON.parse(line) as RpcRequest;
      } catch {
        write(JSON.stringify({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } }));
        return;
      }
      pending.push(handle(msg).then((res) => { if (res) write(JSON.stringify(res)); }));
    };
    for await (const chunk of input) {
      buffer += chunk.toString();
      let at = buffer.indexOf("\n");
      while (at >= 0) {
        const line = buffer.slice(0, at).trim();
        buffer = buffer.slice(at + 1);
        if (line) dispatch(line);
        at = buffer.indexOf("\n");
      }
    }
    if (buffer.trim()) dispatch(buffer.trim());
    await Promise.all(pending);
  })();
}
