import { oauthPending } from "@/composition";
import { OAuthConsent } from "@/ui/oauth-consent";

export const dynamic = "force-dynamic";
export const metadata = { title: "Allow an app · Riff" };

/**
 * Where an AI app sends the person to let it use Riff (OAuth's authorization endpoint). The proxy sends anyone signed out
 * to sign-in first and back here after. The free app answers 404.
 */
export default async function AuthorizePage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const raw = await searchParams;
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(raw)) if (typeof value === "string") query.set(key, value);
  const checked = await oauthPending(query);
  return <OAuthConsent checked={checked} />;
}
