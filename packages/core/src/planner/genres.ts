/**
 * Film grammar per genre: how long shots run, which sizes and moves carry it, and its light. One plan follows one genre. The
 * person may choose it; otherwise the planner picks the one that fits the brief. The same planner engine runs every genre.
 */
export type Genre = {
  id: string; label: string; rules: string;
  /** The check passes or fails a take on its motion as well as its look. Action is about the movement: a take with the right
   *  people and the wrong or frozen motion has missed the shot. Every other genre gates motion as Settings say. */
  motionGates?: true;
};

export const GENRES: readonly Genre[] = [
  { id: "drama", label: "Drama", rules: "Drama: each shot lasts as long as its action and no longer; medium and wide shots of people doing things, with a close shot kept for the turning point; a still or gently moving camera; soft light from a real source; the feeling is shown by what people do with their hands, a prop or the space between them, never by a named emotion or tears." },
  { id: "comedy", label: "Comedy", rules: "Comedy: also for a parody, a spoof or a send-up of a soap opera, a drama or an advert, played completely straight and never sincere; bright, even light and frames wide enough to see the whole gag; big, clear physical actions with props; a still camera for gags and lines, with one simple move kept for an entrance or a reveal; short shots; hold a beat on the reaction before cutting; the punchline lands at the end of a shot, and the last shot is the biggest joke." },
  { id: "action", label: "Action", motionGates: true, rules: "Action: short shots of 2 to 5 seconds; one clear action per shot with a readable direction of travel; a wide shot shows where everyone is before closer shots of impacts; fast but steady camera moves; cut on the action." },
  { id: "thriller", label: "Thriller or horror", rules: "Thriller or horror: slow push-ins and long holds; low-key light with one hard source and deep shadow; leave empty space where something could appear; keep the threat partly hidden and reveal it late." },
  { id: "romance", label: "Romance", rules: "Romance: two-shots and medium shots with shallow depth of field, a close shot kept for the key look; warm, soft light such as golden hour or lamps; gentle moves; the feeling is carried by what the two do together (sharing an umbrella, passing a cup), with one simple touch staged wide." },
  { id: "documentary", label: "Documentary", rules: "Documentary: observational handheld at eye level; natural available light; real places, textures and ordinary actions; no posed or staged looks into the lens unless someone is interviewed." },
  { id: "sci-fi", label: "Sci-fi or fantasy", rules: "Sci-fi or fantasy: open on a wide shot that shows the world's scale, then go closer; keep the world's design, colours and light the same in every shot; slow, smooth, gliding moves." },
  { id: "commercial", label: "Commercial", rules: "Commercial: hook within 2 seconds; clean, bright, well-lit frames; the product or person is the clear hero of every shot; smooth simple moves; end on the product or the message." },
];

const BY_ID = new Map(GENRES.map((row) => [row.id, row]));

export function isGenreId(id: unknown): id is string {
  return typeof id === "string" && BY_ID.has(id);
}

export function genreOf(id: string | null | undefined): Genre | null {
  return (id && BY_ID.get(id)) || null;
}

/** The planner line for a chosen genre, or every genre to pick from when none is chosen. */
export function genreLine(id: string | null | undefined): string {
  const chosen = genreOf(id);
  if (chosen) return `Genre: ${chosen.rules}`;
  return `Pick the one genre that fits the idea and follow its grammar in every shot: ${GENRES.map((row) => row.rules).join(" ")}`;
}
