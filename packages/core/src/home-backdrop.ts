/**
 * The moving background behind Home: which ones there are, and the one shown. It is a setting of the whole app, not a person's own: the
 * free app shows the first, and a service's admin may choose another for everyone (`HOME_BACKDROP_KEY`). How each is drawn is the web
 * app's own (`apps/web/src/ui/home/backdrop`); this names them, so whatever offers the choice lists the same ones Home can show.
 */
export const HOME_BACKDROPS = [
  { id: "strings", label: "Strings", blurb: "A ribbon of threads turns slowly across the page. Moving over them plucks them." },
  { id: "iris", label: "Iris", blurb: "A camera's iris opens around the prompt, lit pink where the pointer is and green across from it." },
  { id: "silk", label: "Silk", blurb: "Folds of lit cloth drift behind the page and ripple under the pointer." },
  { id: "beam", label: "Projector beam", blurb: "A beam of light with dust in it leans toward the pointer." },
] as const;

export type HomeBackdropId = (typeof HOME_BACKDROPS)[number]["id"];

/** The shared setting that holds the one shown. */
export const HOME_BACKDROP_KEY = "homeBackdrop";
export const DEFAULT_HOME_BACKDROP: HomeBackdropId = HOME_BACKDROPS[0].id;

export const isHomeBackdrop = (value: unknown): value is HomeBackdropId => HOME_BACKDROPS.some((one) => one.id === value);

/** The one saved, or the default when none is, or when what is saved is not one this version has. */
export function parseHomeBackdrop(raw: unknown): HomeBackdropId {
  return isHomeBackdrop(raw) ? raw : DEFAULT_HOME_BACKDROP;
}
