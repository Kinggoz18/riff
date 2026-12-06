import { Suspense } from "react";
import { SettingsPlan } from "@/ui/settings-plan";

export const dynamic = "force-dynamic";

export default function SettingsPlanPage() {
  return (
    <Suspense>
      <SettingsPlan />
    </Suspense>
  );
}
