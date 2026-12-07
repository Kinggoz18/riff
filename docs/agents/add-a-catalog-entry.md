# Add a catalog entry

The catalog lists every tool and feature. Explore, the feature pages, the Guide's links and the "how it works" steps all read it, so there is one definition of each.

## Files

| What | File |
| --- | --- |
| The catalog | `packages/core/src/tools/catalog.ts` (`CATALOG`, `TOOL_STATUSES`, `FLOW_OWNERS`) |
| Catalog tests | `packages/core/src/tools/catalog.test.ts` |
| Works | `packages/core/src/tools/works.ts` (`WORKS`): works made in Riff, each with its prompt, model, settings and cost |
| Posters | `apps/web/public/explore/<work id>.webp`, 640 px wide; clips at `apps/web/public/explore/<file>.mp4`, which the free app ships and plays itself, and on the media host (`WORK_MEDIA_BASE`), which Riff Online streams from (`Deployment.workMedia`) |
| Works tests | `packages/core/src/tools/works.test.ts` (every example is a work, every tool has a hero, clips within budget) and `apps/web/src/help/guide-index.test.ts` (every poster exists and is within budget) |
| Guide topic | `apps/web/src/help/guide.ts`. The entry's `guide` field names a topic and section, for example `library#preview`. |

## Steps

1. Add the entry to `CATALOG`, next to its neighbours.
   - `kind`: `"tool"` (owns a route) or `"feature"` (used inside tools).
   - `id`, `name`, `what` (one plain sentence), `goodFor`, `owner`, `href`.
   - `how`: exactly three short steps.
   - `examples`: ids of works in `WORKS`, the hero first. `guide`, `status` (one of `TOOL_STATUSES`).
   - A tool lists its `features`; a feature lists the tools it is `usedIn`.
2. A tool that owns a route also needs its owner in `FLOW_OWNERS`. Owners are unique: the catalog test fails if one is missing or shared.
3. Give it works: list them in `examples`. A new work needs a poster under `apps/web/public/explore/` (WebP, 640 px wide, within `WORK_BUDGET`), a clip if it moves (720p H.264 with `+faststart` and no sound, 3 to 6 seconds, under 2 MB), both in `apps/web/public/explore/` for the free app and on the media host for Riff Online, the prompt, the model (its provider and model id, which screens name through `modelLabel`, so the online service shows no provider), settings and cost it was made with, and how Try this opens its tool (`try`).
4. Make sure the `guide` topic and section exist in `apps/web/src/help/guide.ts`, and that the guide describes the controls the user actually sees.
5. Write in plain, short sentences. No dates, plans or names of people.

## Test to copy

Add a case to `packages/core/src/tools/catalog.test.ts` if the entry has a rule of its own (for example a feature that must stay inside one tool). The existing "every route-owning flow has one entry and owners are unique" test is the pattern.

## Final check

```sh
npx vitest run packages/core/src/tools apps/web/src/help
npm run check
```

Then open Explore in `npm run dev` and check the new card and its page at 390 and 1440 pixels wide.
