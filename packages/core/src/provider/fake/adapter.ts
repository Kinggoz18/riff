import { fakeDepthBytes } from "./depth.js";
import { recordedVideoBytes, recordedVideoUrl } from "./recorded-video.js";
import { invalidInput } from "../../errors.js";
import { likenessRejectedError } from "../http.js";
import type { ByteStream } from "../../storage.js";
import type { BilledCost } from "../../types.js";
import { billedCost, billedLine } from "../../usage/settle.js";
import { shouldSampleVideoFrames } from "../frames.js";
import type { CatalogModel, Prediction, ProviderKind } from "../models.js";
import { capabilitiesFromSchema, requiredInputFields, type OpenApiSchema } from "../schema.js";
import type { ProviderClient } from "../types.js";
import { END_FRAME_KEYS, START_FRAME_KEYS } from "../face.js";
import { fakeCatalog, fakeFind, fakeSearch } from "./catalog.js";
import { fakeClipBytes, fakeHdClipBytes } from "./clip.js";
import { FAKE_STILL_URL, fakeStillBytes } from "./still.js";
import { FAKE_EMPTY_MASK_URL, FAKE_MASK_URL, fakeEmptyMaskBytes, fakeMaskBytes } from "./mask.js";
import { FAKE_VOCALS_URL, fakeVocalsBytes } from "./vocals.js";
import { FAKE_CLIP_URL, FAKE_HD_CLIP_URL, fakeTextOutput, pollSequence, scenarioFromInput, type FakeScenario } from "./scenarios.js";

type Job = {
  scenario: FakeScenario;
  polls: Prediction[];
  index: number;
  cancelled: boolean;
  likenessResult?: boolean;
  request?: { input: Parameters<ProviderClient["submit"]>[0]["input"] };
  /** What the fake bill says this call cost once it succeeds: $0.01, or $0.20 for `[cost]`. `[no-cost]` is never billed. */
  billedUsd?: number | null;
};

export const FAKE_BILLING_SOURCE = "fake billing events";

export type FakeJobSnapshot = {
  seq: number;
  jobs: Record<string, Job>;
  keys?: Record<string, string>;
};

export type FakeJobStore = {
  captureRequests?: boolean;
  load(): FakeJobSnapshot | null;
  save(snapshot: FakeJobSnapshot): void;
};

export function memoryFakeJobStore(seed?: FakeJobSnapshot): FakeJobStore {
  let data: FakeJobSnapshot = seed ?? { seq: 0, jobs: {} };
  return {
    load: () => ({ seq: data.seq, jobs: { ...data.jobs }, keys: { ...data.keys } }),
    save: (next) => {
      data = { seq: next.seq, jobs: { ...next.jobs }, keys: { ...next.keys } };
    },
  };
}

let storeFactory: ((kind: ProviderKind) => FakeJobStore) | null = null;

export function setFakeJobStoreFactory(fn: ((kind: ProviderKind) => FakeJobStore) | null): void {
  storeFactory = fn;
}

export function fakeJobStoreFor(kind: ProviderKind): FakeJobStore | undefined {
  return storeFactory?.(kind);
}

function missingRequired(schema: OpenApiSchema | null | undefined, input: Record<string, unknown>): string | null {
  for (const key of requiredInputFields(schema)) {
    const value = input[key];
    if (value === undefined || value === null || value === "") return key;
  }
  return null;
}

function isHdOutput(listed: CatalogModel | null, input: Record<string, unknown>): boolean {
  if (listed?.caps.upscaleHints) return true;
  const res = [input.resolution, input.target_resolution, input.mode === "pro" ? "1080p" : input.mode === "4k" ? "4k" : ""].filter((v) => typeof v === "string").join(" ");
  return /1080p|4k/i.test(res);
}

async function* clipStream(hd: boolean): ByteStream {
  yield hd ? fakeHdClipBytes() : fakeClipBytes();
}

async function* stillStream(): ByteStream {
  yield fakeStillBytes();
}

async function* maskStream(empty: boolean): ByteStream {
  yield empty ? fakeEmptyMaskBytes() : fakeMaskBytes();
}

async function* vocalsStream(): ByteStream {
  yield fakeVocalsBytes();
}

function isSegmentModel(listed: CatalogModel | null): boolean {
  if (!listed) return false;
  return listed.description === "segment" || listed.id.includes("sam-3");
}

/** Sound effects and speech return a sound, not a picture or a clip. */
function isSoundModel(listed: CatalogModel | null): boolean {
  return listed?.description === "sfx" || listed?.description === "speech" || listed?.description === "music";
}

