import { onPickProvider, reachablePick } from "../settings/pick-provider.js";
import { contextScope, productCheck, projectInputs, attachProjectCast } from "./project-inputs.js";
import { filmPictureModel, noRoomHint, referenceRoomLine,
  assertRosterAllows,
  effectiveOverride,
  parseModelOverride,
  withModelOverride,
  outputCapabilities,
  requireChosenOutput,
  assertReferenceCombination,
  applyLook,
  applyView,
  compileShot,
  freezeCompile,
  parseShotSpec,
  specHash,
  assertImagePayload,
  headCount,
  knownAs,
  shownIn, namedCast,
  takeRuleLines,
  remakeLine,
  cameraCap,
  shotPromptRoom,
  isStylePackId,
  isLookPresetId,
  emptyImagePayload,
  nearestAspectRatio,
  IMAGE_JOB_TIMEOUT_MS,
  IMAGE_PROMPT_MAX,
  fitPrompt,
  imageCountMax,
  imageIdempotencyKey,
  imageReferenceCap,
  imageResolution,
  invalidInput,
  loadRoleModel,
  newId,
  parseReferenceUses,
  picksForTier,
  schemaTakesImageIn,
  sheetCount,
  systemClock,
  type Clock,
  type HashFactory,
  type ImagePayload,
  type ImageResult,
  type ImageUseAs,
  type Job,
  type JobQueue,
  type Repository,
} from "@riff/core";
import { photorealWithStyle, styleProfile } from "@riff/core";
import { clientForRole } from "../provider/for-role.js";
import type { SecretBox } from "../secrets/secrets.js";
import type { ModelRoles, SettingsStore } from "../settings/settings-store.js";
import { countReferenceImages, freezeReferenceUses } from "./library-api.js";
import { modelForPictures } from "../provider/picture-endpoint.js";
import { SameInputsError } from "./same-inputs.js";
import { matchingReferenceSnapshot, resolveStylePhrase, resolveStylePresetId } from "./style-api.js";

export type EnqueueImageBody = {
  /** Make two stills and let one vision check pick. */
  pickBest?: boolean;
  /** Replays with the same key return the same job. Used by callers outside the app. */
  idempotencyKey?: string;
  /** Create: when these inputs already made a picture that is still here, say so (`SameInputsError`) instead of handing it back. */
  askSame?: boolean;
  /** Make another picture from the same inputs. */
  newTake?: boolean;
  /** This job only: a model other than the Settings pick. */
  modelOverride?: unknown;
  strictOutput?: boolean;
  mode?: string;
  prompt?: string;
  useAs?: string;
  aspectRatio?: string;
  resolution?: string;
  n?: number;
  references?: ImagePayload["references"];
  groupId?: string;
  projectId?: string | null;
  shotId?: string | null;
  reshoot?: string | null;
  retry?: boolean;
  spec?: unknown;
  /** Looks up project memory for the compile without tying the take to the project. */
  memoryProjectId?: string | null;
  /** Create: tie this still to the open project, so it gets the project's place, pinned cast and rules for what it leaves open. */
  useProject?: boolean;
  sendAsWritten?: boolean;
  photoreal?: boolean;
  lookPresetId?: string | null;
  avatarId?: string | null;
  viewLabels?: string[];
  stylePresetId?: string | null;
  stylePackId?: string | null;
  panelShotIds?: string[];
  viewAngleId?: string | null;
  shotPicture?: "first" | "preview" | "end" | "set";
  castSheet?: { projectId: string; castId: string; then?: "pictures"; shotIds?: string[] };
  placeLead?: { projectId: string; shotIds?: string[] };
  replaces?: string;
  /** Planner stills: rule lines said after the shot's words, most important first. Added while the model's prompt has room. */
  rules?: string[];
  /** Planner stills: look at the finished picture once (Settings, Quality). */
  check?: ImagePayload["check"];
  priorFaults?: ImagePayload["priorFaults"];
  editSource?: { assetId: string; sourceJobId: string; change?: string };
};

/** Room left after the rules for what is compiled in after them (the view, the cast's look lines). */
const RULES_RESERVE = 400;
/** About what the legend says for one attached picture. */
const LEGEND_LINE_RESERVE = 170;

