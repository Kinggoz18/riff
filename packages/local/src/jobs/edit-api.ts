import { onPickProvider, reachablePick, rolesWithPick } from "../settings/pick-provider.js";
import {
  EDIT_OPS, parseModelOverride,
  assertEditPayload, conflict, editClipLimit, editOutputLongest, editPartSec, PART_MIN_SEC, PART_OPS, type EditClipLimit, continueClipFor, EDIT_ROLE, editChoices, editTextLimit, editTextProblem, type EditTextLimit, improveOptions, type ImproveOptions, loadRoleModel, shortModelName, stepInputProblem, clipSizeFor, type EditOp, type RolePick, type EditChoices, editIdempotencyKey, editRequestPlan, invalidInput, missingProviderMessage, newId, parseRolePick, picksForTier,
  createProviderClient, endpointForInputs, isLocalFix, JOB_CONCURRENCY, LOCAL_FIX, remakeProblem, rosterModels, type OpenApiSchema, type ProviderKind,
  type HashFactory, type Job, type JobQueue, type EditPayload, type Repository,
} from "@riff/core";
import { capablePick } from "../provider/for-role.js";
import { clientForRole } from "../provider/for-role.js";
import type { SecretBox } from "../secrets/secrets.js";
import type { SettingsStore } from "../settings/settings-store.js";

/**
 * What stops an edit step before it is queued: its own model's published limits against the clip or the line it is about to
 * be sent. Null when it fits, when the model publishes no limit, or when the model cannot be read (the step then runs as
 * before). The message names the model, the limit and what was sent.
 */
export async function editStepProblem(opts: EditStepCheck): Promise<string | null> {
  return (await readEditStep(opts)).problem;
}

type EditStepCheck = { op: EditOp; pick: { provider: string; id: string }; clip?: { durationSec: number | null; bytes?: number; width?: number | null; height?: number | null } | null; text?: string | null;
  /** The person's own words with an edit, checked against what its model takes (`editTextLimit`); never cut. */
  words?: { prompt: string; text: string } | null; settings: SettingsStore; secrets: SecretBox };

/** The step's problem, if any, and how its request will be built for its model (`editRequestPlan`), from one schema read. */
async function readEditStep(opts: EditStepCheck): Promise<{ problem: string | null; plan: string }> {
  try {
    const role = EDIT_ROLE[opts.op];
    const { client } = clientForRole({ roles: opts.settings.getModelRoles(), role, getKey: (kind) => opts.secrets.getText(kind) });
    const model = await loadRoleModel(client, { ...opts.pick, version: null } as RolePick);
    const plan = editRequestPlan(opts.op, model.schema);
    // Extend and Bridge send the clip only where the model takes it as the clip to carry on; otherwise only its last frame
    // goes, so the model's clip limits do not apply, and a model with no way to start from a frame cannot do the step at all.
    const carry = opts.op === "extend" || opts.op === "bridge" ? continueClipFor(model.schema) : "send";
    if (carry === "cannot") return { problem: `${shortModelName(opts.pick.id)} takes a clip only as a reference, so it cannot carry one on.`, plan };
    // Fix and Reframe make the clip again: a clip longer than the model makes would come back short.
    const made = (opts.op === "fix" || opts.op === "reframe") && opts.clip?.durationSec ? editOutputLongest(model.schema) : null;
    const short = made !== null && opts.clip!.durationSec! > made + 0.05 ? `makes clips up to ${made} s; this part is ${Math.round(opts.clip!.durationSec! * 10) / 10} s` : null;
    // A clip of a size the model does not take is resized when it is sent, so only a size that cannot be fitted is a problem.
    const size = opts.clip ? clipSizeFor(model.caps.sourceClip, opts.clip, { shrink: opts.op !== "upscale" }) ?? opts.clip : null;
    const problem = short ?? stepInputProblem(model, { clip: carry === "send" && opts.clip?.durationSec ? { durationSec: opts.clip.durationSec, bytes: opts.clip.bytes, width: size!.width, height: size!.height } : null, text: opts.text })
      ?? (opts.words ? editTextProblem({ op: opts.op, ...opts.words }, editTextLimit(opts.op, model.schema)) : null);
    return { problem: problem ? `${shortModelName(opts.pick.id)} ${problem}.` : null, plan };
  } catch {
    // A model that cannot be read is held to Riff's own named limit for these words.
    const problem = opts.words ? editTextProblem({ op: opts.op, ...opts.words }, editTextLimit(opts.op, null)) : null;
    return { problem: problem ? `This step ${problem}.` : null, plan: editRequestPlan(opts.op, null, false) };
  }
}

