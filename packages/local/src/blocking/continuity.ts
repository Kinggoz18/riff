import { continuesScene, findAsset, sceneContinuityLine, keepContinuity, parseSceneSpec, type ContinuityHow, type Repository, type SceneSpec, type Shot } from "@riff/core";

/**
 * The layout of the shot just before this one in its project, and how this shot joins it: `continue` when it starts from the
 * last frame, else `cut`. Null when there is no earlier shot or it has no layout.
 */
export async function previousScene(repository: Repository, shot: Shot): Promise<{ scene: SceneSpec; how: ContinuityHow } | null> {
  if (shot.index <= 0) return null;
  let cursor: string | undefined;
  do {
    const page = await repository.listShots(shot.projectId, { limit: 200, cursor });
    const prev = page.items.find((s) => s.index === shot.index - 1);
    if (prev) {
      const parsed = prev.spec?.scene ? parseSceneSpec(prev.spec.scene) : null;
      if (!parsed?.ok) return null;
      const how: ContinuityHow = shot.startFrom === "previous" ? "continue" : "cut";
      // A shot that names other people, or is set somewhere else, is a new scene: it takes nothing from the one before.
      const place = (value: string | undefined) => (value ?? "").trim().toLowerCase();
      const moved = how === "cut" && Boolean(place(shot.spec?.setting)) && Boolean(place(prev.spec?.setting)) && place(shot.spec?.setting) !== place(prev.spec?.setting);
      const people = parsed.spec.subjects.filter((s) => s.asset && findAsset(s.asset)?.rig === "person").map((s) => s.label);
      return !moved && continuesScene(shot.prompt, people, how) ? { scene: parsed.spec, how } : null;
    }
    cursor = page.nextCursor ?? undefined;
  } while (cursor);
  return null;
}

/** The request line for a shot's layout draft, or "" when the shot before has no layout. */
export async function continuityFor(repository: Repository, shot: Shot): Promise<string> {
  const prev = await previousScene(repository, shot).catch(() => null);
  return prev ? sceneContinuityLine(prev.scene, prev.how) : "";
}

/** A drafted layout made to keep what the shot before set; the draft itself when that would not be a valid scene. */
export async function withContinuity(repository: Repository, shot: Shot, spec: SceneSpec): Promise<SceneSpec> {
  const prev = await previousScene(repository, shot).catch(() => null);
  if (!prev) return spec;
  const kept = keepContinuity(spec, prev.scene, prev.how);
  if (kept === spec) return spec;
  const parsed = parseSceneSpec(kept);
  return parsed.ok ? parsed.spec : spec;
}
