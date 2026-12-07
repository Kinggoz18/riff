import { cookies } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { SESSION_COOKIE } from "@riff/core";
import { deployment } from "@/brand";
import { readAccountSettings } from "@/composition";
import { SettingsAccount } from "@/ui/settings-account";

export const dynamic = "force-dynamic";

/** Only where people sign in; the free app has no account. */
export default async function SettingsAccountPage() {
  if (deployment.identity !== "accounts") notFound();
  const account = await readAccountSettings((await cookies()).get(SESSION_COOKIE)?.value ?? null);
  if (!account) redirect("/sign-in?next=/settings/account");
  return <SettingsAccount account={account} />;
}
