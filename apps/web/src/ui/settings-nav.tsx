"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useState } from "react";
import { SHOWN_SETTINGS_SECTIONS, settingsSectionFromPath } from "@/settings/sections";
import { ConfirmDialog } from "./dialog";
import { Select } from "./select";
import { discardSettingsEdits, settingsHaveUnsavedEdits } from "./settings-state";

/** Moving to another section with edits not saved asks first, so a stray click never drops them. */
function useLeaveGuard() {
  const router = useRouter();
  const [leaving, setLeaving] = useState<string | null>(null);
  const go = (href: string) => { if (settingsHaveUnsavedEdits()) { setLeaving(href); return false; } router.push(href); return true; };
  const prompt = leaving ? (
    <ConfirmDialog title="Leave without saving?" action="Leave" tone="danger" onCancel={() => setLeaving(null)} onConfirm={() => { const href = leaving; setLeaving(null); discardSettingsEdits(); router.push(href); }}>
      <p>Your changes in this section are not saved.</p>
    </ConfirmDialog>
  ) : null;
  return { go, prompt };
}

export function SettingsNav() {
  const current = settingsSectionFromPath(usePathname() ?? "/settings/keys");
  const { go, prompt } = useLeaveGuard();
  return (
    <nav className="settings-sections" aria-label="Settings">
      {SHOWN_SETTINGS_SECTIONS.map(section => (
        <Link key={section.id} prefetch={false} href={section.href} aria-current={current === section.id ? "page" : undefined} onClick={event => { if (settingsHaveUnsavedEdits()) { event.preventDefault(); go(section.href); } }}>
          {section.label}
        </Link>
      ))}
      {prompt}
    </nav>
  );
}

export function SettingsSectionPicker() {
  const current = settingsSectionFromPath(usePathname() ?? "/settings/keys");
  const { go, prompt } = useLeaveGuard();
  return (
    <div className="settings-sections-mobile">
      <Select
        id="settings-section"
        ariaLabel="Settings section"
        value={current}
        options={SHOWN_SETTINGS_SECTIONS.map(section => ({ value: section.id, label: section.label }))}
        onChange={id => {
          const section = SHOWN_SETTINGS_SECTIONS.find(candidate => candidate.id === id);
          if (section) go(section.href);
        }}
      />
      {prompt}
    </div>
  );
}
