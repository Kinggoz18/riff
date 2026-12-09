# Architecture

Riff is an npm-workspaces TypeScript monorepo.

```
apps/web          Next.js App Router + Tailwind. Talks to the interfaces only, through src/composition.ts.
packages/core     Domain types and interfaces. No database, queue, storage or framework imports (enforced by lint).
packages/local    Implementations of the core interfaces for a single computer.
scripts           Hygiene checks.
```

## Interfaces

Each interface lives in `packages/core/src` with its contract written as a doc comment. `packages/core/src/contracts` has a test suite per interface; every implementation runs it with its own factory.

| Interface | Role |
| --- | --- |
| `Repository` | Users, projects, shots, assets and references. Lists are pages. Shot indexes stay dense. |
| `JobQueue` | Durable jobs (video, image, plan, qa, tag, trim, stitch, export, recast, storage migration) with leases, retries and idempotency keys. |
| `Storage` | Streamed bytes for clips, frames and images, a connection self-test, and `presignGet` for a fetchable link. |
| `Identity` | Who is acting. In the free app, one fixed local user; where people sign in (`deployment.identity` is `accounts`), the person whose session sent the request. |
| `UsageMeter` | Records the cost of each model call and reports totals. |
| `AccountService` | Sign-in by email code or Google (OpenID Connect with PKCE), optional password and second step, sessions. Only a build where people sign in has one. |
| Smaller stores (`packages/core/src/stores.ts`) | `CallLedger` (call holds), `AgentLog`, `Gates`, `QaScores`, `AssetTags`, `SavedVoices`, `Recipes`, `ExtensionData`, `Preferences` (each person's open project and theme), plus `Secrets` and `SettingsBackend`. Their contract suites are in `contracts/stores.contract.ts`. |

Failures cross an interface as `RiffError` (`code`, `message`, `hint`). `message` says what failed and `hint` says what to do next. Lists use `Page`: a limit of 1 to 200 (default 50) and an opaque cursor. Walking every page returns each record once.

`Capabilities` tells the UI which optional panels to render. Panels that are not listed are not shown.

## Composition

`apps/web/src/composition.ts` is the only file that picks implementations. UI code imports from it and never from `packages/local` directly.

The stores come from one module, `@riff/local/services`: its `openServices()` opens the free app's SQLite database, files and worker (`openLocal`). `openLocal` builds the SQLite stores and hands them to `openRuntime`, which registers the job handlers and, in the process that runs jobs, starts the worker. A build may put another module with the same `openServices` in its place by naming it in `RIFF_SERVICES_MODULE` when it builds (`apps/web/next.config.ts`); that module passes its own stores to the same `openRuntime`. The steps, their order and the screens stay the same.

What differs between the free app and the online service is the deployment record (`packages/core/src/deployment.ts`):

| Field | Free app | Online service |
| --- | --- | --- |
| `identity` | `single`: no sign-in | `accounts`: every page and API route needs a session, except the sign-in page and the account API |
| `secrets` | `saved`: keys saved in Settings, encrypted | `environment`: keys come from the server; nothing is saved through the app |
| `settings` | `person`: Settings changes them | `service`: the shared settings are refused to everyone's requests |
| `worker` | `in-process`: the web server runs jobs | `separate`: a worker process runs jobs |

The sign-in page (`/sign-in`) and the account API (`/api/account/*`) answer 404 where nobody signs in, like a hidden tool. Where people sign in, the proxy sends a signed-out page to sign-in and answers 401 to a signed-out API call, and a request that changes something with a session cookie must say where it came from (Origin or `Sec-Fetch-Site`).

## Design tokens

Colors and fonts are CSS variables in `apps/web/src/app/globals.css`, mapped to Tailwind theme names (`bg-surface`, `text-muted`, `font-label`, and so on). Fonts are bundled in `apps/web/public/fonts` (SIL Open Font License). Art lives in `apps/web/public/art`, listed in `manifest.json`.

## Tools and worker paths

Generate owns video, stills and style mode. Avatars reuse the image handler for views. Planner owns shot lists, storyboard sheets and last-frame chaining. Stitch and export preserve sound; Editor owns trim, mark-up and comparison; photos on its timeline are made into video at export (`stillToClip`), and text is drawn as shapes from the bundled letter outlines (`packages/local/assets/fonts`, `text-image.ts`), so exports match the preview on any machine. Recast uses the same queue, artifact store, paid-call wrapper and draft-to-HD gate.

Calls use the provider selected for their model role. Visual inputs (refs, packs, avatars, frames, QA) pick a connected model whose schema accepts those stills. Live adapters submit on the ordinary endpoint. A role with no face-capable model stops before HTTP and names the role. The fake provider tags those requests with a distinct prediction id. Masked Describe frames retain their vision path.

Every successful fake prediction reports a cost. Usage records the reported amount and the listed-rate estimate separately. Call caps count call and retry units; saved predictions retain their call record across restarts.

## Extension points

Add domain behavior behind the core interfaces, then implement I/O in the local package and wire it through composition. Provider schema readers determine supported input fields. Model calls use `runPaid`; handlers stream outputs into the artifact store and register on the existing worker.

Providers are extensions: a manifest (`riff-extension.json`) under the data folder's `extensions/`, registered through `registerProvider`. Replicate and Fal are bundled modules. `builtin:local` (`packages/core/src/provider/local/adapter.ts`) is a provider with no code of its own: its manifest lists models at an address on this computer, each described with the same input field names the schema readers use, so roles, limits and prices follow from it like any provider's. Any other `main` runs in a confined process and answers the provider contract over stdin and stdout. Tools from other apps are MCP servers listed in `extensions.json`, and `scripts/mcp.mjs` serves this app's own tools to other apps.

The typed catalog owns tool and feature pages. Guide topics describe their controls. The separate static showcase reads the catalog, guide and shared install commands from this checkout, so there is one definition of each.

## Automatic video pieces

Video jobs freeze a compatible model and reference snapshot before paid work. Pre-job estimates are listed-rate math plus cheap asset metadata such as duration and size. Whole-clip person tracks, character bindings and the balanced piece plan run in the worker after Let it rip. Source and output bounds come from the model schema. Identity binding uses local face boxes and embeddings on sampled face crops against the cast photos, ranked by on-screen time. Pieces cut evenly at scene changes. Each piece uses the frozen person order, prompt, seed and style, and must pass local identity checks before the next paid call.

The existing job checkpoint stores each paid request, result, identity check and billing origin. Person analysis is cached by source hash. Resume collects uncertain accepted requests; explicit redo preserves checked pieces and replaces only rejected work. Dense observations stay in verified local manifests. Stitch joins only planned overlaps, holds picture gaps up to half a second and restores original source audio. No extra job kind or screen is required.
