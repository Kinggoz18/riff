/**
 * The look at a Planner still before it is used. Words cannot see a picture, so one cheap vision call answers fixed
 * questions, each about one kind of fault. A "yes" must say what and where: a judge that only says yes is often wrong about
 * what it saw. A picture with a fault is made once more with the fault named; the better of the two is kept.
 */

export type PictureFaultId = "duplicate" | "people" | "fused" | "structure" | "text" | "display" | "identity" | "split";

/** Which kind of still is being looked at. A cast sheet shows one person twice by design; a set picture shows nobody. */
export type PictureCheckKind = "shot" | "sheet" | "set";

export type PictureFault = { id: PictureFaultId; what: string };

export type PictureCheckAsk = {
  kind: PictureCheckKind;
  /** How many people the picture should hold, when it can be counted. A sheet of a creature or a machine holds none. */
  people: number | null;
  /** How many of the pictures after the first are the cast's own pictures, to compare faces against. */
  castPictures: number;
  /** How those look who are meant to look different from their own pictures here (`Changed`). */
  changed?: readonly string[];
  /** The words ask for more than one of somebody (`showsCopies`), so seeing them twice is no fault. */
  copies?: boolean;
};

const QUESTIONS: Record<PictureFaultId, string> = {
  duplicate: "Is the same person in the picture more than once (a second copy, a twin, the same person both near and far)?",
  people: "", // written per ask
  fused: "Are two objects merged into one, where they should be separate things, or two people merged into one figure (one body with another person's head, tail, clothes or weapon)?",
  structure: "Does any object have an impossible structure, or parts that belong to another object or to another side of itself?",
  text: "Is there any lettering, brand name or logo anywhere, readable or made-up?",
  display: "Does any display surface (a screen, a sign, packaging, a label, a poster) show readable content or a person?",
  identity: "", // written per ask
  split: "Is the picture a collage, a split screen or several panels, or the scene shown on a screen or inside a device or frame, instead of one single frame that is the camera's own view?",
};

/** The questions asked of each kind of still, in order. */
export function pictureQuestions(ask: PictureCheckAsk): Array<{ id: PictureFaultId; question: string }> {
  const ids: PictureFaultId[] = ask.kind === "sheet" ? ["people", "fused", "text"] : ask.kind === "set" ? ["people", "text", "split"] : [...(ask.copies ? [] : ["duplicate" as const]), "people", "fused", "structure", "text", "display", ...(ask.castPictures > 0 ? ["identity" as const] : []), "split"];
  return ids.flatMap((id): Array<{ id: PictureFaultId; question: string }> => {
    if (id === "people") {
      if (ask.kind === "sheet" && ask.people === 0) return [{ id, question: "Is there a person in the picture, or a human body, arms, legs, hands or feet on the creature?" }];
      if (ask.kind === "sheet") return [{ id, question: "Does the sheet show more than one different person (its two views must be the same person)?" }];
      if (ask.kind === "set") return [{ id, question: "Is any person, or part of a person, in the picture (it must be empty of people)?" }];
      if (ask.people === null) return [];
      if (ask.people === 0) return [{ id, question: "Is any person in the picture (it must show no people)?" }];
      return [{ id, question: `Does the picture hold more or fewer than ${ask.people} ${ask.people === 1 ? "person" : "people"}, counting anyone seen from behind?` }];
    }
    if (id === "identity") return [{ id, question: `The first picture is the one being checked; the ${ask.castPictures === 1 ? "picture" : `${ask.castPictures} pictures`} after it ${ask.castPictures === 1 ? "shows" : "show"} who each person should be. Does any person whose face is visible in the first picture clearly not match their picture (a different face, hair, body or clothes), or carry something that belongs to another person's picture (their tail, ears, fins, goggles, coat, armour or weapon)?${ask.changed?.length ? ` ${ask.changed.length === 1 ? "One person is" : `${ask.changed.length} people are`} meant to look different here (${ask.changed.join("; ")}): compare only the face of ${ask.changed.length === 1 ? "that one" : "those"}, and answer yes if they are NOT shown that way.` : ""}` }];
    return [{ id, question: QUESTIONS[id] }];
  });
}

/** The whole request for one picture check. The reply is JSON with one key per question. */
export function pictureCheckPrompt(ask: PictureCheckAsk): string {
  const rows = pictureQuestions(ask);
  const shape = rows.map((row) => `"${row.id}":"no"`).join(",");
  return [
    "You check one generated picture for faults before it is used in a film. Look closely at the first picture and answer each question about what is actually visible. Do not guess: answer yes only when you can point to it.",
    ...rows.map((row, i) => `${i + 1}. ${row.id}: ${row.question}`),
    `Reply with JSON only, one key per question: {${shape}}. Each value is "no", or "yes: " followed by a few plain words saying what and where.`,
  ].join("\n");
}

/**
 * The faults a reply names, in question order. Null when the reply cannot be read, so an unreadable reply is never taken
 * for a clean picture or a faulty one.
 */
