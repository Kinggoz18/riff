import {
  attachSchema,
  capabilitiesFromSchema,
  capsTakeFaces,
  createProviderClient,
  defaultProviderFor,
  encodeRolePick,
  isRiffError,
  isTextRole,
  missingKeyRoles,
  MODEL_ROLES,
  PROVIDER_KINDS,
  presetFor,
  listedPresetId,
  providerPresets,
  realFacesOf,
  roleMatches,
  type CatalogModel,
  type ModelRole,
  type PresetRow,
  type ProviderClient,
  type ProviderKind,
  type RoleOption,
} from "@riff/core";
import type { ModelRoles } from "./settings-store.js";

export type RoleLists = Record<ModelRole, RoleOption[]>;

export type DeadPin = { role: ModelRole; id: string; provider: ProviderKind };

export type MissingKey = { role: ModelRole; provider: ProviderKind };

function emptyLists(): RoleLists {
  const out = {} as RoleLists;
  for (const role of MODEL_ROLES) out[role] = [];
  return out;
}

export const EMPTY_LISTS: RoleLists = emptyLists();

function optionFor(model: CatalogModel, kind: ProviderKind): RoleOption {
  return {
    id: model.id,
    name: model.name,
    price: null,
    provider: model.provider ?? kind,
    faceCapable: capsTakeFaces(model.caps) && realFacesOf(model.provider ?? kind, model.id).value !== "no",
  };
}

function pushUnique(list: RoleOption[], row: RoleOption): void {
  if (list.some((m) => m.id === row.id && m.provider === row.provider)) return;
  list.push(row);
}

function mergeLists(into: RoleLists, add: RoleLists): void {
  for (const role of MODEL_ROLES) {
    for (const row of add[role]) {
      pushUnique(into[role], row);
    }
  }
}

export function applyPresets(roles: ModelRoles, lists: RoleLists, connected?: ReadonlySet<ProviderKind>): ModelRoles {
  const live =
    connected ??
    new Set(
      MODEL_ROLES.flatMap((role) => lists[role].map((row) => row.provider)).filter((p): p is ProviderKind => Boolean(p)),
    );
  const next = { ...roles };
  for (const role of MODEL_ROLES) {
    if (next[role]) continue;
    const provider = defaultProviderFor(role);
    if (!live.has(provider)) continue;
    const pin = presetFor(role, provider, "medium");
    if (!pin) continue;
    if (lists[role].some((m) => m.id === pin.id && m.provider === provider)) {
      next[role] = encodeRolePick(provider, pin.id);
    }
  }
  return next;
}

export function dropUnknownPreset(id: string, liveIds: Set<string>): string {
  return liveIds.has(id) ? id : "";
}

export type KeyTestOk = {
  ok: true;
  modelCount: number;
  lists: RoleLists;
  deadPins: DeadPin[];
  kind: ProviderKind;
};

export type KeyTestFail = { ok: false; message: string; hint: string };

export const PIN_FETCH_CONCURRENCY = 4;

export async function mapPool<T>(items: readonly T[], limit: number, fn: (item: T) => Promise<void>): Promise<void> {
  if (items.length === 0) return;
  let next = 0;
  const workers = Array.from({ length: Math.min(Math.max(1, limit), items.length) }, async () => {
    while (true) {
      const i = next;
      next += 1;
      if (i >= items.length) return;
      await fn(items[i]!);
    }
  });
  await Promise.all(workers);
}

function keyTestFail(e: unknown): KeyTestFail {
  if (isRiffError(e, "provider_auth")) {
    return { ok: false, message: "The key was rejected.", hint: "Check the key and test again." };
  }
  if (isRiffError(e, "provider_credits")) {
    return { ok: false, message: e.message, hint: "Add credits, then test again." };
  }
  if (isRiffError(e, "provider_unavailable") && e.networkCode) return { ok: false, message: "The key could not be checked.", hint: "Check your connection and test again." };
  if (isRiffError(e, "provider_rate_limited") || isRiffError(e, "timeout") || isRiffError(e, "provider_unavailable")) {
    return { ok: false, message: "The model list is busy.", hint: "Wait a moment, then test again." };
  }
  if (isRiffError(e)) return { ok: false, message: e.message, hint: e.hint };
  return { ok: false, message: "The key could not be checked.", hint: "Check your connection and test again." };
}

function isHardKeyFail(e: unknown): boolean {
  return (
    isRiffError(e, "provider_auth") ||
    isRiffError(e, "provider_rate_limited") ||
    isRiffError(e, "provider_credits") ||
    isRiffError(e, "timeout") || (isRiffError(e, "provider_unavailable") && Boolean(e.networkCode))
  );
}

export async function testProviderKey(
  key: string,
  fetchFn: typeof fetch,
  kind: ProviderKind = "replicate",
): Promise<KeyTestOk | KeyTestFail> {
  const trimmed = key.trim();
  if (!trimmed) return { ok: false, message: "Paste a key to continue.", hint: "" };
  return testProviderClient(createProviderClient({ key: trimmed, kind, fetch: fetchFn, timeoutMs: 20_000 }), kind);
}