function isStemModel(listed: CatalogModel | null): boolean {
  if (!listed) return false;
  return listed.description === "stemSplit" || listed.id.includes("demucs");
}

export function createFakeProvider(opts: { kind?: ProviderKind; store?: FakeJobStore; schemas?: Readonly<Record<string, OpenApiSchema>> } = {}): ProviderClient {
  const kind: ProviderKind = opts.kind ?? "replicate";
  const store = opts.store;
  const find = (id: string) => {
    const model = fakeFind(kind, id);
    const schema = opts.schemas?.[id];
    return model && schema ? { ...model, schema, caps: capabilitiesFromSchema(schema, model.id) } : model;
  };
  const loaded = store?.load();
  const jobs = new Map<string, Job>(Object.entries(loaded?.jobs ?? {}));
  const keys = new Map<string, string>(Object.entries(loaded?.keys ?? {}));
  let seq = loaded?.seq ?? 0;
  const persist = () => {
    store?.save({ seq, jobs: Object.fromEntries(jobs), keys: Object.fromEntries(keys) });
  };

  const modelOrThrow = (id: string): CatalogModel => {
    const found = find(id);
    if (found) return found;
    const listed = fakeCatalog(kind);
    if (listed[0] && (id === "v1" || id === listed[0].versionId)) return listed[0];
    throw invalidInput("That model is not listed.", "Pick another model in Settings.");
  };

  return {
    kind,
    countModels: async () => fakeCatalog(kind).length,
    listModels: async () => fakeCatalog(kind),
    searchModels: async (query) => fakeSearch(kind, query),
    getModel: async (id) => modelOrThrow(id),
    getVersion: async (id, version) => {
      const model = find(id) ?? fakeCatalog(kind)[0];
      if (!model?.schema) throw invalidInput("That model is not listed.", "Pick another model in Settings.");
      return { id: version || model.versionId || id, schema: model.schema as OpenApiSchema };
    },
    submit: async (body) => {
      if (body.idempotencyKey) {
        const existingId = keys.get(body.idempotencyKey);
        const existing = existingId ? jobs.get(existingId) : undefined;
        if (existing && existingId) {
          const i = Math.min(existing.index, existing.polls.length - 1);
          return existing.polls[i]!;
        }
      }
      const listed =
        (body.model ? find(body.model) : null) ??
        fakeCatalog(kind).find((m) => m.id === body.version || m.versionId === body.version) ??
        null;
      const model = listed ?? (body.version === "v1" ? fakeCatalog(kind)[0] ?? null : null);
      if (model) {
        const missing = missingRequired(model.schema, body.input ?? {});
        if (missing) throw invalidInput(`This model needs ${missing}.`, "Add it and try again.");
        // An endpoint that only animates a picture is refused with none, as the real one is.
        if (/\/image-to-video$/.test(model.id) && !START_FRAME_KEYS.some((key) => body.input?.[key]) && !END_FRAME_KEYS.some((key) => body.input?.[key])) throw invalidInput("This model needs a start or an end picture.", "Add it and try again.");
      }
      if (listed && shouldSampleVideoFrames(listed.caps)) {
        const images = body.input?.images ?? body.input?.image ?? body.input?.image_urls;
        const videos = body.input?.videos ?? body.input?.video ?? body.input?.video_url;
        const hasImage = Array.isArray(images) ? images.length > 0 : Boolean(images);
        const hasVideo = Array.isArray(videos) ? videos.length > 0 : Boolean(videos);
        if (hasVideo && !hasImage) {
          throw invalidInput("This model takes stills, not video.", "Sample frames at 1 per second, up to 12.");
        }
      }
      const prompt = typeof body.input?.prompt === "string" ? body.input.prompt : "";
      if (prompt.includes("[likeness-submit]")) {
        throw likenessRejectedError("The images or videos provided may contain likenesses of real people.");
      }
      const scenario = scenarioFromInput(body.input ?? {});
      seq += 1;
      const route = body.route ?? "standard";
      // Each provider numbers its own, and a hold is matched to its call by this id: two stand-ins side by side must not share one.
      const id = `fake:${route}:${scenario}:${kind === "replicate" ? "" : `${kind}-`}${seq}`;
      const imageOut = Boolean(listed?.caps.imageOut && !listed.caps.videoOut && listed.description !== "video-matte");
      const textOut = Boolean(listed?.caps.textOut && !listed.caps.imageOut && !listed.caps.videoOut);
      const nRaw = body.input?.n;
      const n = typeof nRaw === "number" && Number.isFinite(nRaw) ? Math.max(1, Math.min(8, Math.floor(nRaw))) : 1;
      const blob = JSON.stringify(body.input ?? {});
      const output = imageOut
        ? n === 1
          ? FAKE_STILL_URL
          : Array.from({ length: n }, (_, i) => `${FAKE_STILL_URL}?i=${i}`)
        : isSegmentModel(listed)
          ? blob.includes("[mask-fail]")
            ? FAKE_EMPTY_MASK_URL
            : FAKE_MASK_URL
        : isStemModel(listed) || isSoundModel(listed)
          ? FAKE_VOCALS_URL
        : listed?.id.includes("depth-anything")
          ? "https://files.example/fake/depth.mp4"
        : textOut
          ? fakeTextOutput(scenario, prompt)
          : body.outputShape
            ? recordedVideoUrl(body.outputShape.durationSec, isHdOutput(listed, body.input ?? {}))
          : isHdOutput(listed, body.input ?? {})
            ? FAKE_HD_CLIP_URL
            : FAKE_CLIP_URL;
      const failMessage = prompt.includes("[e005]")
        ? "E005: The input images may contain a real person."
        : imageOut
          ? "The model could not make this still."
          : textOut
            ? "The score could not be read."
            : "The model could not make this clip.";
      const polls = pollSequence(
        id,
        prompt.includes("[e005]") ? "failure" : prompt.includes("[likeness-result]") ? "cancelled" : scenario,
        output ?? undefined,
        failMessage,
      );
      // Like Fal and Replicate, the call itself never says what it cost: the fake bill does, afterwards (`billedCosts`).
      const billedUsd = blob.includes("[no-cost]") ? null : blob.includes("[cost]") ? 0.2 : 0.01;
      jobs.set(id, {
        billedUsd,
        scenario,
        polls,
        index: 1,
        cancelled: false,
        likenessResult: prompt.includes("[likeness-result]"),
        ...(store?.captureRequests ? { request: { input: body.input ?? {} } } : {}),
      });
      if (body.idempotencyKey) keys.set(body.idempotencyKey, id);
      persist();
      return polls[0]!;
    },
    getPrediction: async (predictionId) => {
      const job = jobs.get(predictionId);
      if (!job) throw invalidInput("The generation was not found.", "Reshoot.");
      if (job.cancelled) {
        return {
          id: predictionId,
          status: "canceled",
          output: null,
          error: null,
          costUsd: null,
          urls: { get: null, cancel: null },
        };
      }
      if (job.likenessResult && job.index >= job.polls.length) {
        throw likenessRejectedError("The images or videos provided may contain likenesses of real people.");
      }
      const i = Math.min(job.index, job.polls.length - 1);
      const row = job.polls[i]!;
      if (job.index < job.polls.length) {
        job.index += 1;
        persist();
      }
      return row;
    },
    cancelPrediction: async (predictionId) => {
      const job = jobs.get(predictionId);
      if (job) {
        job.cancelled = true;
        persist();
      }
    },
    // Replays a provider's bill: a call is billed once its success has been read, and only then (failed calls are free).
    billedCosts: async (predictionIds) => {
      const billed: Record<string, BilledCost> = {};
      for (const id of predictionIds) {
        const job = jobs.get(id);
        const served = job ? job.polls.slice(0, Math.min(job.index, job.polls.length)) : [];
        if (!job || job.billedUsd === null || job.billedUsd === undefined || !served.some((poll) => poll.status === "succeeded")) continue;
        const line = billedLine({ unit: "request", quantity: 1, unitPriceUsd: job.billedUsd, subtotalUsd: job.billedUsd, discountUsd: 0, totalUsd: job.billedUsd });
        if (line) billed[id] = billedCost(FAKE_BILLING_SOURCE, [line]);
      }
      return billed;
    },
    streamUrl: async (url) => ({
      contentType: url.includes("vocals.wav")
        ? "audio/wav"
        : url.includes("still.png") || url.includes("mask.png") || url.includes("mask-empty.png")
          ? "image/png"
          : "video/mp4",
      body: url === "https://files.example/fake/depth.mp4" ? (async function* () { yield fakeDepthBytes(); })() : recordedVideoBytes(url) ? (async function* () { yield recordedVideoBytes(url)!; })() : url.includes("vocals.wav")
        ? vocalsStream()
        : url.includes("mask-empty.png")
          ? maskStream(true)
          : url.includes("mask.png")
            ? maskStream(false)
            : url.includes("still.png")
              ? stillStream()
              : clipStream(url.includes("clip-hd")),
    }),
  };
}
