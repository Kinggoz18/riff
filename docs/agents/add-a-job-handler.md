# Add a job handler

A job is durable work the worker runs off the request path: a video, a still, a trim, a stitch. Jobs survive restarts, carry idempotency keys and record their costs in one ledger.

## Files

| What | File |
| --- | --- |
| Job kinds | `packages/core/src/types.ts` (`JobKind`) |
| Payload: type, check and idempotency key | `packages/core/src/jobs/<kind>.ts`, exported from `packages/core/src/index.ts` |
| Progress words | `packages/core/src/jobs/progress.ts` |
| Handler | `packages/local/src/worker/handlers/<kind>.ts` |
| Handler type and registry | `packages/local/src/worker/registry.ts` (`JobHandler`, `register`) |
| Kinds that run one at a time | `packages/local/src/worker/constants.ts` (`EXCLUSIVE_KINDS`) |
| Wiring | `packages/local/src/runtime.ts`, where every handler is registered |
| Paid calls | `packages/core/src/paid/run.ts` (`runPaid`) |
| Starting the job from the app | an API function in `packages/local/src/jobs/`, exposed through `apps/web/src/composition.ts` |
| Queue contract | `packages/core/src/contracts/job-queue.contract.ts` |

The trim job is a small, complete example: `packages/core/src/jobs/trim.ts`, `packages/local/src/worker/handlers/trim.ts`, and its registration in `packages/local/src/runtime.ts`.

## Steps

1. Add the kind to `JobKind` in `packages/core/src/types.ts`.
2. Write the payload module in `packages/core/src/jobs/<kind>.ts`: a payload type, an `assert<Kind>Payload` that checks untrusted input and throws `RiffError` with a plain message and hint, and an idempotency key. Export them from `packages/core/src/index.ts`. Core has no Node, database or UI imports; lint enforces this.
3. Add a progress line for the kind in `packages/core/src/jobs/progress.ts`.
4. Write the handler in `packages/local/src/worker/handlers/<kind>.ts` as `create<Kind>Handler(getDeps)` returning a `JobHandler`:
   - Check the payload and that the job's owner owns every asset it touches.
   - Work in the job's temporary folder and remove it at the end.
   - Call `ctx.heartbeat()` during long work and stop when it reports a cancel request or the signal aborts.
   - Make every model call through `runPaid`, so it is priced and held first, a restart collects a saved prediction, and the cost enters the ledger.
   - Run ffmpeg and other tools with argument arrays, never a shell string.
5. Register it in `packages/local/src/runtime.ts` with `register("<kind>", create<Kind>Handler(...))`. If it must not run beside other heavy work, add it to `EXCLUSIVE_KINDS`.
6. Add the API function that enqueues it, with its idempotency key, and expose it through `apps/web/src/composition.ts`. Components never import `@riff/local` directly.

## Tests to copy

- Payload: `packages/core/src/jobs/trim.test.ts`.
- Handler: `packages/local/src/worker/handlers/trim.test.ts`. It opens a local runtime on a temporary data folder, enqueues a job and checks the result. Tests always use the fake provider.
- A handler that makes model calls: one of the `video` or `image` handler tests in the same folder, for how costs, retries and restarts are checked.

## Final check

```sh
npx vitest run packages/core/src/jobs packages/local/src/worker
npm run check
```

If the job has a screen, run the browser spec that covers it.
