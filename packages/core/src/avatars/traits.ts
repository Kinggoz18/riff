export type TraitSlide = "body" | "features";

export type TraitCategoryId =
  | "gender"
  | "build"
  | "height"
  | "proportions"
  | "age"
  | "skin"
  | "hair"
  | "hairColor"
  | "eyes"
  | "head";

export type TraitOption = {
  id: string;
  label: string;
  phrase: string;
  hides?: readonly TraitCategoryId[];
  when?: Partial<Record<TraitCategoryId, readonly string[]>>;
};

export type TraitCategory = {
  id: TraitCategoryId;
  label: string;
  slide: TraitSlide;
  required?: boolean;
  options: readonly TraitOption[];
};

function opt(id: string, label: string, phrase: string, extra: Partial<Pick<TraitOption, "hides" | "when">> = {}): TraitOption {
  return { id, label, phrase, ...extra };
}

const ADULT = ["adult", "mature"] as const;
const NOT_SHORT = ["average", "tall"] as const;

export const TRAIT_CATEGORIES: readonly TraitCategory[] = [
  {
    id: "gender",
    label: "Gender",
    slide: "body",
    required: true,
    options: [
      opt("woman", "Woman", "woman"),
      opt("man", "Man", "man"),
      opt("nonbinary", "Nonbinary", "nonbinary person"),
      opt("androgynous", "Androgynous", "androgynous person"),
      opt("unspecified", "From photo", "keep gender presentation from the face reference"),
    ],
  },
  {
    id: "age",
    label: "Age",
    slide: "body",
    options: [
      opt("young-adult", "Young adult", "young adult"),
      opt("adult", "Adult", "adult"),
      opt("mature", "Mature", "mature adult"),
    ],
  },
  {
    id: "build",
    label: "Build",
    slide: "body",
    options: [
      opt("slim", "Slim", "slim build"),
      opt("athletic", "Athletic", "athletic build"),
      opt("average", "Average", "average build"),
      opt("curvy", "Curvy", "curvy build"),
      opt("round", "Round", "round build"),
      opt("muscular", "Muscular", "muscular build", { when: { age: ADULT } }),
      opt("stocky", "Stocky", "stocky build", { when: { age: ADULT } }),
    ],
  },
  {
    id: "height",
    label: "Height",
    slide: "body",
    options: [
      opt("short", "Short", "short height"),
      opt("average", "Average", "average height"),
      opt("tall", "Tall", "tall height"),
    ],
  },
  {
    id: "proportions",
    label: "Proportions",
    slide: "body",
    options: [
      opt("compact", "Compact", "compact proportions"),
      opt("balanced", "Balanced", "balanced proportions"),
      opt("long-limbed", "Long-limbed", "long-limbed proportions", { when: { height: NOT_SHORT } }),
      opt("broad", "Broad", "broad frame"),
      opt("narrow", "Narrow", "narrow frame"),
    ],
  },
  {
    id: "skin",
    label: "Skin",
    slide: "features",
    options: [
      opt("fair", "Fair", "fair skin"),
      opt("light", "Light", "light skin"),
      opt("medium", "Medium", "medium skin"),
      opt("olive", "Olive", "olive skin"),
      opt("tan", "Tan", "tan skin"),
      opt("brown", "Brown", "brown skin"),
      opt("deep", "Deep", "deep skin"),
      opt("dark", "Dark", "dark skin"),
    ],
  },
  {
    id: "hair",
    label: "Hair",
    slide: "features",
    options: [
      opt("bald", "Bald", "bald head", { hides: ["hairColor"] }),
      opt("shaved", "Shaved", "shaved head", { hides: ["hairColor"] }),
      opt("buzz", "Buzz", "buzz cut"),
      opt("short-straight", "Short straight", "short straight hair"),
      opt("short-wavy", "Short wavy", "short wavy hair"),
      opt("curly", "Curly", "curly hair"),
      opt("long-straight", "Long straight", "long straight hair"),
      opt("long-wavy", "Long wavy", "long wavy hair"),
      opt("bun", "Bun", "hair in a bun"),
      opt("braids", "Braids", "braided hair"),
      opt("locs", "Locs", "locs"),
      opt("ponytail", "Ponytail", "ponytail"),
      opt("undercut", "Undercut", "undercut"),
    ],
  },
  {
    id: "hairColor",
    label: "Hair color",
    slide: "features",
    options: [
      opt("black", "Black", "black hair"),
      opt("dark-brown", "Dark brown", "dark brown hair"),
      opt("brown", "Brown", "brown hair"),
      opt("auburn", "Auburn", "auburn hair"),
      opt("blonde", "Blonde", "blonde hair"),
      opt("red", "Red", "red hair"),
      opt("grey", "Grey", "grey hair", { when: { age: ADULT } }),
      opt("white", "White", "white hair", { when: { age: ADULT } }),
      opt("blue", "Blue", "blue hair"),
      opt("pink", "Pink", "pink hair"),
    ],
  },
  {
    id: "eyes",
    label: "Eyes",
    slide: "features",
    options: [
      opt("brown", "Brown", "brown eyes"),
      opt("hazel", "Hazel", "hazel eyes"),
      opt("green", "Green", "green eyes"),
      opt("blue", "Blue", "blue eyes"),
      opt("grey", "Grey", "grey eyes"),
      opt("amber", "Amber", "amber eyes"),
      opt("black", "Black", "black eyes"),
    ],
  },
  {
    id: "head",
    label: "Head",
    slide: "features",
    options: [
      opt("oval", "Oval", "oval head"),
      opt("round", "Round", "round head"),
      opt("square", "Square", "square head"),
      opt("heart", "Heart", "heart-shaped head"),
      opt("long", "Long", "long head"),
      opt("diamond", "Diamond", "diamond head"),
    ],
  },
];

