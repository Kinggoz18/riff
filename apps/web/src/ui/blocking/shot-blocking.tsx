"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { RECIPES, recipeScene, hasSetPicture, parseShotSpec, type AspectRatio, type ReferenceUse } from "@riff/core";
import { BlockingSection, type BlockingState } from "./blocking-section";
import { draftScene, writePendingDraft, type DraftRequest } from "./blocking-switch";
import { startingScene } from "./scene-edit";

type ShotLike = { id?: string; prompt: string; durationSec: number; cameraPresetId: string | null; framing?: string | null; startImageAssetId?: string | null; references?: ReferenceUse[]; spec?: unknown };

const castNames = (shot: ShotLike) => (shot.references ?? []).map((use) => use.character).filter((n): n is string => Boolean(n));

/** What the model drafts a saved shot's layout from. */
export function shotDraftRequest(shot: ShotLike, aspect: string): DraftRequest {
  return { prompt: shot.prompt, aspect, durationSec: shot.durationSec, castNames: castNames(shot), presetId: shot.cameraPresetId, shotType: shot.framing ?? "" };
}

/** Shots on Model drafts it that have no layout yet: these are drafted before they are rendered or reshot. */
export function needsLayout(shot: { spec?: unknown }): boolean {
  const spec = (shot.spec ?? {}) as { blocking?: unknown; scene?: unknown };
  return spec.blocking === "model" && !spec.scene;
}

/**
 * Drafts the layout of each shot that needs one and saves it to the shot, one after another (each is one planner call within the
 * call caps). Returns false, with nothing rendered, when one could not be drafted.
 */
export async function draftMissingLayouts(shots: Array<ShotLike & { id: string }>, aspect: string, save: (shotId: string, spec: Record<string, unknown>) => Promise<boolean>, onProgress?: (done: number, total: number) => void): Promise<{ ok: true } | { ok: false; message: string }> {
  const pending = shots.filter(needsLayout);
  for (const [i, shot] of pending.entries()) {
    onProgress?.(i, pending.length);
    try {
      const scene = await draftScene(shotDraftRequest(shot, aspect), { groupId: "group_shot_blocking", shotId: shot.id, onJob: (id) => writePendingDraft(`shot:${shot.id}`, { id, reviewFirst: true }) });
      writePendingDraft(`shot:${shot.id}`, null);
      if (!(await save(shot.id, { ...((shot.spec ?? {}) as Record<string, unknown>), scene }))) return { ok: false, message: "A drafted layout could not be saved to its shot." };
    } catch (err) {
      writePendingDraft(`shot:${shot.id}`, null);
      return { ok: false, message: err instanceof Error ? err.message : "A layout could not be drafted." };
    }
  }
  return { ok: true };
}

/** The blocking view for a saved shot, in Planner and Editor. The scene and its mode live on the shot's spec, so every later render, reshoot and Watch uses them. */
export function ShotBlocking({ shot, aspect, busy, onPatch }: {
  shot: ShotLike;
  aspect: string;
  busy: boolean;
  groupId: string;
  /** Saves the new spec, and the shot length when the scene sets a different one. */
  onPatch: (patch: { spec: Record<string, unknown>; durationSec?: number }) => void;
}) {
  const spec = useMemo(() => parseShotSpec(shot.spec ?? {}, { durationSec: shot.durationSec, aspect: aspect as AspectRatio }), [shot.spec, shot.durationSec, aspect]);
  // Scene edits save to the shot after a short pause, not on every keystroke; the view keeps the latest at once.
  const saved: BlockingState = { mode: spec.blocking ?? "off", scene: spec.scene ?? null };
  const [local, setLocal] = useState<BlockingState | null>(null);
  const [options, setOptions] = useState<{ reviewFirst?: boolean; revise?: boolean }>({});
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  useEffect(() => { setLocal(null); }, [shot.spec]);
  const state: BlockingState = { ...(local ?? saved), ...options };
  const names = castNames(shot);
  const build = () => startingScene({
    prompt: shot.prompt, aspect: aspect as AspectRatio, durationSec: shot.durationSec, presetId: shot.cameraPresetId, shotType: shot.framing || undefined,
    cast: names.map((name) => ({ id: name.replace(/[^A-Za-z0-9_-]/g, "_").slice(0, 60) || "cast", name })),
  });
  return <>
    <BlockingSection
      state={state}
      onChange={(next) => {
        setOptions({ reviewFirst: next.reviewFirst, revise: next.revise });
        const save = () => {
          const base = { ...((shot.spec ?? {}) as Record<string, unknown>) };
          delete base.blocking; delete base.scene;
          const spec2 = { ...base, ...(next.mode !== "off" ? { blocking: next.mode } : {}), ...(next.scene ? { scene: next.scene } : {}) };
          const length = next.mode !== "off" && next.scene && next.scene.durationSec !== shot.durationSec ? { durationSec: next.scene.durationSec } : {};
          onPatch({ spec: spec2, ...length });
        };
        setLocal({ mode: next.mode, scene: next.scene });
        clearTimeout(timer.current);
        // Switching mode saves now; layout edits wait for a pause.
        if (next.mode !== state.mode || !next.scene !== !state.scene) save(); else timer.current = setTimeout(save, 500);
      }}
      build={build}
      staged={{
        options: RECIPES.map((row) => ({ value: row.id, label: row.label })),
        chosen: spec.recipe && RECIPES.some((row) => row.id === spec.recipe) ? spec.recipe : RECIPES[0]!.id,
        // Built here, for free: the people the shot lists stand where the staged shot puts them, and the editor opens on it.
        build: (id) => recipeScene(id, { who: names, durationSec: shot.durationSec, aspect: aspect as AspectRatio }),
      }}
      disabled={busy}
      request={shotDraftRequest(shot, aspect)}
      groupId="group_shot_blocking"
      {...(shot.id ? { shotId: shot.id } : {})}
    />
    {state.mode !== "off" && shot.startImageAssetId && !hasSetPicture(shot) ? <p className="text-muted" role="status">This picture is not sent with the layout: it would fight the layout's camera. Make pictures turns it into the empty place, which is.</p> : null}
  </>;
}