export function parsePictureCheck(text: string, ask: PictureCheckAsk): PictureFault[] | null {
  const start = text.indexOf("{"), end = text.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  let rec: Record<string, unknown>;
  try { rec = JSON.parse(text.slice(start, end + 1)) as Record<string, unknown>; } catch { return null; }
  const rows = pictureQuestions(ask);
  if (!rows.some((row) => row.id in rec)) return null;
  const out: PictureFault[] = [];
  for (const row of rows) {
    const raw = rec[row.id];
    const value = raw === true ? "yes" : typeof raw === "string" ? raw.trim() : "";
    const hit = /^yes\b[\s:,.-]*(.*)$/is.exec(value);
    if (!hit) continue;
    out.push({ id: row.id, what: hit[1]!.trim().replace(/\s+/g, " ").replace(/[.\s]+$/, "").slice(0, 160) });
  }
  return out;
}

/** Each fault in plain words, for the shot's note and the job's result. */
export const PICTURE_FAULT_LABEL: Record<PictureFaultId, string> = {
  duplicate: "The same person appears twice",
  people: "The wrong number of people",
  fused: "Two objects are merged",
  structure: "An object has an impossible structure",
  text: "Lettering or a brand is shown",
  display: "A display shows readable content or a person",
  identity: "A person does not match their picture",
  split: "The picture is split into panels or shown inside a frame",
};

/** What a remake is told about each fault of the picture before it. */
const REMAKE_FIX: Record<PictureFaultId, string> = {
  duplicate: "the same person was drawn twice; draw each person once only",
  people: "the number of people was wrong; draw exactly the people this shot names and no one else",
  fused: "two objects were merged into one; draw each object whole and separate",
  structure: "an object had an impossible structure or another object's parts; draw each object as it really is, from one consistent view, its parts in their real places",
  text: "lettering or a brand was shown; leave every surface free of lettering and logos",
  display: "a display surface showed readable content or a person; leave every display surface plain",
  identity: "a person did not look like their attached picture; match their face, hair and clothes exactly",
  split: "the picture came back as panels or shown on a screen or inside a device; make one single full-frame picture, the camera's own view",
};

/** The same of a person where somebody is meant to look different: told to match all of a picture, the remake drew them as they no longer are. */
const REMAKE_CHANGED = "a person did not look as asked; take only the face from the attached picture for whoever has changed, and all the rest from the words that say how they look now, and match everyone else to their own picture exactly";

/** The line a remake carries: what went wrong last time, so the same picture is not made again. */
export function remakeLine(faults: readonly PictureFault[], /** Somebody in it does not look as their own picture has them (`Changed`). */ changed = false): string {
  const ids = [...new Set(faults.map((fault) => fault.id))];
  if (!ids.length) return "";
  return `The last attempt at this picture went wrong: ${ids.map((id) => (id === "identity" && changed ? REMAKE_CHANGED : REMAKE_FIX[id])).join("; ")}.`;
}

/** The note for a shot whose picture still has faults after its one remake. */
export function pictureFaultNote(faults: readonly PictureFault[]): string {
  const ids = [...new Set(faults.map((fault) => fault.id))];
  return ids.length ? `Check this picture: ${ids.map((id) => PICTURE_FAULT_LABEL[id].toLowerCase()).join("; ")}.` : "";
}

/** Which of two attempts to keep: the remake only when it has fewer faults. A remake that could not be checked is kept. */
export function keepRemake(first: readonly PictureFault[], remake: readonly PictureFault[] | null): boolean {
  return remake === null || remake.length < first.length;
}

/** Said when the check did not run, in the person's words. */
export const PICTURE_CHECK_SKIPPED = { noKey: "The picture check was skipped: no key for the checking model.", cap: "The picture check was skipped: the call limit was reached.", refused: "The picture check was skipped: the checking model was busy. The picture was kept as made.", unread: "The picture check could not be read, so the picture was kept as made." } as const;

/** Added when a check's reply could not be read and it is asked once more. */
export const JSON_ONLY_LINE = "Your last reply could not be read. Reply with the JSON object only: no words before or after it, no code fence.";

/** A call the provider turned away for now (busy, rate limited, timed out): worth one more try, and never a missing key. */
export function refusedForNow(code: string | null | undefined): boolean {
  return code === "provider_rate_limited" || code === "provider_unavailable" || code === "timeout";
}

/**
 * The picture questions as rules a clip is checked against. A clip made in Create with pictures attached is told the picture
 * rules; its check (the clip critic, which already scores "rules") is asked the same things, so a doubled person, a fused
 * object or lettering fails the take and its reshoot says what to fix. They name no kind of object.
 */
export const CLIP_PICTURE_RULES: readonly string[] = [
  "No person appears twice in the frame",
  "No object is merged with another or carries another object's parts",
  "No lettering, brand names or logos appear unless an attached picture carries them",
  "No display surface shows readable content or a person",
  "The frame is the camera's own view: the scene is never shown on a screen or inside a device",
];