/** The words with as many rule lines as fit in `room`, in order. A line that does not fit is skipped, a shorter later one may still go. */
export function withRules(words: string, rules: readonly string[], room: number): string {
  let out = words;
  let left = room;
  for (const line of rules) {
    const text = line.trim();
    if (!text || out.includes(text) || text.length + 1 > left) continue;
    out = `${out} ${text}`;
    left -= text.length + 1;
  }
  return out;
}

function filledRoles(settings: SettingsStore): ModelRoles {
  const roles = settings.getModelRoles();
  const extras = Object.fromEntries(Object.entries(roles).filter(([, v]) => v)) as Partial<ModelRoles>;
  return { ...picksForTier("medium"), ...extras };
}

/** The picture model of the film this picture is made for (a shot's own, or its cast's), where one was chosen for it. */
async function filmPick(opts: { ownerId: string; body: EnqueueImageBody; settings: SettingsStore; repository: Repository }, role: "image" | "imageEdit") {
  const of = opts.body.shotId ? opts.body.projectId : opts.body.castSheet?.projectId;
  const film = of ? await opts.repository.getProject(of) : null;
  return film?.ownerId === opts.ownerId ? filmPictureModel(film.world, role, opts.settings.getOfferedRoster()) : null;
}

export async function enqueueImageJob(opts: {
  ownerId: string;
  body: EnqueueImageBody;
  queue: JobQueue;
  settings: SettingsStore;
  secrets: SecretBox;
  repository: Repository;
  hash: HashFactory;
  clock?: Clock;
}): Promise<Job<ImagePayload>> {
  const clock = opts.clock ?? systemClock;
  const prompt = typeof opts.body.prompt === "string" ? opts.body.prompt.trim() : "";
  if (!prompt) throw invalidInput("Describe the shot first.", "");
  const stylePackId =
    typeof opts.body.stylePackId === "string" && isStylePackId(opts.body.stylePackId) ? opts.body.stylePackId : null;
  // What this still is to its project: a plan's picture, a take tied to it on purpose, or a take on its own.
  const scope = contextScope(opts.body);
  const projectData = !opts.body.reshoot ? await projectInputs({ scope, repository: opts.repository, ownerId: opts.ownerId, projectId: opts.body.projectId ?? opts.body.memoryProjectId, text: prompt, references: parseReferenceUses(opts.body.references ?? []) }) : { memory: null, references: parseReferenceUses(opts.body.references ?? []) };
  const styleRaw = "stylePresetId" in opts.body ? (typeof opts.body.stylePresetId === "string" ? opts.body.stylePresetId : null) : projectData.memory?.look.stylePackId ?? null;
  const stylePresetId = stylePackId ? null : await resolveStylePresetId({ id: styleRaw, repository: opts.repository });
  if (opts.body.mode === "style" && !stylePresetId && !stylePackId) throw invalidInput("Choose a style pack on Look.", "");
  const stylePhraseText = stylePackId ? null : await resolveStylePhrase({ id: stylePresetId, repository: opts.repository });
  const groupId = typeof opts.body.groupId === "string" ? opts.body.groupId.trim() : "";
  if (!groupId || groupId.length > 80) throw invalidInput("The session is not valid.", "Reload the page.");
  const roles = filledRoles(opts.settings);
  const useAs = (["keyframe", "sheet", "first", "last", "edit"] as const).includes(opts.body.useAs as ImageUseAs)
    ? (opts.body.useAs as ImageUseAs)
    : "keyframe";
  const uses = parseReferenceUses(opts.body.references ?? []);
  assertReferenceCombination(uses, { style: opts.body.stylePresetId || opts.body.stylePackId, start: null });
  const hasSubject = uses.some(use => ["identity", "object", "outfit"].includes(use.role));
  const viewAngleId = useAs === "edit" && hasSubject && typeof opts.body.viewAngleId === "string" ? opts.body.viewAngleId : null;
  const imageRole = useAs === "edit" ? "imageEdit" : "image";
  const sourceForOverride = opts.body.reshoot ? await opts.queue.get((await opts.repository.getGeneration(opts.body.reshoot))?.jobId ?? opts.body.reshoot) : null;
  const requested = reachablePick(opts.settings, imageRole,
    parseModelOverride(opts.body.modelOverride) ??
    (sourceForOverride?.ownerId === opts.ownerId && sourceForOverride.kind === "image" ? parseModelOverride((sourceForOverride.payload as { modelOverride?: unknown }).modelOverride) : null) ??
    await filmPick(opts, imageRole));
  // A model on the service's other provider takes the whole job there: its price, its checks and what follows it.
  const moved = onPickProvider(opts, imageRole, requested);
  if (moved) return await enqueueImageJob(moved);
  const modelOverride = requested && opts.settings.offersBoth() ? requested : effectiveOverride(roles, imageRole, requested);
  // A reshoot of an improved picture changes the same picture again: its picture to change rides along.
  const editSource = opts.body.editSource ?? (sourceForOverride?.ownerId === opts.ownerId && sourceForOverride.kind === "image" ? (sourceForOverride.payload as ImagePayload).editSource : undefined);
  // Where a service chooses the models, only its roster's run: a pick it never listed, or has since turned off, is refused.
  assertRosterAllows(opts.settings.getModelRoster(), imageRole, withModelOverride(roles, imageRole, modelOverride)[imageRole]);
  const picked = clientForRole({
    roles: withModelOverride(roles, imageRole, modelOverride),
    role: imageRole,
    getKey: (kind) => opts.secrets.getText(kind),
  });
  const oneOff = await freezeReferenceUses({ repository: opts.repository, uses: projectData.references, cap: Number.MAX_SAFE_INTEGER });
  // A cast or anything else with pictures goes to the picked model's own endpoint for pictures, where it has one.
  const selectedCast = parseShotSpec(opts.body.spec ?? {}).subjects.flatMap((subject) => (subject.castId ? [subject.castId] : []));
  const pictures = !editSource && attachProjectCast(projectData.memory, prompt, oneOff, Number.MAX_SAFE_INTEGER, selectedCast, scope !== "own").references.length > 0;
  const client = picked.client;
  const { pick, model } = await modelForPictures({ client, pick: picked.pick, model: await loadRoleModel(client, picked.pick), pictures, roster: opts.settings.getModelRoster() });
  // Improving a picture sends the picture alone; its people are kept by the words, never by attaching their pictures.
  const imageRoom = imageReferenceCap(model.caps.referenceImageMax, model.caps.imageIn || schemaTakesImageIn(model.schema), model.caps.imagesIn);
  const castInputs = editSource ? { references: [] as typeof oneOff, excluded: [] as string[], blocked: undefined } : attachProjectCast(projectData.memory, prompt, oneOff, imageRoom, selectedCast, scope !== "own");
  if (castInputs.blocked) throw invalidInput(castInputs.blocked, noRoomHint(imageRoom));
  const promptCap = cameraCap(model.caps.promptMax, IMAGE_PROMPT_MAX);
  // A Planner shot may be a whole scripted scene; the picture is made from it shortened to the same model-sized room.
  const shotRoom = shotPromptRoom(model.caps.promptMax, pick.id);
  const words = opts.body.shotId && prompt.length > shotRoom ? fitPrompt(prompt, shotRoom) : prompt;
  // A Planner still's rules follow the words, most important first, while this model's own prompt limit has room for them,
  // the legend that names each picture, and the cast lines. They are never cut mid-line and never push the words out.
  const ruleRoom = promptCap - words.length - RULES_RESERVE - LEGEND_LINE_RESERVE * (parseReferenceUses(opts.body.references ?? []).length + (projectData.memory?.cast.length ?? 0));
  // A still made in Create holds to the same rules as a Planner still and is looked at the same way: through the same
  // functions, with the people it names or lists counted from the project cast.
  const ownTake = !opts.body.rules && !opts.body.shotPicture && !opts.body.castSheet && !opts.body.avatarId && !opts.body.stylePackId && !editSource && !opts.body.reshoot && !opts.body.panelShotIds?.length && opts.body.useAs !== "sheet" && opts.body.mode !== "style";
  const takeUses = parseReferenceUses(opts.body.references ?? []);
  const pickedIds = new Set(parseShotSpec(opts.body.spec ?? {}).subjects.flatMap((subject) => (subject.castId ? [subject.castId] : [])));
  const takeCast = (projectData.memory?.cast ?? []).filter((item) => pickedIds.has(item.id) || namedCast(shownIn(prompt), projectData.memory).includes(item.name));
  const takeKnown = takeCast.filter((item) => item.kind === "person" || item.kind === "creature").map(knownAs), takePeople = takeKnown.length;
  const takeFacts = { words: prompt, full: takePeople, backs: [] as string[], cast: takeKnown, object: takeUses.some((use) => use.role === "object") || takeCast.some((item) => item.kind === "product" && item.references.length > 0), identity: takeUses.some((use) => use.role === "identity" || use.source.type === "avatar") || takeCast.some((item) => item.kind !== "product" && item.references.length > 0) };
  const takeRules = ownTake ? takeRuleLines({ ...takeFacts, still: true, attached: takeUses.length > 0 || takeCast.some((item) => item.references.length > 0) }) : [];
  const takeCheck: ImagePayload["check"] | undefined = ownTake ? { kind: "shot", people: takePeople > 0 ? headCount(prompt, takePeople, 0, takeKnown) : null } : undefined;
  const fitted = withRules(words, opts.body.rules ?? [], ruleRoom);
  // A drawn style takes no lens or film-stock look (the style record decides, as for clips).
  const lookId = !styleProfile(stylePresetId ?? stylePackId).lensLooks ? null : "lookPresetId" in opts.body ? (isLookPresetId(opts.body.lookPresetId) ? opts.body.lookPresetId! : null) : projectData.memory?.look.lookPresetId ?? null;
  const styled = applyLook(fitted, null, stylePackId ? null : stylePhraseText, promptCap, lookId);
  const withView = applyView(styled, viewAngleId);
  // A reshoot keeps the saved words. Otherwise Riff's additions are compiled once and frozen with the still.
  let compiled: ReturnType<typeof freezeCompile> | undefined;
  let specHashValue: string | undefined;
  let sent = withView;
  if (!opts.body.reshoot) {
    const spec = parseShotSpec(opts.body.spec ?? {}, { aspect: (opts.body.aspectRatio as never) ?? "16:9" });

    const result = compileShot({
      userText: withView,
      spec,
      modelId: pick.id,
      features: { negativeField: model.caps.negativeField },
      memory: projectData.memory,
      scope,
      rules: takeRules,
      projectLook: scope === "project" || !("stylePresetId" in opts.body || "lookPresetId" in opts.body || opts.body.photoreal !== undefined),
      named: castInputs.references.flatMap(use => use.character ? [use.character] : []),
      photoreal: photorealWithStyle(opts.body.photoreal ?? projectData.memory?.look.photoreal, stylePresetId),
      sendAsWritten: opts.body.sendAsWritten === true,
      still: true,
      refCap: imageReferenceCap(model.caps.referenceImageMax, model.caps.imageIn || schemaTakesImageIn(model.schema), model.caps.imagesIn),
      hasObjectPicture: castInputs.references.some(use => use.role === "object"),
      room: Math.max(0, promptCap - withView.length - 200),
    });
    if (result.blocked) throw invalidInput(result.blocked, "Remove a pinned person, or choose a model that takes more pictures.");
    // Stills freeze the critic's check the same way clips do.
    compiled = freezeCompile(result, { spec, rules: (scope !== "own" ? projectData.memory?.rules ?? [] : []).filter((r) => r.pin === "always").map((r) => r.text), realism: true, ...productCheck(castInputs.references, projectData.memory) });
    compiled.look = { stylePackId: stylePresetId, lookPresetId: lookId, photoreal: photorealWithStyle(opts.body.photoreal ?? projectData.memory?.look.photoreal, stylePresetId), notes: projectData.memory?.look.notes ?? "" };
    specHashValue = specHash(spec, opts.hash());
    sent = result.prompt;
  }
  const max = imageCountMax(model.schema);
  const asked = typeof opts.body.n === "number" && Number.isFinite(opts.body.n) ? Math.floor(opts.body.n) : 0;
  const pickBest = opts.body.pickBest === true && useAs !== "sheet" && max >= 2;
  const n = pickBest ? 2 : asked > 0 ? asked : useAs === "sheet" ? sheetCount(model.schema) : 1;
  const references = await freezeReferenceUses({ repository: opts.repository, uses: castInputs.references, cap: Number.MAX_SAFE_INTEGER });
  if ((opts.body.mode === "image" || useAs === "edit") && references.length === 0 && !editSource) throw invalidInput("Add a reference on Look.", "");
  if (editSource) {
    const source = await opts.repository.getAsset(editSource.assetId);
    if (!source || source.ownerId !== opts.ownerId || source.kind !== "image") throw invalidInput("The picture to improve was not found.", "Choose the take again.");
  }
  const takesIn = schemaTakesImageIn(model.schema);
  const cap = imageReferenceCap(model.caps.referenceImageMax, model.caps.imageIn || takesIn, model.caps.imagesIn);
  const imageCount = await countReferenceImages({ repository: opts.repository, uses: references, cap });
  if (imageCount > cap) {
    throw invalidInput(referenceRoomLine(cap), cap ? "Remove one." : "Choose a model that takes them, or remove them.");
  }
  if (references.length > 0 && !takesIn) {
    throw invalidInput("This model takes the prompt as words only.", "");
  }
  const sourceGen = opts.body.reshoot ? await opts.repository.getGeneration(opts.body.reshoot) : null;
  const source = opts.body.reshoot ? await opts.queue.get(sourceGen?.jobId ?? opts.body.reshoot) : null;
  // An edit with no shape picked keeps the shape of the picture it changes: the picture improved, else the first picture
  // attached. A reshoot of such an edit keeps it too, unless another shape is picked now.
  const keepShape = keptShapeOf(source?.ownerId === opts.ownerId ? source : null, opts.body.aspectRatio) ?? (!opts.body.aspectRatio && useAs === "edit" ? await sourceShape(opts.repository, opts.ownerId, editSource?.assetId ?? references.find((use) => use.source.type === "asset")?.source.id ?? null) : null);
  const referenceSnapshot = await matchingReferenceSnapshot({ snapshot: source?.ownerId === opts.ownerId ? (source.result as import("@riff/core").ImageResult | null)?.referenceSnapshot : undefined, references, stylePresetId, ownerId: opts.ownerId, repository: opts.repository });
  const payload = assertImagePayload({
    ...emptyImagePayload(),
    prompt: sent,
    // The lines Riff added, most important first, so the send step can drop the least important when the legend needs room.
    ...(() => { const ruleLines = [...(opts.body.rules ?? []), ...takeRules].map((line) => line.trim()).filter((line) => line && sent.includes(line)); return ruleLines.length ? { ruleLines } : {}; })(),
    ...(compiled ? { compile: compiled } : {}),
    ...(specHashValue ? { specHash: specHashValue } : {}),
    ...(!opts.body.reshoot ? { userText: prompt } : {}),
    ...(referenceSnapshot ? { referenceSnapshot } : {}),
    model: pick.version ? `${pick.id}:${pick.version}` : pick.id,
    useAs,
    aspectRatio: opts.body.aspectRatio ?? (keepShape?.width && keepShape.height ? nearestAspectRatio({ width: keepShape.width, height: keepShape.height }) : source?.ownerId === opts.ownerId && keepShape ? (source.payload as ImagePayload).aspectRatio : "16:9"),
    ...(keepShape ? { keepShape } : {}),
    resolution: typeof opts.body.resolution === "string" && opts.body.resolution ? opts.body.resolution : imageResolution(model.schema),
    n: Math.min(n, max),
    references,
    projectId: typeof opts.body.projectId === "string" ? opts.body.projectId : null,
    shotId: typeof opts.body.shotId === "string" ? opts.body.shotId : null,
    reshoot: opts.body.retry ? newId("job", clock) : opts.body.reshoot === undefined ? null : opts.body.reshoot,
    avatarId: typeof opts.body.avatarId === "string" ? opts.body.avatarId : null,
    viewLabels: Array.isArray(opts.body.viewLabels) ? opts.body.viewLabels : [],
    ...(pickBest ? { pickBest: true } : {}),
    ...(opts.body.shotPicture === "first" || opts.body.shotPicture === "preview" || opts.body.shotPicture === "end" || opts.body.shotPicture === "set" ? { shotPicture: opts.body.shotPicture } : {}),
    ...(opts.body.castSheet ? { castSheet: opts.body.castSheet } : {}),
    ...(opts.body.placeLead ? { placeLead: opts.body.placeLead } : {}),
    ...(typeof opts.body.replaces === "string" && opts.body.replaces ? { replaces: opts.body.replaces } : {}),
    // The look at a Planner still is a Quality setting, on unless turned off.
    ...((opts.body.check ?? takeCheck) && opts.settings.getQa().pictureCheck !== false ? { check: (opts.body.check ?? takeCheck)! } : {}),
    ...(opts.body.priorFaults?.length ? { priorFaults: opts.body.priorFaults } : {}),
    ...(editSource ? { editSource } : {}),
    ...(modelOverride ? { modelOverride } : {}),
    stylePresetId,
    stylePackId,
    panelShotIds: Array.isArray(opts.body.panelShotIds) ? opts.body.panelShotIds : [],
    viewAngleId,
  });
  if (opts.body.strictOutput) requireChosenOutput(outputCapabilities(model.schema, pick, "still"), payload, { resolution: Boolean(opts.body.resolution) });
  const ownKey = typeof opts.body.idempotencyKey === "string" && opts.body.idempotencyKey ? opts.body.idempotencyKey : null;
  const sameKey = imageIdempotencyKey(payload, opts.hash());
  const make = (idempotencyKey: string) => opts.queue.enqueue<ImagePayload>({
    ownerId: opts.ownerId,
    kind: "image",
    payload,
    groupId,
    idempotencyKey,
    // Making the same picture again after it failed must try again, not show the old failure.
    freshIfDead: !ownKey,
    timeoutMs: IMAGE_JOB_TIMEOUT_MS,
    maxAttempts: 3,
  });
  const another = () => make(`${sameKey}:new:${newId("job", clock)}`);
  if (ownKey) return make(ownKey);
  if (opts.body.newTake) return another();
  const job = await make(sameKey);
  // The key gives back the job these inputs already ran as. One still being made is that same press again; a finished one is
  // the person's to reuse or make again, and one whose pictures were all deleted since is simply made again.
  if (!opts.body.askSame || job.status !== "succeeded") return job;
  for (const id of (job.result as ImageResult | null)?.assetIds ?? []) if (await opts.repository.getAsset(id)) throw new SameInputsError(job);
  return another();
}

