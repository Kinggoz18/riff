"use client";

import { useState } from "react";
import { deployment } from "@/brand";
import { ConfirmDialog } from "./dialog";
import { ErrorLine } from "./fields";

/** Where the record is kept, in plain words: this computer in the free app, the person's own account where people sign in. */
const KEPT = deployment.identity === "accounts"
  ? "Riff keeps a private list of which takes you kept, used and reshot, so it can tune your suggestions. It is kept with your account, shapes only your own suggestions, and goes when you delete the account."
  : "Riff keeps a private list of which takes you kept, used and reshot, so it can tune its suggestions. It never leaves this computer.";

type State = "idle" | "confirm" | "working" | "done" | "error";

/**
 * Clears the person's record of which takes they kept, used and reshot. In the free app it sits under Advanced; where people
 * sign in it is a section of Account, alike its siblings there.
 */
export function ForgetLearned({ layout }: { layout: "advanced" | "account" }) {
  const [state, setState] = useState<State>("idle");
  const [removed, setRemoved] = useState(0);
  async function forget() {
    setState("working");
    try {
      const res = await fetch("/api/harness/verdicts", { method: "DELETE" });
      const body = (await res.json().catch(() => ({}))) as { removed?: number };
      if (!res.ok) { setState("error"); return; }
      setRemoved(body.removed ?? 0);
      setState("done");
    } catch { setState("error"); }
  }
  const outcome = <>
    {state === "done" ? <p className="text-sm" role="status">{removed === 0 ? "Nothing to forget." : `Forgot ${removed} ${removed === 1 ? "entry" : "entries"}.`}</p> : null}
    {state === "error" && layout === "advanced" ? <p className="text-sm" role="alert">That could not be cleared. Try again.</p> : null}
  </>;
  if (layout === "account") {
    return (
      <section className="settings-page-section" aria-labelledby="account-learned" data-forget-learned>
        <h2 id="account-learned" className="label text-xs text-muted">What Riff learned</h2>
        <p className="settings-page-note text-xs text-muted">{KEPT}</p>
        <button type="button" className="btn-quiet settings-page-lone min-h-11" disabled={state === "working"} onClick={() => setState("confirm")}>Forget what Riff learned</button>
        {outcome}
        {state === "error" ? <ErrorLine message="That could not be cleared." hint="Try again." /> : null}
        {state === "confirm" || state === "working" ? (
          <ConfirmDialog title="Forget what Riff learned?" action="Forget" tone="danger" busy={state === "working"} onCancel={() => setState("idle")} onConfirm={() => void forget()}>
            <p>Your suggestions start fresh. This cannot be undone.</p>
          </ConfirmDialog>
        ) : null}
      </section>
    );
  }
  return (
    <div className="grid gap-2 border-t border-hairline pt-4" data-forget-learned>
      <p className="label text-xs text-muted">What Riff learned</p>
      <p className="text-sm text-muted">{KEPT}</p>
      {state === "confirm" ? (
        <div className="flex flex-wrap items-center gap-3" role="group" aria-label="Forget what Riff learned">
          <p className="text-sm">Forget it all? This cannot be undone.</p>
          <button type="button" className="btn-outline cut-sm min-h-11 px-4 text-sm" onClick={() => void forget()}>Forget</button>
          <button type="button" className="min-h-11 px-3 text-sm text-muted" onClick={() => setState("idle")}>Cancel</button>
        </div>
      ) : (
        <button type="button" className="btn-outline cut-sm min-h-11 w-fit px-4 text-sm" disabled={state === "working"} onClick={() => setState("confirm")}>Forget what Riff learned</button>
      )}
      {outcome}
    </div>
  );
}
