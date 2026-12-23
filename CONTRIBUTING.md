# Contributing

Thanks for wanting to help. Please read this page before you open a pull request: pull requests that skip these steps are closed with a link back here.

## How a change gets in

1. **Open an issue first.** Use a template: bug, feature idea or model request. Wait until a maintainer labels it `accepted`.
2. **Sign the CLA.** Every pull request needs a signed [Contributor License Agreement](CLA.md). It lets your work ship in Riff's paid online service as well as in this repo.
3. **Open the pull request** and link the accepted issue. Fill in the template, including the checks you ran.
4. **Review.** Only the maintainer merges. The main branch takes no direct pushes and needs one approving review from a code owner.

A pull request without an issue labelled `accepted` is closed.

## What is not accepted

- A new provider or model without a schema test.
- Style-only rewrites: formatting, renames or reshuffles with no change in behaviour.
- A step that only one kind of film needs. Riff runs every film through the same steps in the same order. What differs between kinds of film (an ad, an explainer, a music video, a short story, a drawn style) is a setting of that kind, never an extra step. See "One pipeline, suited per kind of film" in [AGENTS.md](AGENTS.md).
- A fixed limit on prompt length, seconds, pictures or shots. Limits come from the model. See "Limits follow the model" in [AGENTS.md](AGENTS.md).

## Pull requests written with AI

They are welcome. You are responsible for every line. Run the checks yourself and say so in the pull request template, along with which tool helped.

## Set up

Install Node.js 22.13 or newer, then:

```sh
npm ci
npm run dev
```

The local app replays recorded fixtures and makes no paid calls. During setup, use `fake-token` for both provider keys to exercise every default role.

## Before you push

```sh
npx playwright install chromium   # once
npm run check
npm run e2e
```

`npm run check` runs type checks, lint, unit tests, the hygiene gate and `npm audit`. `npm run e2e` runs the browser tests against a fake-provider app (port 3001 by default; set `E2E_PORT` to change it). The Git hooks run the hygiene gate on each commit and check the commit message.

Keep keys in Settings or in a local `.env` file, never in the repo. Local data and build output are ignored by Git.

## Commit messages

Use [Conventional Commits](https://www.conventionalcommits.org/): `<type>(<scope>): <summary>`, for example `fix(core): keep shot order dense`. The subject has at most 72 characters and no trailing period. No trailers, and no credit lines for tools or agents. The commit hook checks this.

## Where to change behaviour

- Domain behaviour and model schemas live in `packages/core`. An interface change includes its contract suite in `packages/core/src/contracts`.
- Database, queue, storage and media code lives in `packages/local`. Run the same contract suite against an implementation.
- `apps/web/src/composition.ts` is the only file that picks implementations. Components use that boundary.
- A worker handler uses the durable queue and the paid-call wrapper (`runPaid`), so a restart collects a saved prediction and costs enter the same ledger.
- Tool and feature descriptions live in `packages/core/src/tools/catalog.ts`. Keep the guide topics in `apps/web/src/help/guide.ts` in step with the controls.

Step-by-step recipes for common changes are in [docs/agents](docs/agents): add a model to a role, add a catalog entry, add a job handler.

## UI and documentation

Use the app's design tokens (`apps/web/src/app/globals.css`) and bundled fonts. The guide pictures in `apps/web/public/guide` show how each screen looks today. Check keyboard access, contrast and overflow at 390 and 1440 pixels wide.

`npm ci` runs no package's install script (`.npmrc`): npm would otherwise compile better-sqlite3, which ships ready binaries. What an install script did that Riff needs happens in `finishInstall` (`scripts/lib.mjs`), which setup, `npm run dev`, `npm run build` and the tests call: it downloads ffmpeg and sets the Git hooks. A new dependency that needs its install script gets a named step there.

Install commands live in `docs/install.mjs`. Run `node scripts/readme-install.mjs` after changing them, and `node scripts/readme-install.mjs --check` to find drift.

`npm run check:bundle` checks the built files. `npm run check:package` deletes the previous build, runs a clean `npm run build` without fixture flags, and checks a moved copy that can only reach its own files and temporary data.

`npm run release` makes a release from the last commit and refuses uncommitted changes. Set the version first (`npm version <number> --no-git-tag-version`) and commit it: the installers and `riff version` show it, and a number an earlier commit is tagged with is refused. It rebuilds the same clean way, then writes `release/riff.tar.gz` and `release/riff.zip` (the commit's files, from `git archive`) and `release/SHA256SUMS`. It does not publish. Attach the three files to a GitHub release: `install.sh` and `install.ps1` download them by these names from the latest release, check them against `SHA256SUMS`, and build Riff on the person's computer, so one pair of archives serves every platform. To try a release before publishing it, run an installer with `RIFF_RELEASE_DIR` set to the `release` folder and `RIFF_HOME` set to an empty folder. The `riff` command they add is `scripts/riff.mjs`.

## Security

Never report a security problem in a public issue. Follow [SECURITY.md](SECURITY.md).

## Conduct

Everyone in this project follows the [Code of Conduct](CODE_OF_CONDUCT.md).