/**
 * The picture an edit keeps the shape of, with its width and height when its record has them (the worker measures the file
 * otherwise). Null when the picture is not the owner's or not a picture.
 */
async function sourceShape(repository: Repository, ownerId: string, assetId: string | null): Promise<ImagePayload["keepShape"] | null> {
  if (!assetId) return null;
  const asset = await repository.getAsset(assetId);
  if (!asset || asset.ownerId !== ownerId || asset.kind !== "image") return null;
  return { assetId: asset.id, width: asset.width, height: asset.height };
}

/** A reshoot keeps the shape its take kept, unless a shape other than the one recorded with it is picked now. */
function keptShapeOf(source: Job | null, aspect: string | undefined): ImagePayload["keepShape"] | null {
  if (!source || source.kind !== "image") return null;
  const payload = source.payload as ImagePayload;
  if (!payload.keepShape || (aspect && aspect !== payload.aspectRatio)) return null;
  return payload.keepShape;
}

/**
 * A still made in Create that the check found a fault in is made once more, with the fault named. Both stay in the takes;
 * the second says which of the two is the better (`check.kept`). Once only. Planner pictures and cast sheets have their own
 * remake, which also puts the better one on the shot or the person.
 */
export async function remakeFaultyStill(opts: { job: Job; queue: JobQueue; hash: HashFactory }): Promise<boolean> {
  const payload = opts.job.payload as ImagePayload;
  const result = opts.job.result as import("@riff/core").ImageResult | null | undefined;
  const made = result?.assetIds?.[0];
  if (opts.job.kind !== "image" || opts.job.status !== "succeeded" || payload.shotPicture || payload.castSheet || !payload.check || payload.replaces || !result?.check?.faults?.length || !made) return false;
  try {
    const fix = remakeLine(result.check.faults, Boolean(payload.check.changed?.length));
    // The fault line goes first among Riff's lines: it is the last to be dropped if the legend needs room.
    const again = assertImagePayload({ ...payload, prompt: `${payload.prompt} ${fix}`.slice(0, 20_000), ruleLines: [fix, ...(payload.ruleLines ?? [])], replaces: made, priorFaults: result.check.faults, referenceSnapshot: undefined, reshoot: null });
    await opts.queue.enqueue<ImagePayload>({ ownerId: opts.job.ownerId, kind: "image", payload: again, groupId: opts.job.groupId ?? "", idempotencyKey: `${imageIdempotencyKey(again, opts.hash())}:remake:${opts.job.id}`, freshIfDead: true, timeoutMs: IMAGE_JOB_TIMEOUT_MS, maxAttempts: 3 });
    return true;
  } catch { return false; }
}
