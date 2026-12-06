# Recipes for agents

Short, step-by-step recipes for common changes. Each names the files to touch, the test to copy and the final check. Read [AGENTS.md](../../AGENTS.md) first: its standing rules (one pipeline, limits follow the model, security) apply to every recipe.

- [Add a model to a role](add-a-model-to-a-role.md)
- [Add a catalog entry](add-a-catalog-entry.md)
- [Add a job handler](add-a-job-handler.md)

Every recipe ends the same way: `npm run check` passes, and the browser specs for any screen you changed pass.
