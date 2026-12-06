import { findAsset } from "../blocking/library.js";
import { cross, dot3, sub3, unit } from "../blocking/quat.js";
import { aspectValue, sampleCamera, sampleSubject, verticalFov } from "../blocking/sample.js";
import type { SceneSpec, Vec3 } from "../blocking/spec.js";
import type { MeasureFinding } from "./measures.js";

/**
 * The self-checking loop: each failed free check maps to one fix, carried by the reshoot, the way a missed shot field does.
 * A fix is tried once: a take whose words already carry it is not reshot for it again. Dead time is trimmed, not reshot.
 */

/** Where a point lands in the picture at `t`, as fractions of its width and height from the top left. Null behind the camera. */
export function screenPoint(spec: SceneSpec, point: Vec3, t: number): { x: number; y: number } | null {
  const cam = sampleCamera(spec, t);
  const aspect = aspectValue(spec.aspect) ?? 16 / 9;
  const f = unit(sub3(cam.target, cam.pos));
  const r = unit(cross(f, [0, 1, 0]));
  const u = cross(r, f);
  const d = sub3(point, cam.pos);
  const z = dot3(d, f);
  if (z < 0.05) return null;
  const tanV = Math.tan(((verticalFov(cam.lens, aspect) / 2) * Math.PI) / 180);
  return { x: 0.5 + dot3(d, r) / z / (2 * tanV * aspect), y: 0.5 - dot3(d, u) / z / (2 * tanV) };
}

/** Where each person stand-in's head should be in the picture at `t`, from the layout. */
export function expectedHeads(spec: SceneSpec, t: number): Array<{ label: string; x: number; y: number }> {
  return spec.subjects.flatMap((s) => {
    if (!s.asset || findAsset(s.asset)?.rig !== "person") return [];
    const p = sampleSubject(s, t).pos;
    const at = screenPoint(spec, [p[0], p[1] + s.size[1] * 0.4, p[2]], t);
    return at && at.x >= 0 && at.x <= 1 && at.y >= 0 && at.y <= 1 ? [{ label: s.label, ...at }] : [];
  });
}

/** How far a face may sit from where its stand-in's head is, as a fraction of the frame, before the framing counts as off. */
export const FRAMING_TOLERANCE = 0.2;

const where = (x: number, y: number) => `${y < 0.34 ? "high " : y > 0.66 ? "low " : ""}${x < 0.34 ? "on the left" : x > 0.66 ? "on the right" : "in the centre"}`;

/**
 * Framing against the layout: at each sampled moment, each person's nearest found face is compared with where their stand-in's
 * head is. Off in at least half the moments where a face was found means the framing is off. A face never found says nothing:
 * the person may simply face away.
 */
export function framingFinding(spec: SceneSpec, samples: ReadonlyArray<{ t: number; faces: ReadonlyArray<{ x: number; y: number }> }>): MeasureFinding | null {
  const tally = new Map<string, { off: number; seen: number; x: number; y: number }>();
  for (const sample of samples) {
    if (!sample.faces.length) continue;
    for (const head of expectedHeads(spec, sample.t)) {
      const near = Math.min(...sample.faces.map((f) => Math.hypot(f.x - head.x, f.y - head.y)));
      const row = tally.get(head.label) ?? { off: 0, seen: 0, x: head.x, y: head.y };
      row.seen += 1;
      if (near > FRAMING_TOLERANCE) row.off += 1;
      tally.set(head.label, row);
    }
  }
  for (const [who, row] of tally) if (row.seen && row.off * 2 >= row.seen) return { kind: "framing", who, where: where(row.x, row.y) };
  return null;
}

/** The one line a reshoot adds for a failed check. Null for a check that is fixed another way (dead time is trimmed). */
export function measureFix(f: MeasureFinding, opts: { cuts: readonly number[] }): string | null {
  switch (f.kind) {
    case "cuts": return opts.cuts.length ? `Cut at ${opts.cuts.map((t) => t.toFixed(1)).join(", ")} s, as planned, and nowhere else.` : "One continuous take, with no cuts.";
    case "blank": return "Keep the picture lit from the first frame to the last, with no black or blank frames.";
    case "framing": return `Keep ${f.who} ${f.where} of the frame, where the layout places them.`;
    default: return null;
  }
}

/** The fixes a take still needs: each failed check's one fix, minus any its words already carry (tried once, never looped). */
export function pendingFixes(findings: readonly MeasureFinding[], prompt: string, opts: { cuts: readonly number[] }): string[] {
  return [...new Set(findings.flatMap((f) => { const fix = measureFix(f, opts); return fix && !prompt.includes(fix) ? [fix] : []; }))];
}
