import type { HomeBackdropId } from "@riff/core";
import type { Backdrop } from "./runner";

// Every background by its id, each in a file of its own, so Home downloads only the one it shows.
const SCENES: Record<HomeBackdropId, () => Promise<Backdrop>> = {
  iris: () => import("./iris").then((m) => m.iris),
  strings: () => import("./strings").then((m) => m.strings),
  silk: () => import("./silk").then((m) => m.silk),
  beam: () => import("./beam").then((m) => m.beam),
};

export const loadBackdrop = (id: HomeBackdropId): Promise<Backdrop> => SCENES[id]();
