# Add a model to a role

Use this when a provider's model should fill a role (image, image edit, video preview, video final, upscale, speech, and so on) at a quality tier.

## Before you start

- There is an accepted model request issue.
- You have the model's public page and its input schema. Riff reads limits (prompt length, seconds, reference pictures, sizes) from the schema. Never type a limit into code.

## Files

| Step | File |
| --- | --- |
| Roles and their labels | `packages/core/src/provider/roles.ts` (`MODEL_ROLES`). Only touch this to add a new role. |
| Pin the model | `packages/core/src/provider/presets.json`: one row with `role`, `provider`, `tier` (`low`, `medium`, `high`), `id`, `version` and `name`. Each role has exactly one `"default": true` row, on the Medium tier. |
| Preset rules | `packages/core/src/provider/presets.ts` (`presetCoverageErrors`, `presetFor`) |
| Schema reading | `packages/core/src/provider/schema.ts` (`capabilitiesFromSchema`) |
| Fal schemas (no key, no paid call) | Run `node scripts/fal-model-schemas.mjs <owner/name>`. It updates `packages/core/src/provider/fal/schema-snapshot.json`. |
| Replicate prices and schemas (no key, no paid call) | Run `node scripts/replicate-model-pages.mjs <owner/name>`. It updates `packages/core/src/provider/replicate/page-rates.ts`. |
| What the providers have added (no key, no paid call) | Run `node scripts/new-models.mjs`. It lists the models that are new since the last look. |
| One model over several endpoints | `packages/core/src/provider/task-endpoints.ts`: a model Fal splits into words, a start picture and reference pictures is one pin, and each clip goes to the endpoint for what it holds. |
| Recorded schema for tests | `packages/core/src/provider/fixtures/image-pins/` or `packages/core/src/provider/fixtures/video-pins/`, named `<owner>__<name>.json` |
| Fake provider | `packages/core/src/provider/fake/catalog.ts` (`schemaForPin`) gives the fake provider a schema for every pin. |
| Prompt fallbacks | `packages/core/src/jobs/limits.ts`. Only used when the schema and the model's notes list nothing. |

## Steps

1. Add the pin to `presets.json`.
2. Record the model's schema: refresh the Fal snapshot or the Replicate page rates with the scripts above, and save the input schema as a fixture under `fixtures/image-pins/` or `fixtures/video-pins/`.
3. Add a schema test. Copy the pattern in `packages/core/src/provider/image-pins.caps.test.ts` (image models) or `packages/core/src/provider/video-limits.test.ts` (video models): load the fixture, run `capabilitiesFromSchema`, and assert what the role needs (references accepted, prompt length, durations).
4. If the fake provider needs a special schema for this model, extend `schemaForPin` in `fake/catalog.ts`.
5. Run `npx vitest run packages/core/src/provider` and fix what fails. `presets.test.ts` checks coverage (`presetCoverageErrors`): every role keeps a Low, Medium and High pin on each bundled provider, and exactly one default, on Medium.
6. Check limits on both paths: what the planner gives a shot (`shotPromptRoom` in `packages/core/src/planner/room.ts`) and what is sent. Both must follow the new model's schema with no new constant.

## Final check

```sh
npm run check
```

A pull request that adds a model without a schema test is not accepted.
