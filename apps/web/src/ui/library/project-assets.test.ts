import { describe, expect, it, vi } from "vitest";
vi.mock("@/ui/kit", () => ({ Card: () => null }));
import { filmRowName, filmRows, groupOf, type Film, type FilmRow } from "./project-assets";

const row = (id: string, place: FilmRow["place"], over: Partial<FilmRow> = {}): FilmRow => ({ id, kind: "still", name: "Still", notes: "", assetIds: [id], tags: [], createdAt: "", updatedAt: "", ...(place ? { place } : {}), ...over });
const at = (shotId: string | null, part: NonNullable<FilmRow["place"]>["part"]) => ({ projectId: "p", shotId, part });
const film: Film = { project: { id: "p", title: "Film" }, shots: [{ id: "a", index: 0 }, { id: "b", index: 1 }], inUse: [], items: [
  row("hd", at("b", "hd"), { kind: "clip" }), row("draft", at("b", "clip"), { kind: "clip", tags: ["harbour"] }), row("start", at("a", "start")), row("end", at("a", "end"), { name: "The knock", named: true }), row("face", at(null, "cast")), row("cut", at(null, "film-hd"), { kind: "clip" }), row("lost", at("gone", "start")),
] };
const ids = (rows: FilmRow[]) => rows.map(item => item.id);

describe("a film's files", () => {
  it("are called by what they are, or by the name they were given", () => {
    expect(film.items.map(item => filmRowName(film, item))).toEqual(["Shot 2, HD clip", "Shot 2, draft clip", "Shot 1, start picture", "The knock", "Cast picture", "Whole film, HD", "Start picture"]);
  });
  it("narrow to one kind, and to a search in names, places and tags", () => {
    expect(ids(filmRows(film, "clips", ""))).toEqual(["hd", "draft"]);
    expect(ids(filmRows(film, "starts", ""))).toEqual(["start", "lost"]);
    expect(ids(filmRows(film, "ends", ""))).toEqual(["end"]);
    expect(ids(filmRows(film, "all", "shot 2"))).toEqual(["hd", "draft"]);
    expect(ids(filmRows(film, "all", "Harbour"))).toEqual(["draft"]);
    expect(ids(filmRows(film, "all", "knock"))).toEqual(["end"]);
  });
  it("a link to a file opens the group it is in", () => {
    expect(["hd", "face", "lost", "nothing", null].map(id => groupOf(film, id))).toEqual(["b", "cast", "removed", null, null]);
  });
});