/**
 * A set of steps made at once (every voice line, every clip's sound, every lip sync of a short) is checked whole before any
 * is queued, so one clip the model cannot take stops the set with its shot named instead of leaving half of it made.
 */
export async function assertEditSteps(opts: { op: EditOp; items: ReadonlyArray<{ label: string; assetId?: string | null; text?: string | null }>; repository: Repository; settings: SettingsStore; secrets: SecretBox }): Promise<void> {
  const role = EDIT_ROLE[opts.op];
  const pick = parseRolePick(opts.settings.getModelRoles()[role] ?? "") ?? parseRolePick(picksForTier("medium")[role] ?? "");
  if (!pick) return;
  for (const item of opts.items) {
    const clip = item.assetId ? await opts.repository.getAsset(item.assetId) : null;
    const stuck = await editStepProblem({ op: opts.op, pick, clip: clip?.kind === "video" ? clip : null, text: item.text, settings: opts.settings, secrets: opts.secrets });
    if (stuck) throw invalidInput(`${item.label}: ${stuck}`, EDIT_STEP_FIX);
  }
}

/**
 * The model that makes part of a take again: the one that made it, on its endpoint that starts from a picture where its provider
 * keeps one for that, and what it says it takes. The schema is null when it cannot be read just now; the run then says what is wrong.
 */
export async function remakeModel(opts: { madeOn: { provider: ProviderKind; id: string }; secrets: SecretBox }): Promise<{ pick: RolePick; schema: OpenApiSchema | null }> {
  const { provider } = opts.madeOn, id = endpointForInputs(opts.madeOn.id, { startUrl: "https://input.invalid/start" }) ?? opts.madeOn.id, key = opts.secrets.getText(provider);
  const model = key ? await createProviderClient({ key, kind: provider }).getModel(id).catch(() => null) : null;
  return { pick: { provider, id, version: null } as RolePick, schema: model?.schema ?? null };
}

/** Why part of a take cannot be made again when nothing says which model made it. */
export const UNKNOWN_TAKE = { message: "The model this clip was made on is not known, so part of it cannot be made again.", hint: "Use Reshoot to make the whole clip again." };

/** The hint that goes with a step its model cannot take. */
export const EDIT_STEP_FIX = "Shorten or change it, or choose another model for this step in Settings.";

