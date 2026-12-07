import { Suspense } from "react";
import { SettingsConnect } from "@/ui/settings-connect";

export const dynamic = "force-dynamic";

/** Served only where AI apps reach Riff over HTTP (the online service); the free app has Connect apps in Extensions. */
export default function SettingsConnectPage() {
  return (
    <Suspense>
      <SettingsConnect />
    </Suspense>
  );
}
