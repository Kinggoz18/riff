/**
 * What a work's Details line says. Apart from the works themselves because it names models through the provider presets,
 * which the catalog and the browser tests that read it have no need to load.
 */

import type { Deployment } from "../deployment.js";
import { formatPrice } from "../money.js";
import { modelLabel } from "../provider/model-label.js";
import { madeLabel, type Work } from "./works.js";

/**
 * The facts behind the closed Details line, in reading order; a missing fact is left out. The model is named as every
 * screen names one (`modelLabel`), with its provider only where the deployment shows provider names.
 */
export function workFacts(work: Work, madeWith: string, deployment: Pick<Deployment, "providerNames">): Array<[string, string]> {
  const facts: Array<[string, string]> = [["Made with", madeWith], ["Model", work.model ? modelLabel(deployment, work.model) : "Test data"]];
  if (work.settings.length) facts.push(["Settings", work.settings.join(" · ")]);
  if (work.costUsd !== undefined) facts.push(["Cost", formatPrice(Math.round(work.costUsd * 1_000_000))]);
  if (work.made) facts.push(["Made in Riff", madeLabel(work.made)]);
  return facts;
}
