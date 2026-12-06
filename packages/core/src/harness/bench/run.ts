import { describeBeats, describeStandIns, describeTimeline, layoutCast } from "../../blocking/describe.js";
import { recipeById, startingSceneForShot } from "../../blocking/recipes/index.js";
import type { SceneSpec } from "../../blocking/spec.js";
import { COMPILE_LEGEND_RESERVE } from "../../jobs/limits.js";
import { parsePlan, plannerCameraIds, plannerSystem } from "../../planner/parse.js";
import { shotPromptMax, shotPromptRoom } from "../../planner/room.js";
import { compileShot } from "../compile.js";
import { plannedChecks, specFromPlannedShot } from "../spec.js";
import type { GoldenBrief } from "./golden.js";
import { emptySheet, type ScoreboardRow } from "./scoreboard.js";

/** A video model on the bench: its id and the prompt limit its schema lists (null when it lists none). */
export type BenchModel = { id: string; promptMax: number | null };

/** What one shot would send to one model: the prompt and the blocked scene its layout clip is drawn from. */
export type BenchSend = { briefId: string; shot: number; model: string; prompt: string; negative: string | null; scene: SceneSpec };

/** What the planner would be asked for one brief on one model. */
export type BenchPlannerAsk = { briefId: string; model: string; system: string; user: string };

/**
 * Plans, blocks and compiles every brief for every model, offline: the brief's stored plan stands in for the planner's reply,
 * read through the same parser with the model's own room; each shot's starting scene comes from its recipe; the prompt is
 * compiled as a blocked take. Nothing is sent. The rows go on the scoreboard with empty sheets.
 */
export function benchOffline(briefs: readonly GoldenBrief[], models: readonly BenchModel[]): { asks: BenchPlannerAsk[]; sends: BenchSend[]; rows: ScoreboardRow[]; errors: string[] } {
  const ids = plannerCameraIds();
  const asks: BenchPlannerAsk[] = [];
  const sends: BenchSend[] = [];
  const rows: ScoreboardRow[] = [];
  const errors: string[] = [];
  for (const model of models) {
    const max = shotPromptMax(model.promptMax);
    const room = shotPromptRoom(model.promptMax, model.id);
    for (const brief of briefs) {
      asks.push({ briefId: brief.id, model: model.id, system: plannerSystem(ids, { limits: { min: null, max: null, modelId: model.id, promptMax: model.promptMax } }), user: brief.brief });
      const plan = parsePlan(JSON.stringify(brief.plan), ids, room);
      if ("error" in plan) { errors.push(`${brief.id} on ${model.id}: the plan could not be read.`); continue; }
      plan.shots.forEach((planned, i) => {
        const spec = { ...specFromPlannedShot(planned, "16:9"), ...plannedChecks(planned) };
        const scene = startingSceneForShot(spec);
        const compiled = compileShot({
          userText: planned.prompt,
          spec,
          modelId: model.id,
          hasLayoutGuide: true,
          layoutSubjects: describeStandIns({ ...scene, notes: "" }),
          layoutTimeline: describeTimeline(scene, { beats: false }),
          layoutBeats: describeBeats(scene),
          layoutNotes: scene.notes,
          layoutCast: layoutCast(scene),
          room: Math.max(0, max - planned.prompt.length - COMPILE_LEGEND_RESERVE),
        });
        const shot = i + 1;
        sends.push({ briefId: brief.id, shot, model: model.id, prompt: compiled.prompt, negative: compiled.negative ?? null, scene });
        rows.push({
          briefId: brief.id, shot, model: model.id,
          recipe: spec.recipe ?? null, staged: Boolean(spec.recipe && recipeById(spec.recipe)),
          promptMax: max, limitFrom: model.promptMax ? "schema" : "fallback", room,
          prompt: compiled.prompt, promptChars: compiled.prompt.length,
          sheet: emptySheet(), measures: null,
        });
      });
    }
  }
  return { asks, sends, rows, errors };
}
