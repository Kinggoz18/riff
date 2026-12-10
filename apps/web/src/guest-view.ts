import { cookies } from "next/headers";
import { BOT_PASS_COOKIE, guestPage } from "@riff/core";
import { deployment } from "@/brand";
import { accountOptions, readSignedIn } from "@/composition";
import type { GuestOptions } from "@/ui/guest";

/**
 * For a page guests may look around (`deployment.guests`): the sign-in card's options when nobody is signed in, or null for
 * a signed-in person and everywhere else, which then draw the page as before.
 */
export async function guestOptions(pathname: string): Promise<GuestOptions | null> {
  if (!guestPage(deployment, pathname) || (await readSignedIn())) return null;
  const { google, botCheck, freeAppUrl, news } = await accountOptions((await cookies()).get(BOT_PASS_COOKIE)?.value ?? null);
  return { google, botCheck, freeAppUrl, news };
}
