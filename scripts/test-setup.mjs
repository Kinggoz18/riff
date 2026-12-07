// Vitest runs this once before the tests: they use ffmpeg, which npm no longer downloads at install time (see .npmrc).
import { finishInstall } from "./lib.mjs";

export default function setup() {
  finishInstall();
}
