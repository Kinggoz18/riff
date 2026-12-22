import { missingKeyLine } from "@riff/core";
import { deployment } from "@/brand";

/**
 * Why a step cannot run when its model has no key. Where people bring their own keys, which one to add and where; where the
 * service holds them, only that the model can't run now, since there is no key for the person to add.
 */
export function keyLine(words: string): string {
  return deployment.secrets === "saved" ? words : missingKeyLine(deployment, "fal").message;
}
