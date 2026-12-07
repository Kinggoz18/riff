"use client";

import { useEffect, useState } from "react";
import type { EmailChoices } from "@riff/core";
import { getJson, sendJson } from "@/settings/api";
import { ErrorLine } from "./fields";

/**
 * Which emails the person gets, beyond the ones that run their account. Each switch saves when it changes. Tips are on
 * until turned off; news and offers stay off until turned on. Neither goes to an address that is not confirmed.
 */
export function SettingsEmail() {
  const [choices, setChoices] = useState<EmailChoices | null>(null);
  const [problem, setProblem] = useState<{ message: string; hint: string } | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    void getJson<EmailChoices>("/api/engagement/email").then((got) => {
      if (got.ok) setChoices(got.data);
      else setProblem({ message: got.message, hint: got.hint });
    });
  }, []);

  const change = async (patch: { product?: boolean; marketing?: boolean }) => {
    if (!choices) return;
    const before = choices;
    setChoices({ ...choices, ...patch });
    setSaving(true);
    setProblem(null);
    const res = await sendJson<EmailChoices>("/api/engagement/email", "POST", patch);
    setSaving(false);
    if (res.ok) setChoices(res.data);
    else {
      setChoices(before);
      setProblem({ message: res.message, hint: res.hint });
    }
  };

  if (!choices) {
    return problem ? <ErrorLine message={problem.message} hint={problem.hint} /> : <div className="flex flex-col gap-4"><div className="skeleton h-11 w-full" /><div className="skeleton h-11 w-full" /></div>;
  }
  return (
    <div className="grid gap-6" data-settings-email="">
      <div className="grid gap-2">
        <label className="settings-switch">
          <input type="checkbox" role="switch" checked={choices.product} disabled={saving} onChange={(e) => void change({ product: e.target.checked })} />
          <span className="grid gap-1">
            <span className="label">Tips to get started</span>
            <span className="text-sm text-muted">A few short emails to help you make your first pictures and videos.</span>
          </span>
        </label>
        <label className="settings-switch">
          <input type="checkbox" role="switch" checked={choices.marketing} disabled={saving} onChange={(e) => void change({ marketing: e.target.checked })} />
          <span className="grid gap-1">
            <span className="label">News and offers</span>
            <span className="text-sm text-muted">New tools and the odd offer. Off until you turn it on.</span>
          </span>
        </label>
      </div>
      <p className="text-sm text-muted">{choices.verified ? "Sign-in codes, receipts and account notices always arrive." : "Confirm your email to get these. Sign-in codes, receipts and account notices always arrive."}</p>
      {problem ? <ErrorLine message={problem.message} hint={problem.hint} /> : null}
    </div>
  );
}
