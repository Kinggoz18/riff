import { scriptPieces, scriptRows, type Shot } from "@riff/core";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { boardScenes, ShotBoard, type ShotEnd } from "./shot-board";

const shot = (id: string, index: number, cut: Shot["cut"] = "hard") => ({ id, index, prompt: `A boat ${id}`, durationSec: 4, cut, references: [], startImageAssetId: `start-${id}` }) as unknown as Shot;
const SCRIPT = "SCENE 1. The harbour at dawn.\nSCENE 2. A storm.";
const shots = [shot("a", 0), shot("b", 1, "continue"), shot("c", 2)];
const draw = (props: Partial<Parameters<typeof ShotBoard>[0]> = {}) => renderToStaticMarkup(<ShotBoard shots={shots} selectedId={null} thumbFor={row => row.startImageAssetId} statusFor={() => ({ word: "Ready", kind: "ready" })} disabled={false} onSelect={() => {}} onMove={() => {}} onJoin={() => {}} onMakeEnd={() => {}} {...props} />);
const ends: Record<string, ShotEnd> = { a: { assetId: "end-a" }, b: { due: true }, c: {} };

describe("Shot board", () => {
  it("stands shots under their scenes only where a scene took several", () => {
    const pieces = scriptPieces(SCRIPT), ids = shots.map(row => row.id);
    expect(boardScenes(scriptRows(pieces, ids, { a: 0, b: 0, c: 1 }))).toEqual([{ key: "scene-0", label: "Scene 1", words: "The harbour at dawn.", shots: [0, 1] }, { key: "scene-1", label: "Scene 2", words: "A storm.", shots: [2] }]);
    expect(boardScenes(scriptRows(pieces, ["a", "c"], { a: 0, c: 1 }))).toBeNull();
  });
  it("says a scene's words in full on its heading, and keeps the heading's room over shots in no scene", () => {
    const html = draw({ scenes: [{ key: "shots-0", label: null, words: "", shots: [0] }, { key: "scene-0", label: "Scene 1", words: "The harbour at dawn.", shots: [1, 2] }] });
    expect(html).toContain('<span title="The harbour at dawn.">'); expect(html.match(/<h3/g)).toHaveLength(2); expect(html.match(/data-blank/g)).toHaveLength(1);
  });
  it("says how each shot follows the one before, across scenes too", () => {
    const html = draw({ scenes: boardScenes(scriptRows(scriptPieces(SCRIPT), ["a", "b", "c"], { a: 0, b: 0, c: 1 })) });
    expect(html.match(/plan-picture-join/g)).toHaveLength(2);
    expect(html).toContain("Shot 2 carries on from shot 1. Change it to a cut");
    expect(html).toContain("Shot 3 starts on a cut. Carry on from shot 2 instead");
  });
  it("shows the start, the end or both, and says which end is missing and which is free", () => {
    const start = draw({ endFor: row => ends[row.id]! });
    expect(start).toContain("start-a"); expect(start).not.toContain("end-a"); expect(start.match(/Make end picture/g)).toHaveLength(1);
    const end = draw({ frames: "end", endFor: row => ends[row.id]! });
    expect(end).toContain("end-a"); expect(end).not.toContain("start-a"); expect(end.match(/No end picture yet/g)).toHaveLength(1); expect(end.match(/Ends freely/g)).toHaveLength(1);
    const both = draw({ frames: "both", endFor: row => ends[row.id]! });
    expect(both).toContain("start-a"); expect(both).toContain("end-a"); expect(both.match(/plan-picture-pair/g)).toHaveLength(3);
  });
});
