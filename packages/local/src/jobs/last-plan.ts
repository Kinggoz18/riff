import type { NewIdea, Project, Repository } from "@riff/core";

/** The project as a plan from another brief sees it: without the last plan's own place and people. */
export function withoutLastPlan(project: Project, payload: { short: string; baseShots?: unknown[]; variant?: unknown }): Project {
  const before = project.world.logline?.trim() ?? "";
  const memory = project.world.memory;
  if (!memory || !before || before === payload.short.trim() || payload.baseShots?.length || payload.variant) return project;
  // The people a plan invented go; the person's own stay, without the clothes the last plan put them in.
  const cast = memory.cast.filter((item) => item.by !== "plan").map((item) => { if (item.wardrobeBy !== "plan") return item; const { wardrobe: _w, wardrobeBy: _b, ...rest } = item; return rest; });
  const dressed = memory.cast.some((item) => item.by !== "plan" && item.wardrobeBy === "plan");
  const dropScene = memory.sceneBy === "plan";
  const places = memory.places?.filter((row) => row.by !== "plan");
  const props = memory.props?.filter((row) => row.by !== "plan");
  const dropBible = memory.look.bibleBy === "plan";
  if (cast.length === memory.cast.length && !dressed && !dropScene && places?.length === memory.places?.length && props?.length === memory.props?.length && !dropBible) return project;
  const { sceneBy: _by, places: _places, props: _props, ...rest } = memory;
  const { bible: _bible, bibleBy: _bibleBy, ...plainLook } = memory.look;
  return { ...project, world: { ...project.world, ...(dropScene ? { scene: null } : {}), memory: {
    ...rest, cast, revision: memory.revision + 1,
    ...(dropScene ? { scene: null } : memory.sceneBy ? { sceneBy: memory.sceneBy } : {}),
    ...(places?.length ? { places } : {}), ...(props?.length ? { props } : {}),
    look: dropBible ? plainLook : memory.look,
  } } };
}

/** The film as a plan from another idea finds it, with what was chosen for that plan. The film itself is not touched. */
export function withNewIdea(project: Project, idea: NewIdea): Project {
  const { title, aspectRatio, aspectSource, models, ...chosen } = idea;
  const { models: was, ...world } = project.world;
  const now = models === undefined ? was : models;
  return {
    ...project, ...(title ? { title } : {}), ...(aspectRatio ? { aspectRatio } : {}), ...(aspectSource ? { aspectSource } : {}),
    world: { ...world, ...chosen, ...(now ? { models: now } : {}) },
  };
}

/** What `changed` has that `film` has not: the choices that go with a new idea, and nothing the film has already. */
export function newIdeaOf(film: Project, changed: Project): NewIdea {
  const moved = (a: unknown, b: unknown) => JSON.stringify(a) !== JSON.stringify(b);
  const was = film.world, now = changed.world;
  return {
    ...(moved(film.title, changed.title) ? { title: changed.title } : {}),
    ...(moved(film.aspectRatio, changed.aspectRatio) ? { aspectRatio: changed.aspectRatio } : {}),
    ...(changed.aspectSource === "user" && film.aspectSource !== "user" ? { aspectSource: "user" as const } : {}),
    ...(moved(was.memory, now.memory) ? { memory: now.memory } : {}), ...(moved(was.defaults, now.defaults) ? { defaults: now.defaults } : {}),
    ...(moved(was.scene, now.scene) ? { scene: now.scene } : {}), ...(moved(was.sound, now.sound) ? { sound: now.sound } : {}),
    ...(moved(was.models, now.models) ? { models: now.models ?? null } : {}),
  };
}

/**
 * The store with one film held on paper: what is saved of that film through it is kept here and the film itself stays as it is,
 * so everything chosen for its next plan goes through the same checks as a change to the film would.
 */
export function onPaper(repository: Repository, film: Project): { repository: Repository; film: () => Project } {
  let paper = film;
  const held: Pick<Repository, "getProject" | "saveProject"> = {
    getProject: async (id) => (id === film.id ? structuredClone(paper) : repository.getProject(id)),
    saveProject: async (next) => (next.id === film.id ? (paper = next) : repository.saveProject(next)),
  };
  return {
    film: () => paper,
    repository: new Proxy(repository, {
      get(target, prop) {
        if (Object.hasOwn(held, prop)) return held[prop as keyof typeof held];
        const value = Reflect.get(target, prop, target) as unknown;
        return typeof value === "function" ? (value as (...args: unknown[]) => unknown).bind(target) : value;
      },
    }),
  };
}
