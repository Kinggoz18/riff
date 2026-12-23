import type { Job } from "@riff/core";

/** Thrown instead of paying again when the same inputs already produced a take and the person has not asked for a new one. */
export class SameInputsError extends Error {
  constructor(readonly job: Job) {
    super("These inputs already produced a take.");
  }
}
