import { pagePublic } from "@riff/core";
import { redirect } from "next/navigation";
import { deployment } from "@/brand";
import { readSettingsSnapshot, readSignedIn } from "@/composition";

/**
 * Explore and its pages wait for setup like every page, unless this deployment lets anyone open them (`publicPages`). On a
 * public page, `visitor` says nobody is signed in, so the shell leaves out what belongs to a signed-in person.
 */
export async function exploreGate(pathname: string): Promise<{ visitor: boolean }> {
  if (pagePublic(deployment, pathname)) return { visitor: !(await readSignedIn()) };
  let snap;
  try {
    snap = await readSettingsSnapshot();
  } catch {
    redirect("/onboarding");
  }
  if (!snap.onboarded) redirect("/onboarding");
  return { visitor: false };
}
