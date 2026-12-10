import { cookies } from "next/headers";
import { Suspense } from "react";
import { BOT_PASS_COOKIE } from "@riff/core";
import { accountOptions } from "@/composition";
import { WelcomeFrame } from "@/ui/welcome-frame";
import { SignInForm } from "@/ui/sign-in-form";

export const dynamic = "force-dynamic";
export const metadata = { title: "Sign in · Riff" };

/** Served only where people sign in; the proxy answers 404 for it in the free app. */
export default async function SignInPage() {
  const { google, botCheck, freeAppUrl, news } = await accountOptions((await cookies()).get(BOT_PASS_COOKIE)?.value ?? null);
  return (
    <Suspense fallback={<WelcomeFrame label="Sign in"><div className="skeleton h-11 w-full" /></WelcomeFrame>}>
      <SignInForm google={google} botCheck={botCheck} freeAppUrl={freeAppUrl} news={news} />
    </Suspense>
  );
}
