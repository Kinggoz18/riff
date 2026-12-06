import { Suspense } from "react";
import { WelcomeFrame } from "@/ui/welcome-frame";
import { OnboardingForm, SetupLoading } from "@/ui/onboarding-form";

export const dynamic = "force-dynamic";

export default function OnboardingPage() {
  return (
    <Suspense
      fallback={<WelcomeFrame label="Setup"><SetupLoading /></WelcomeFrame>}
    >
      <OnboardingForm />
    </Suspense>
  );
}