const CATEGORY_BY_ID = new Map(TRAIT_CATEGORIES.map((row) => [row.id, row]));

export const AVATAR_TRAIT_DEFAULTS: Readonly<Record<TraitCategoryId, string>> = {
  gender: "",
  build: "average",
  height: "average",
  proportions: "balanced",
  age: "adult",
  skin: "",
  hair: "",
  hairColor: "",
  eyes: "",
  head: "",
};

export function traitCategory(id: string): TraitCategory | null {
  return CATEGORY_BY_ID.get(id as TraitCategoryId) ?? null;
}

export function traitOption(categoryId: string, optionId: string): TraitOption | null {
  return traitCategory(categoryId)?.options.find((row) => row.id === optionId) ?? null;
}

function optionVisible(option: TraitOption, traits: Record<string, string>): boolean {
  if (!option.when) return true;
  for (const [categoryId, allowed] of Object.entries(option.when)) {
    const picked = traits[categoryId];
    if (!picked || !allowed.includes(picked)) return false;
  }
  return true;
}

function hiddenCategoryIds(traits: Record<string, string>): Set<TraitCategoryId> {
  const hidden = new Set<TraitCategoryId>();
  for (const category of TRAIT_CATEGORIES) {
    const picked = traits[category.id];
    if (!picked) continue;
    const option = category.options.find((row) => row.id === picked);
    for (const id of option?.hides ?? []) hidden.add(id);
  }
  return hidden;
}

export function visibleTraitCategories(traits: Record<string, string>, slide?: TraitSlide): TraitCategory[] {
  const hidden = hiddenCategoryIds(traits);
  return TRAIT_CATEGORIES.filter((row) => (slide ? row.slide === slide : true) && !hidden.has(row.id));
}

export function visibleTraitOptions(categoryId: string, traits: Record<string, string>): TraitOption[] {
  const category = traitCategory(categoryId);
  if (!category) return [];
  return category.options.filter((row) => optionVisible(row, traits));
}

export function parseTraits(raw: unknown): Record<string, string> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof value === "string" && value.trim()) out[key] = value.trim();
  }
  return sanitizeTraits(out);
}

export function sanitizeTraits(input: Record<string, string>): Record<string, string> {
  let current: Record<string, string> = {};
  for (const [key, value] of Object.entries(input)) {
    if (value.trim()) current[key] = value.trim();
  }
  for (let i = 0; i < 8; i += 1) {
    const hidden = hiddenCategoryIds(current);
    const next: Record<string, string> = {};
    for (const [categoryId, optionId] of Object.entries(current)) {
      if (hidden.has(categoryId as TraitCategoryId)) continue;
      const option = traitOption(categoryId, optionId);
      if (!option) continue;
      if (!optionVisible(option, current)) continue;
      next[categoryId] = optionId;
    }
    const same = JSON.stringify(next) === JSON.stringify(current);
    current = next;
    if (same) break;
  }
  return current;
}

export function setTrait(traits: Record<string, string>, categoryId: string, optionId: string | null): Record<string, string> {
  const next = { ...traits };
  if (!optionId) delete next[categoryId];
  else next[categoryId] = optionId;
  return sanitizeTraits(next);
}

export function formatTraitPhrases(traits: Record<string, string>): string {
  const clean = sanitizeTraits(traits);
  const phrases: string[] = [];
  for (const category of visibleTraitCategories(clean)) {
    const option = traitOption(category.id, clean[category.id] ?? "");
    if (option?.phrase) phrases.push(option.phrase);
  }
  return phrases.join(". ");
}

export function avatarCreateIssue(input: { name: string; photoAssetId: string | null; stylePackId: string | null; traits: Record<string, string> }): string | null {
  const name = input.name.trim();
  if (!name) return "Add a name of 80 characters or fewer.";
  if (name.length > 80) return "Add a name of 80 characters or fewer.";
  if (!input.photoAssetId) return "Add a photo of the face.";
  const traits = sanitizeTraits(input.traits);
  for (const category of visibleTraitCategories(traits)) {
    if (category.required && !traits[category.id]) return `Pick a ${category.label.toLowerCase()}.`;
  }
  return null;
}