/** Starts one generative edit. The model is the role's pick in Settings, frozen into the job so it prices and runs as quoted. */
export async function enqueueEditJob(opts: {
  ownerId: string; body: Record<string, unknown>; groupId: string; again?: boolean;
  /** Planner sound runs a set of lines at once; the caller already keeps one set per short. */
  batch?: boolean;
  queue: JobQueue; repository: Repository; settings: SettingsStore; secrets: SecretBox; hash: HashFactory;
  /** Re-made seconds run on the model the take itself was made on, not on the clip-edit role. */
  onModel?: { provider: ProviderKind; id: string } | null;
}): Promise<Job<EditPayload>> {
  const groupId = opts.groupId.trim();
  if (!groupId || groupId.length > 80) throw invalidInput("The session is not valid.", "Reload the page.");
  const draft = assertEditPayload({ ...opts.body, provider: "replicate", modelId: "pending" });
  const role = EDIT_ROLE[draft.op];
  // A model picked for this edit alone. On the service's other provider, the whole job goes there: its price, checks and result.
  const own = draft.fixKind ? null : opts.body.modelOverride;
  const moved = onPickProvider(opts, role, reachablePick(opts.settings, role, parseModelOverride(own)));
  if (moved) return enqueueEditJob(moved);
  const { roles } = rolesWithPick(opts.settings, role, own);
  // A cut or a hold needs no model and no key. Re-made seconds use the take's own model. Everything else uses its role.
  const local = isLocalFix(draft);
  let pick: RolePick, remade: Awaited<ReturnType<typeof remakeModel>> | null = null;
  if (local) pick = { provider: LOCAL_FIX.provider, id: LOCAL_FIX.modelId, version: null } as unknown as RolePick;
  else {
    const set = (draft.fixKind === "motion" && opts.onModel ? ({ provider: opts.onModel.provider, id: opts.onModel.id, version: null } as RolePick) : null) ?? parseRolePick(roles[role] ?? "") ?? parseRolePick(picksForTier("medium")[role] ?? "");
    if (!set) throw invalidInput("No model is set for this edit.", "Choose one in Settings.");
    if (draft.fixKind === "motion" && !opts.onModel) throw invalidInput(UNKNOWN_TAKE.message, UNKNOWN_TAKE.hint);
    if (!opts.secrets.getText(set.provider)) { const copy = missingProviderMessage(set.provider); throw invalidInput(copy.message, copy.hint); }
    if (draft.fixKind === "motion") remade = await remakeModel({ madeOn: { provider: set.provider, id: set.id }, secrets: opts.secrets });
    // A model its provider has retired is replaced by one that does the same job, found by what its schema takes and returns.
    pick = remade ? remade.pick : (await capablePick({ pick: set as RolePick, role, getKey: (kind) => opts.secrets.getText(kind), offered: rosterModels(opts.settings.getModelRoster(), role) })).pick;
  }
  const mine = async (id: string | null) => {
    if (!id) return null;
    const asset = await opts.repository.getAsset(id);
    if (!asset || asset.ownerId !== opts.ownerId) throw invalidInput("That media was not found.", "Choose it again.");
    return asset;
  };
  const source = await mine(draft.assetId);
  await mine(draft.secondAssetId);
  // A part of the clip goes in place of the whole: it is what the model is checked against and what is priced.
  const clipSec = source?.durationSec ?? 0;
  const partSec = editPartSec(draft, clipSec);
  const part = partSec !== clipSec;
  if (part && draft.op !== "fix" && partSec < PART_MIN_SEC) throw invalidInput(`Choose at least ${PART_MIN_SEC} second to edit.`, "Move the end later.");
  if (part && clipSec > 0 && (draft.startMs! / 1000 >= clipSec)) throw invalidInput("Choose a part inside the clip.", "Move the start earlier.");
  const stuck = remade?.schema ? remakeProblem(remade.schema, draft.endMs !== null && draft.endMs / 1000 < clipSec - 0.05) : null;
  if (stuck) throw invalidInput(stuck.message, stuck.hint);
  // Checked against this step's own model before it is queued: a clip or a line it does not take is refused here.
  const step = local || draft.fixKind === "motion" ? { problem: null, plan: editRequestPlan(draft.op, null) } : await readEditStep({ op: draft.op, pick, clip: source?.kind === "video" ? (part ? { ...source, durationSec: partSec, bytes: undefined } : source) : null, text: draft.op === "speech" ? draft.text : null, words: { prompt: draft.prompt, text: draft.text }, settings: opts.settings, secrets: opts.secrets });
  if (step.problem) throw invalidInput(step.problem, EDIT_STEP_FIX);
  // As many edits at once as the worker runs side by side (the Editor shows each on its clip); one more waits its turn.
  const active = await opts.queue.list({ ownerId: opts.ownerId, kind: ["edit"], status: ["queued", "running"] }, { limit: JOB_CONCURRENCY });
  if (active.items.length >= JOB_CONCURRENCY && !opts.batch) throw conflict(`${JOB_CONCURRENCY} edits are already working.`, "Wait for one to finish, or cancel it.");
  const payload = assertEditPayload({ ...opts.body, provider: pick.provider, modelId: pick.id, durationSec: source ? partSec : draft.durationSec, name: draft.name || source?.name || "" });
  return opts.queue.enqueue<EditPayload>({
    ownerId: opts.ownerId, kind: "edit", payload, groupId,
    idempotencyKey: editIdempotencyKey(payload, opts.hash(), opts.again ? newId("job") : "", step.plan),
    // The same edit asked for again after it failed or was stopped starts afresh (a voice, a lip sync, an effect); a finished
    // one is reused only when the same request would be sent again, so nothing is paid for twice and a request now built
    // another way (a fix to how it is sent) is made anew.
    freshIfDead: true,
    timeoutMs: 20 * 60 * 1000, maxAttempts: 2,
  });
}

