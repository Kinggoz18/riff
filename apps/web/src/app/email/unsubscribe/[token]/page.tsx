import { WelcomeFrame } from "@/ui/welcome-frame";
import { UnsubscribeButton } from "@/ui/engagement/unsubscribe-button";

export const dynamic = "force-dynamic";
export const metadata = { title: "Unsubscribe · Riff", robots: { index: false } };

/**
 * Where an email's Unsubscribe link lands. Opening it changes nothing, so a link checker can't unsubscribe anyone; the
 * one button does. No sign-in: the token in the link says whose email and which kind.
 */
export default async function UnsubscribePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  return (
    <WelcomeFrame label="Unsubscribe">
      <UnsubscribeButton token={/^[A-Za-z0-9_-]{20,80}$/.test(token) ? token : null} />
    </WelcomeFrame>
  );
}
