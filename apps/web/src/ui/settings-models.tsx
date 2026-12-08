"use client";

import { parseRolePick, presetByPick, presetFor, modelLabelParts, picksForTier, qualityFromRoles, QUALITY_LABELS, QUALITY_TIERS, RECAST_MODELS, isRecastModelKey, type QualityPreset, type QualityTier, type RecastModelKey } from "@riff/core";
import { Select } from "@/ui/select";
import { useCallback, useEffect, useRef, useState } from "react";
import { getJson } from "@/settings/api";
import { EMPTY_LISTS, EMPTY_ROLES, ROLE_FIELDS, type ModelRoles, type RoleLists } from "@/settings/types";
import { ErrorLine, RoleSelects } from "./fields";
import { SaveBar, SettingsBody, savePatch, useSettingsSnapshot } from "./settings-state";
import { recastModelIn, recastModelsFor } from "@riff/core";
import { deployment } from "@/brand";

// The Recast models this deployment offers, in Settings order.
const RECAST_OFFERED = RECAST_MODELS.filter(row => recastModelsFor(deployment).includes(row.key));

type ModelsPayload = { lists: RoleLists; roles: ModelRoles };

let modelsCache: ModelsPayload | null = null;

// Picking a model and provider per role is for people who bring their own keys. Where providers are not named
// (`deployment.providerNames`), the levels are the whole choice.
const customOffered = deployment.providerNames !== "hidden";
const choices: readonly QualityPreset[] = customOffered ? [...QUALITY_TIERS, "custom"] : QUALITY_TIERS;
const descriptions: Record<QualityPreset, string> = {
  low: "Use quicker models for rough drafts.",
  medium: "Balance speed and detail across your tools.",
  high: "Favor detail over speed across your tools.",
  custom: "Choose a model for each role.",
};

/** Said where the models are set: a role is a first choice, not a promise. */
export const ROLES_FIRST_CHOICE = "These models are Riff's first choice for each kind of job. A shot the chosen model cannot make (a real face, a layout clip, a length it does not offer) goes to another model, and the shot says which one and why. Choosing a level here replaces every model below with that level's set.";

/** Said beside the Recast model picker. */
export const RECAST_MODEL_SAYS = "How Recast makes its drafts and HD. A take keeps the way it started with; a change here applies to the next new take. Each needs its provider's key, and the price is shown before you start.";

