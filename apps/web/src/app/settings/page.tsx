import { redirect } from "next/navigation";
import { SHOWN_SETTINGS_SECTIONS } from "@/settings/sections";

export const dynamic = "force-dynamic";

export default function SettingsPage() {
  redirect(SHOWN_SETTINGS_SECTIONS[0]?.href ?? "/settings/keys");
}
