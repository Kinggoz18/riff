import { basename } from "node:path";
import { RiffError } from "@riff/core";

/** How an ffmpeg run ended: its exit code, or the signal that stopped it, and the end of what it said. */
export type FfmpegEnd = { code?: number | null; signal?: NodeJS.Signals | null; said?: string };

/** Why a video step failed, for the log: "killed SIGKILL" is a server short of memory, anything else is ffmpeg's own last line. File names stay, the folders they are in do not. */
export class FfmpegFailure extends Error {
  constructor(readonly end: FfmpegEnd) {
    const line = (end.said ?? "").trim().split("\n").at(-1)?.trim() ?? "";
    super(end.signal ? `killed ${end.signal}` : `exit ${end.code ?? "none"}${line ? `: ${line.replace(/(?:\/[^\s/:'"]+)+/g, (path) => basename(path)).slice(0, 200)}` : ""}`);
    this.name = "FfmpegFailure";
  }
}

/**
 * A step that makes a video did not finish. It is never the fault of a shot, and making a shot again would not help and costs
 * credit, so the words send nobody there. What ffmpeg said goes to the log and not to the person.
 */
export function videoFailed(end?: FfmpegEnd): RiffError {
  return new RiffError("internal", "The video could not be finished.", "Your clips are fine. Try again in a minute.", end ? { cause: new FfmpegFailure(end) } : {});
}

/** The log's word for a failure that came from ffmpeg, or null. */
export function ffmpegReason(error: unknown): string | null {
  const cause = error instanceof Error ? error.cause : null;
  return cause instanceof FfmpegFailure ? cause.message : null;
}
