"use client";

import { useEffect, useState, type CSSProperties } from "react";
import { RIFF_DARK, RIFF_LIGHT, type Appearance, type Theme } from "@riff/core";
import { getJson, sendJson } from "@/settings/api";
import { ErrorLine } from "./fields";

type Answer = { appearance: Appearance | null; custom: string | null };

const LOOKS: Array<{ id: Appearance; label: string; detail: string }> = [
  { id: "system", label: "System", detail: "Matches your device, and changes when it does." },
  { id: "light", label: "Light", detail: "Always light." },
  { id: "dark", label: "Dark", detail: "Always dark." },
];

/** Applies a theme without a reload: the head carries its CSS, and the root says which theme is on. */
export function applyTheme(theme: { id: string; css: string }) {
  const style = document.getElementById("riff-theme");
  if (style) style.textContent = theme.css;
  document.documentElement.dataset.theme = theme.id;
}

/** System, Light or Dark, each with a small picture of Create in that look. Choosing applies at once; there is no Save. */
export function SettingsAppearance() {
  const [answer, setAnswer] = useState<Answer | null>(null);
  const [error, setError] = useState<{ message: string; hint: string } | null>(null);

  useEffect(() => {
    void getJson<Answer>("/api/appearance").then((got) => (got.ok ? setAnswer(got.data) : setError({ message: got.message, hint: got.hint })));
  }, []);

  async function choose(look: Appearance) {
    if (!answer || answer.appearance === look) return;
    const before = answer;
    setAnswer({ ...answer, appearance: look, custom: null });
    setError(null);
    const got = await sendJson<{ id: string; css: string }>("/api/appearance", "PUT", { appearance: look });
    if (!got.ok) { setAnswer(before); setError({ message: got.message, hint: got.hint }); return; }
    applyTheme(got.data);
  }

  // The same rows as Quality: a radio, the choice and one plain line, with a small picture of the look at the end.
  if (!answer) return error ? <ErrorLine message={error.message} hint={error.hint} /> : (
    <div className="flex flex-col gap-4" aria-hidden="true">{LOOKS.map((look) => <div key={look.id} className="skeleton h-11 w-full" />)}</div>
  );
  return (
    <div className="flex flex-col gap-6" data-settings-view="appearance">
      <div className="settings-quality-switches" role="radiogroup" aria-label="Appearance">
        {LOOKS.map((look) => (
          <label key={look.id} className="settings-switch" data-look={look.id}>
            <input type="radio" name="appearance" value={look.id} checked={answer.appearance === look.id} onChange={() => void choose(look.id)} />
            <span className="min-w-0 flex-1"><span className="label text-xs">{look.label}</span><span className="block text-xs text-muted">{look.detail}</span></span>
            <LookPicture look={look.id} />
          </label>
        ))}
      </div>
      {answer.custom ? <p className="text-xs text-muted" data-appearance-custom="">Your theme {answer.custom} is on. Pick one of these to use Riff&apos;s own.</p> : null}
      {error ? <ErrorLine message={error.message} hint={error.hint} /> : null}
    </div>
  );
}

/** The theme's own colours on the picture, so it shows that look whatever look the page is in now. */
function tokens(theme: Theme): CSSProperties {
  const t = theme.tokens;
  return { "--look-bg": t["--bg"], "--look-surface": t["--surface"], "--look-raised": t["--surface-2"], "--look-pane": t["--surface-3"], "--look-edge": t["--hairline"], "--look-text": t["--text"], "--look-muted": t["--muted"], "--look-hot": t["--hot"] } as CSSProperties;
}

/** A small Create screen: the top bar, the rail, a picture on the stage and the prompt box with its pink button. */
function Screen({ theme }: { theme: Theme }) {
  return (
    <span className="look-screen" style={tokens(theme)}>
      <span className="look-bar"><i className="look-brand" /></span>
      <span className="look-body">
        <span className="look-rail"><i /><i /><i /><i /></span>
        <span className="look-stage">
          <i className="look-picture" />
          <span className="look-dock"><i className="look-line" /><i className="look-go" /></span>
        </span>
      </span>
    </span>
  );
}

function LookPicture({ look }: { look: Appearance }) {
  if (look === "system") {
    return (
      <span className="look-frame" aria-hidden="true">
        <Screen theme={RIFF_LIGHT} />
        <span className="look-half"><Screen theme={RIFF_DARK} /></span>
      </span>
    );
  }
  return <span className="look-frame" aria-hidden="true"><Screen theme={look === "light" ? RIFF_LIGHT : RIFF_DARK} /></span>;
}