const choiceCache = new Map<string, { at: number; choices: EditSheetChoices }>();

/** The Editor's own edits that take words, whose limits the sheet shows as the person types. */
const WORDED_OPS: readonly EditOp[] = ["fix", "extend", "bridge", "reframe", "sfx", "speech"];

/** What the Editor's sheet reads from the models set for its edits: Extend lengths, Reframe shapes, and each edit's word limit. */
export type EditSheetChoices = EditChoices & { limits: Partial<Record<EditOp, EditTextLimit>>;
  /** The clip lengths each edit's model takes, so the sheet asks for a part before a clip it cannot take is sent. */
  clips: Partial<Record<EditOp, EditClipLimit & { model: string }>>;
  /** The model each edit runs on until another is picked, as `provider:id`. */
  standing: Partial<Record<EditOp, string>> };

/**
 * Extend lengths and Reframe shapes the Video edit model lists (nulls when it lists none), and the words each edit can take
 * from the model set for it (`editTextLimit`), read from their live schemas; a model that cannot be read gives Riff's own limit.
 * With `pick`, the edit's own choices are those of the model picked for it.
 */
export async function readEditChoices(opts: { settings: SettingsStore; secrets: SecretBox; pick?: { op: EditOp; model: unknown } | null }): Promise<EditSheetChoices> {
  const standing = Object.fromEntries(EDIT_OPS.map((op) => [op, opts.settings.getModelRoles()[EDIT_ROLE[op]]]).filter(([, value]) => value)) as EditSheetChoices["standing"];
  const { roles } = opts.pick ? rolesWithPick(opts.settings, EDIT_ROLE[opts.pick.op], opts.pick.model) : { roles: opts.settings.getModelRoles() };
  const ops = [...new Set([...WORDED_OPS, ...PART_OPS])];
  const key = ops.map((op) => String(roles[EDIT_ROLE[op]] ?? "")).join("|");
  const hit = choiceCache.get(key);
  if (hit && Date.now() - hit.at < 300_000) return { ...hit.choices, standing };
  const modelFor = async (op: EditOp) => {
    try {
      const { client, pick } = clientForRole({ roles, role: EDIT_ROLE[op], getKey: (kind) => opts.secrets.getText(kind) });
      return { model: await loadRoleModel(client, pick), name: shortModelName(pick.id) };
    } catch { return null; }
  };
  const models = new Map<string, Awaited<ReturnType<typeof modelFor>>>();
  for (const op of ops) { const role = EDIT_ROLE[op]; if (!models.has(role)) models.set(role, await modelFor(op)); }
  const schemaOf = (op: EditOp) => models.get(EDIT_ROLE[op])?.model.schema ?? null;
  const limits: Partial<Record<EditOp, EditTextLimit>> = {};
  for (const op of WORDED_OPS) { const limit = editTextLimit(op, schemaOf(op)); if (limit) limits[op] = limit; }
  const clips: EditSheetChoices["clips"] = {};
  for (const op of PART_OPS) { const got = models.get(EDIT_ROLE[op]); if (got) clips[op] = { ...editClipLimit(got.model, op), model: got.name }; }
  const choices: EditSheetChoices = { ...editChoices(schemaOf("extend")), limits, clips, standing };
  choiceCache.set(key, { at: Date.now(), choices });
  return choices;
}

/** What the Improve sheet may offer for the Video edit model: a real mask or only words, and the words and clip length it takes. */
export async function readImproveOptions(opts: { settings: SettingsStore; secrets: SecretBox }): Promise<ImproveOptions> {
  const none: ImproveOptions = { mask: false, promptMax: null, clipMinSec: null, clipMaxSec: null };
  try {
    const { client, pick } = clientForRole({ roles: opts.settings.getModelRoles(), role: EDIT_ROLE.fix, getKey: (kind) => opts.secrets.getText(kind) });
    return improveOptions(await loadRoleModel(client, pick));
  } catch { return none; }
}
