# Add a catalog entry

The catalog lists every tool and feature. Explore, the feature pages, the Guide's links and the "how it works" steps all read it, so there is one definition of each.

## Files

| What | File |
| --- | --- |
| The catalog | `packages/core/src/tools/catalog.ts` (`CATALOG`, `TOOL_STATUSES`, `FLOW_OWNERS`) |
| Catalog tests | `packages/core/src/tools/catalog.test.ts` |
| Pictures | `apps/web/public/art/tools/<id>.webp`, or an entry in the `toolThumbSrc` map in `catalog.ts` that reuses a tool's picture |
| Picture test | `apps/web/src/help/guide-index.test.ts` fails on any catalog entry whose picture is missing |
| Guide topic | `apps/web/src/help/guide.ts`. The entry's `guide` field names a topic and section, for example `library#preview`. |

## Steps

1. Add the entry to `CATALOG`, next to its neighbours.
   - `kind`: `"tool"` (owns a route) or `"feature"` (used inside tools).
   - `id`, `name`, `what` (one plain sentence), `goodFor`, `owner`, `href`.
   - `how`: exactly three short steps.
   - `examples`, `guide`, `status` (one of `TOOL_STATUSES`).
   - A tool lists its `features`; a feature lists the tools it is `usedIn`.
2. A tool that owns a route also needs its owner in `FLOW_OWNERS`. Owners are unique: the catalog test fails if one is missing or shared.
3. Give it a picture: add `apps/web/public/art/tools/<id>.webp` (small, under 1 MB), or map the id to an existing tool's picture in `toolThumbSrc`.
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
