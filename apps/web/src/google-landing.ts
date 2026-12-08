import type { GoogleOutcome, SessionGrant } from "@riff/core";

/**
 * Where Continue with Google sends the browser once Google answers: on to where the person was going, with the session;
 * or back to the sign-in page with the reason, which the page words itself. Every way back keeps where they were going,
 * so getting in another way (an email code, a restore) still takes them there.
 */
export function googleLanding(out: GoogleOutcome): { location: string; session: SessionGrant | null } {
  const onward = (next: string | undefined) => (next && next !== "/" ? `&next=${encodeURIComponent(next)}` : "");
  if (out.status === "refused") return { location: `/sign-in?problem=google-${out.reason}${onward(out.next)}`, session: null };
  if (out.result.status === "signed-in") return { location: out.next, session: out.result.session };
  if (out.result.status === "deleted") return { location: `/sign-in?deleted=${encodeURIComponent(out.result.restoreUntil)}${onward(out.next)}`, session: null };
  return { location: `/sign-in?problem=google-failed${onward(out.next)}`, session: null };
}
