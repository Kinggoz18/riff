import { invalidInput } from "../errors.js";
import { encodeRolePick, parseRolePick, taskTwin, type ProviderKind } from "./models.js";
import type { RolePick } from "../router/role.js";
import { MODEL_ROLES, ROLE_LABELS, type ModelRole } from "./roles.js";

/**
 * The models a service offers, where the service chooses them rather than the person (kept as a record the service's
 * admin can change). The free app has none: there people bring their keys and pick any listed model.
 *
 * - `roles`: per role, the models that may run (`provider:id`), the role's default first. A role the roster leaves out
 *   keeps whatever the settings name.
 * - `cutout`: background removal for pictures and for clips. A missing entry keeps the provider's own model; `null`
 *   means this service offers none, so that action is not shown and its route refuses.
 */
export type ModelRoster = {
  roles: Partial<Record<ModelRole, readonly string[]>>;
  cutout?: { image?: string | null; video?: string | null };
};

export type CutoutMediaKind = "image" | "video";

/** One spelling for a pick, so `fal:x` and ` fal:x ` compare equal. Null when it is not a pick at all. */
function normalPick(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const pick = parseRolePick(raw);
  return pick ? encodeRolePick(pick.provider, pick.id) : null;
}

/** Reads a stored roster; anything malformed reads as no roster, which the service that writes it refuses earlier. */
export function parseModelRoster(raw: unknown): ModelRoster | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const rolesRaw = (raw as { roles?: unknown }).roles;
  if (!rolesRaw || typeof rolesRaw !== "object" || Array.isArray(rolesRaw)) return null;
  const roles: Partial<Record<ModelRole, string[]>> = {};
  for (const role of MODEL_ROLES) {
    const list = (rolesRaw as Record<string, unknown>)[role];
    if (!Array.isArray(list)) continue;
    const picks = [...new Set(list.map(normalPick).filter((p): p is string => p !== null))];
    if (picks.length) roles[role] = picks;
  }
  const out: ModelRoster = { roles };
  const cutoutRaw = (raw as { cutout?: unknown }).cutout;
  if (cutoutRaw && typeof cutoutRaw === "object" && !Array.isArray(cutoutRaw)) {
    const cutout: NonNullable<ModelRoster["cutout"]> = {};
    for (const media of ["image", "video"] as const) {
      const value = (cutoutRaw as Record<string, unknown>)[media];
      if (value === null) cutout[media] = null;
      else if (value !== undefined) {
        const pick = normalPick(value);
        if (pick) cutout[media] = pick;
      }
    }
    out.cutout = cutout;
  }
  return out;
}

/** The models a role may use on this roster, default first; null where the roster says nothing of the role. */
export function rosterPicks(roster: ModelRoster | null | undefined, role: ModelRole): readonly string[] | null {
  return roster?.roles[role] ?? null;
}

/** The same models as picks a route may move to; null where the roster says nothing of the role, so any may be used. */
export function rosterModels(roster: ModelRoster | null | undefined, role: ModelRole): RolePick[] | null {
  return rosterPicks(roster, role)?.flatMap((raw) => { const pick = parseRolePick(raw); return pick ? [{ ...pick, version: null }] : []; }) ?? null;
}

/**
 * Two rosters as one list to pick from: the first's models as they are, then the second's that the first does not have under
 * the same name. Defaults and background removal stay the first's, so work nobody picks a model for is unchanged.
 */
export function joinRosters(main: ModelRoster, other: ModelRoster, nameOf: (pick: string) => string): ModelRoster {
  const roles: Partial<Record<ModelRole, readonly string[]>> = { ...main.roles };
  for (const role of MODEL_ROLES) {
    const mine = main.roles[role];
    if (!mine) continue;
    const names = new Set(mine.map(nameOf));
    roles[role] = [...mine, ...(other.roles[role] ?? []).filter((pick) => !names.has(nameOf(pick)))];
  }
  return { ...main, roles };
}

/** Each role's default on this roster: the first model listed for it. */
export function rosterDefaults(roster: ModelRoster): Partial<Record<ModelRole, string>> {
  const out: Partial<Record<ModelRole, string>> = {};
  for (const role of MODEL_ROLES) {
    const first = roster.roles[role]?.[0];
    if (first) out[role] = first;
  }
  return out;
}

/**
 * Whether a pick may run for a role. Always true without a roster, or for a role it leaves out. A provider may split one
 * model into an endpoint for words and one for a picture (`taskTwin`): a roster that lists either lists the model, so a take
 * made on the other can still be made again or in HD.
 */
export function rosterAllows(roster: ModelRoster | null | undefined, role: ModelRole, pick: string | null | undefined): boolean {
  const picks = rosterPicks(roster, role);
  if (!picks) return true;
  const want = normalPick(pick);
  if (want === null) return false;
  const twin = taskTwin(want);
  return picks.includes(want) || (twin !== null && picks.includes(twin));
}

/**
 * Refuses a model this service does not offer for the role (one it never listed, or one its admin turned off). The
 * words name the role, never the model or its provider.
 */
export function assertRosterAllows(roster: ModelRoster | null | undefined, role: ModelRole, pick: string | null | undefined): void {
  if (rosterAllows(roster, role, pick)) return;
  throw invalidInput(`That ${ROLE_LABELS[role].toLowerCase()} model isn't available here.`, "Choose another model from the list.");
}

/**
 * The background-removal model a roster names for pictures or clips: a pick, `null` for none offered here, or
 * `undefined` where the roster leaves it to the provider's own model.
 */
export function rosterCutout(roster: ModelRoster | null | undefined, media: CutoutMediaKind): { provider: ProviderKind; id: string } | null | undefined {
  const value = roster?.cutout?.[media];
  if (value === null) return null;
  if (value === undefined) return undefined;
  return parseRolePick(value);
}
