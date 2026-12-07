import { SettingsEmail } from "@/ui/settings-email";

export const dynamic = "force-dynamic";

/** Served only where the build has engagement; the proxy answers 404 for it in the free app. */
export default function SettingsEmailPage() {
  return <SettingsEmail />;
}