export async function testProviderClient(
  client: ProviderClient,
  kind: ProviderKind,
): Promise<KeyTestOk | KeyTestFail> {
  try {
    const lists = emptyLists();
    const deadPins: DeadPin[] = [];
    const loaded = new Map<string, CatalogModel>();
    const pins = providerPresets().filter((pin) => pin.provider === kind);
    const unique = new Map<string, PresetRow>();
    for (const pin of pins) unique.set(pin.id, pin);
    const uniquePins = [...unique.values()];

    const sameAs = (pin: PresetRow) => pins.filter((row) => row.id === pin.id);

    const addDead = (row: PresetRow) => {
      if (!deadPins.some(pin => pin.role === row.role && pin.id === row.id && pin.provider === kind)) deadPins.push({ role: row.role, id: row.id, provider: kind });
    };
    const markDead = (pin: PresetRow) => {
      for (const row of sameAs(pin)) {
        addDead(row);
      }
    };

    const loadPin = async (pin: PresetRow) => {
      // Tier picks store a model id, so check the current schema just as generation does.
      const version = await client.getVersion(pin.id, kind === "replicate" ? pin.id : pin.version);
      const model = attachSchema(
        {
          id: pin.id,
          name: pin.name,
          description: "",
          versionId: version.id,
          schema: version.schema,
          caps: capabilitiesFromSchema(version.schema),
          rates: {},
          provider: kind,
        },
        version.schema,
        version.id,
      );
      loaded.set(pin.id, model);
      // A preset is a reviewed pick for its role, so it is offered there once its schema loads, even where the schema's
      // field names do not show the role (a stem field named `isolate_stem`, an upscaler with no scale field). Only a pin
      // that cannot be read is dead. Other roles still follow what the schema shows, below.
      for (const row of sameAs(pin)) pushUnique(lists[row.role], { ...optionFor(model, kind), id: listedPresetId(row), name: row.name });
    };

    const [first, ...rest] = uniquePins;
    if (first) {
      try {
        await loadPin(first);
      } catch (e) {
        if (isHardKeyFail(e)) throw e;
        markDead(first);
      }
    }
    await mapPool(rest, PIN_FETCH_CONCURRENCY, async (pin) => {
      try {
        await loadPin(pin);
      } catch (e) {
        if (isRiffError(e, "provider_auth")) throw e;
        markDead(pin);
      }
    });

    if (loaded.size === 0) {
      return { ok: false, message: "The key could not be checked.", hint: "Check your connection and test again." };
    }

    for (const model of loaded.values()) {
      for (const role of MODEL_ROLES) {
        // Planning and scoring models are listed from a provider's own pins, never guessed from what a schema could take.
        if (isTextRole(role)) continue;
        if (roleMatches(role, model.caps)) pushUnique(lists[role], optionFor(model, kind));
      }
    }

    return { ok: true, modelCount: loaded.size, lists, deadPins, kind };
  } catch (e) {
    return keyTestFail(e);
  }
}

export type ConnectedLists = {
  ok: true;
  modelCount: number;
  lists: RoleLists;
  roles: ModelRoles;
  deadPins: DeadPin[];
  connected: ProviderKind[];
  missingKeys: MissingKey[];
  keyErrors: Array<{ provider: ProviderKind; message: string; hint: string }>;
};

export async function loadConnectedLists(opts: {
  getKey: (kind: ProviderKind) => string | null;
  getRoles: () => ModelRoles;
  setRoles: (roles: ModelRoles) => void;
  fetchFn: typeof fetch;
  cached?: KeyTestOk;
}): Promise<ConnectedLists> {
  const lists = emptyLists();
  const deadPins: DeadPin[] = [];
  const connected: ProviderKind[] = [];
  const keyErrors: Array<{ provider: ProviderKind; message: string; hint: string }> = [];
  let modelCount = opts.cached?.modelCount ?? 0;

  const parts = await Promise.all(
    [...PROVIDER_KINDS].map(async (kind) => {
      if (opts.cached?.kind === kind) return { kind, part: opts.cached };
      const key = opts.getKey(kind);
      if (!key) return { kind, part: null };
      return { kind, part: await testProviderKey(key, opts.fetchFn, kind) };
    }),
  );

  for (const { kind, part } of parts) {
    if (!part) continue;
    if (!part.ok) {
      keyErrors.push({ provider: kind, message: part.message, hint: part.hint });
      continue;
    }
    mergeLists(lists, part.lists);
    deadPins.push(...part.deadPins);
    connected.push(kind);
    if (kind === "replicate" || modelCount === 0) modelCount = part.modelCount;
  }

  const live = new Set(connected);
  const roles = applyPresets(opts.getRoles(), lists, live);
  opts.setRoles(roles);
  return {
    ok: true,
    modelCount,
    lists,
    roles,
    deadPins,
    connected,
    missingKeys: missingKeyRoles(roles, live),
    keyErrors,
  };
}