export function SettingsModels() {
  const { snap, setSnap, loadErr, setLoadErr } = useSettingsSnapshot();
  const [recastModel, setRecastModel] = useState<RecastModelKey | null>(null);
  const recastChoice: RecastModelKey | null = recastModel ?? snap?.recast?.videoModel ?? null;
  const recastShown = recastModelIn(deployment, recastChoice);
  const [lists, setLists] = useState<RoleLists>(() => modelsCache?.lists ?? EMPTY_LISTS);
  const [listsLoading, setListsLoading] = useState(() => modelsCache === null);
  const [roles, setRoles] = useState<ModelRoles>(() => modelsCache?.roles ?? EMPTY_ROLES);
  const [modelsError, setModelsError] = useState<{ message: string; hint: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const edited = useRef(false);
  const [customUi, setCustomUi] = useState(false);
  const [showRoles, setShowRoles] = useState(false);
  useEffect(() => {
    if (snap && !edited.current) setRoles(snap.modelRoles);
  }, [snap]);

  const refreshLists = useCallback(async () => {
    setModelsError(null);
    setListsLoading(true);
    const models = await getJson<{ lists: RoleLists; roles: ModelRoles }>("/api/settings/models");
    setListsLoading(false);
    if (models.ok) {
      const next: ModelsPayload = {
        lists: models.data.lists,
        roles: models.data.roles,
      };
      modelsCache = next;
      setLists(next.lists);
      if (!edited.current) setRoles(next.roles);
    } else {
      setModelsError({ message: models.message, hint: models.hint });
    }
  }, []);
  useEffect(() => { void refreshLists(); }, [refreshLists]);

  // Where the service owns the settings, the level is the person's own, kept with their account (`snap.choices`).
  const own = snap?.choices ?? null;
  const [ownTier, setOwnTier] = useState<QualityTier | null>(null);
  const detected = qualityFromRoles(roles);
  const quality: QualityPreset = own ? ownTier ?? own.tier : customOffered && (customUi || detected === "custom") ? "custom" : detected;

  useEffect(() => {
    if (customOffered && detected === "custom") setCustomUi(true);
  }, [detected]);

  const save = useCallback(() => {
    if (own) {
      void savePatch({ tier: quality }, setBusy, setSaved, setLoadErr, (next) => { setSnap(next); setRoles(next.modelRoles); }, "/api/settings/choices");
      return;
    }
    void savePatch(
      { modelRoles: roles, ...(recastModel ? { recast: { videoModel: recastModel } } : {}) },
      setBusy,
      setSaved,
      setLoadErr,
      setSnap,
    );
  }, [own, quality, roles, recastModel, setLoadErr, setSnap]);

  return (
    <SettingsBody snap={snap} loadErr={loadErr}>
      {snap ? (
        <>
          <fieldset className="settings-quality">
            <legend className="label">Quality</legend>
            <div className="settings-segments" role="radiogroup" aria-label="Quality">
              {choices.map(preset => (
                <label key={preset}>
                  <input type="radio" name="quality-preset" checked={quality === preset} onChange={() => {
                    edited.current = true;
                    setSaved(false);
                    setCustomUi(preset === "custom");
                    setShowRoles(preset === "custom");
                    if (preset !== "custom") setRoles(picksForTier(preset));
                    if (own && preset !== "custom") setOwnTier(preset);
                  }} />
                  <span>{preset === "custom" ? "Custom" : QUALITY_LABELS[preset]}</span>
                </label>
              ))}
            </div>
            {quality !== "custom" || customOffered ? <p className="text-muted">{descriptions[quality]}</p> : null}
            {own ? <p className="text-muted" data-models-own="">Your choice, kept with your account. It applies to your next job; a job already started keeps its models.</p> : null}
            <p className="text-muted" data-roles-first-choice="">{ROLES_FIRST_CHOICE}</p>
          </fieldset>
          {modelsError ? <ErrorLine message={modelsError.message} hint={modelsError.hint} /> : null}
          <button type="button" className="btn-outline cut label min-h-11 px-4" disabled={listsLoading} onClick={() => void refreshLists()}>{listsLoading ? "Loading models…" : "Refresh model list"}</button>
          {quality === "custom" && customOffered ? (
            <details className="settings-model-roles" open={showRoles} onToggle={event => setShowRoles(event.currentTarget.open)}>
              <summary className="min-h-11">Model roles</summary>
              <div className="grid gap-4">
                {Object.values(lists).every(options => options.length === 0) && !listsLoading ? <p className="text-muted">Add a key to browse models.</p> : null}
                <p className="text-muted" data-kling-recommended="">Kling is recommended for video with people or continuing shots.</p>
                <RoleSelects lists={lists} roles={roles} loading={listsLoading} mode="custom" showDefaultNames onChange={(key, id) => { edited.current = true; setSaved(false); setRoles(current => ({ ...current, [key]: id })); }} />
              </div>
            </details>
          ) : (
            <dl className="grid gap-3" data-preset-models="">
              {ROLE_FIELDS.map(({ key, label }) => {
                const value = roles[key] || picksForTier(quality === "custom" ? "medium" : quality)[key];
                const pick = parseRolePick(value);
                const preset = pick ? presetByPick(key, pick.provider, pick.id) : presetFor(key);
                const listed = (lists[key] ?? []).find(option => option.provider === pick?.provider && option.id === pick.id);
                return <div key={key} className="min-w-0 border-b border-line pb-3">
                  <dt className="label text-muted">{label}</dt>
                  {(() => {
                    // The model's name, with its provider where this deployment names providers (`modelLabelParts`).
                    const parts = pick ? modelLabelParts(deployment, pick, listed?.name ?? preset?.name) : null;
                    return <>
                      <dd className="break-words">{parts?.name ?? "Default"}{parts?.provider ? <span className="text-muted"> · {parts.provider}</span> : null}</dd>
                      {parts?.provider ? <dd className="break-all font-mono text-sm text-muted">{pick?.id}</dd> : null}
                    </>;
                  })()}
                </div>;
              })}
            </dl>
          )}
          <fieldset className="grid gap-2" data-recast-model="">
            <legend className="label">Recast video model</legend>
            {RECAST_OFFERED.length > 1 && !own
              ? <Select id="recast-model" ariaLabel="Recast video model" value={recastShown} options={RECAST_OFFERED.map(row => ({ value: row.key, label: row.label }))} onChange={value => { if (isRecastModelKey(value)) { setRecastModel(value); setSaved(false); } }} />
              : <p data-recast-model-only="">{RECAST_MODELS.find(row => row.key === recastShown)?.label ?? RECAST_OFFERED[0]?.label}</p>}
            <p className="text-muted" data-recast-model-says="">{RECAST_MODELS.find(row => row.key === recastShown)?.says}</p>
            {own ? null : <p className="text-muted">{RECAST_MODEL_SAYS}</p>}
          </fieldset>
          <SaveBar busy={busy} saved={saved} onSave={save} />
        </>
      ) : null}
    </SettingsBody>
  );
}
