"use client";

import { useCallback, useState } from "react";
import { forgetProviderKeys } from "./shell/provider-pill";
import { sendJson } from "@/settings/api";
import { maskKey, type RoleLists, type ModelRoles, type DeadPin } from "@/settings/types";
import { ErrorLine, FieldLabel } from "./fields";
import { SaveBar, SettingsBody, savePatch, useSettingsSnapshot } from "./settings-state";

function SavedKeyLine({ last4 }: { last4: string }) {
  return (
    <div className="banner-ok cut-sm flex min-h-11 items-center gap-3 px-3">
      <span className="badge-volt cut-sm label px-3 py-1 text-xs">Saved</span>
      <span className="font-mono text-sm">{maskKey(last4)}</span>
    </div>
  );
}

export function SettingsKeys() {
  const { snap, setSnap, loadErr, setLoadErr } = useSettingsSnapshot();
  const [keyValue, setKeyValue] = useState("");
  const [falKeyValue, setFalKeyValue] = useState("");
  const [keyBusy, setKeyBusy] = useState(false);
  const [keyErr, setKeyErr] = useState<{ message: string; hint: string } | null>(null);
  const [falErr, setFalErr] = useState<{ message: string; hint: string } | null>(null);
  const [keyMsg, setKeyMsg] = useState<string | null>(null);
  const [falMsg, setFalMsg] = useState<string | null>(null);
  const [extraKeys, setExtraKeys] = useState<Record<string, string>>({});
  const [extraNote, setExtraNote] = useState<Record<string, { ok: boolean; message: string; hint?: string }>>({});
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);

  const replicateLast4 = snap?.secrets.replicate.last4 ?? null;
  const falLast4 = snap?.secrets.fal?.last4 ?? null;

  const installed = new Set((snap?.providers ?? []).map((row) => row.id));
  const others = (snap?.providers ?? []).filter((row) => row.id !== "replicate" && row.id !== "fal");
  const save = useCallback(() => {
    void (async () => {
      const ok = await savePatch(
        {
          ...(keyValue.trim() ? { replicateKey: keyValue.trim() } : {}),
          ...(falKeyValue.trim() ? { falKey: falKeyValue.trim() } : {}),
          ...(Object.values(extraKeys).some((v) => v.trim()) ? { providerKeys: Object.fromEntries(Object.entries(extraKeys).filter(([, v]) => v.trim())) } : {}),
        },
        setBusy,
        setSaved,
        setLoadErr,
        setSnap,
      );
      if (!ok) return;
      setKeyValue("");
      setFalKeyValue("");
      setExtraKeys({});
    })();
  }, [keyValue, falKeyValue, extraKeys, setLoadErr, setSnap]);

  async function onTestKeys() {
    const typed: string[] = [];
    if (keyValue.trim()) typed.push("replicate");
    if (falKeyValue.trim()) typed.push("fal");
    for (const row of others) if (extraKeys[row.id]?.trim()) typed.push(row.id);
    const targets: string[] =
      typed.length > 0
        ? typed
        : [
            ...(replicateLast4 ? ["replicate"] : []),
            ...(falLast4 ? ["fal"] : []),
            ...others.filter((row) => snap?.secrets[row.id]?.last4).map((row) => row.id),
          ];
    if (targets.length === 0) {
      setKeyErr({ message: "Paste a key to continue.", hint: "" });
      setKeyMsg(null);
      return;
    }
    setKeyBusy(true);
    setKeyErr(null);
    setFalErr(null);
    for (const provider of targets) {
      const isFal = provider === "fal";
      const isOther = provider !== "fal" && provider !== "replicate";
      const value = (isOther ? extraKeys[provider] ?? "" : isFal ? falKeyValue : keyValue).trim();
      const res = await sendJson<{ modelCount: number; lists: RoleLists; roles: ModelRoles; deadPins?: DeadPin[] }>(
        "/api/settings/test-key",
        "POST",
        { key: value, provider },
      );
      if (!res.ok) {
        if (isOther) {
          setExtraNote((n) => ({ ...n, [provider]: { ok: false, message: res.message, hint: res.hint } }));
        } else if (isFal) {
          setFalMsg(null);
          setFalErr({ message: res.message, hint: res.hint });
        } else {
          setKeyMsg(null);
          setKeyErr({ message: res.message, hint: res.hint });
        }
        continue;
      }
      const msg = `Connected. ${res.data.modelCount} models ready.`;
      const four = value.length <= 4 ? value : value.slice(-4);
      if (isOther) {
        setExtraNote((n) => ({ ...n, [provider]: { ok: true, message: msg } }));
        if (value) {
          setExtraKeys((k) => ({ ...k, [provider]: "" }));
          setSnap((s) => (s ? { ...s, secrets: { ...s.secrets, [provider]: { last4: four } } } : s));
        }
      } else if (isFal) {
        setFalMsg(msg);
        if (value) {
          setFalKeyValue("");
          setSnap((s) => (s ? { ...s, secrets: { ...s.secrets, fal: { last4: four } } } : s));
        }
      } else {
        setKeyMsg(msg);
        if (value) {
          setKeyValue("");
          setSnap((s) => (s ? { ...s, secrets: { ...s.secrets, replicate: { last4: four } } } : s));
        }
      }
    }
    forgetProviderKeys();
    setKeyBusy(false);
  }

  return (
    <SettingsBody snap={snap} loadErr={loadErr}>
      {snap ? (
        <>
          {installed.has("replicate") ? (
          <div className="flex flex-col gap-3">
            <div>
              <FieldLabel htmlFor="settings-key">Replicate key</FieldLabel>
              <input
                id="settings-key"
                type="password"
                autoComplete="off"
                className="field cut-sm w-full font-mono"
                value={keyValue}
                placeholder={maskKey(replicateLast4)}
                onChange={(e) => {
                  setKeyValue(e.target.value);
                  setKeyErr(null);
                  setKeyMsg(null);
                }}
              />
            </div>
            {replicateLast4 && !keyValue.trim() ? <SavedKeyLine last4={replicateLast4} /> : null}
            {keyMsg ? (
              <div className="banner-ok cut-sm flex min-h-11 items-center gap-3 px-3">
                <span className="badge-volt cut-sm label px-3 py-1 text-xs">Key works</span>
                <span className="text-sm">{keyMsg}</span>
              </div>
            ) : null}
            {keyErr ? <ErrorLine message={keyErr.message} hint={keyErr.hint} /> : null}
          </div>
          ) : null}
          {installed.has("fal") ? (
          <details className="disclosure">
            <summary className="label text-xs text-muted">Optional Fal key</summary>
            <div className="disclosure-body">
              <div>
                <FieldLabel htmlFor="settings-fal-key">Fal key</FieldLabel>
                <input
                  id="settings-fal-key"
                  type="password"
                  autoComplete="off"
                  className="field cut-sm w-full font-mono"
                  value={falKeyValue}
                  placeholder={maskKey(falLast4)}
                  onChange={(e) => {
                    setFalKeyValue(e.target.value);
                    setFalErr(null);
                    setFalMsg(null);
                  }}
                />
              </div>
              {falLast4 && !falKeyValue.trim() ? <SavedKeyLine last4={falLast4} /> : null}
              {falMsg ? (
                <div className="banner-ok cut-sm flex min-h-11 items-center gap-3 px-3">
                  <span className="badge-volt cut-sm label px-3 py-1 text-xs">Key works</span>
                  <span className="text-sm">{falMsg}</span>
                </div>
              ) : null}
              {falErr ? <ErrorLine message={falErr.message} hint={falErr.hint} /> : null}
            </div>
          </details>
          ) : null}
          {others.length ? (
            <details className="disclosure" data-other-providers="">
              <summary className="label text-xs text-muted">Other providers</summary>
              <div className="disclosure-body">
                {others.map((row) => {
                  const last4 = snap.secrets[row.id]?.last4 ?? null;
                  const note = extraNote[row.id];
                  return (
                    <div key={row.id} className="flex flex-col gap-2">
                      <FieldLabel htmlFor={`settings-key-${row.id}`}>{row.key.label}</FieldLabel>
                      <input id={`settings-key-${row.id}`} type="password" autoComplete="off" className="field cut-sm w-full font-mono" value={extraKeys[row.id] ?? ""} placeholder={maskKey(last4)} onChange={(e) => { setExtraKeys({ ...extraKeys, [row.id]: e.target.value }); setExtraNote({ ...extraNote, [row.id]: undefined as never }); }} />
                      {row.key.hint ? <p className="text-xs text-muted">{row.key.hint}</p> : null}
                      {last4 && !(extraKeys[row.id] ?? "").trim() ? <SavedKeyLine last4={last4} /> : null}
                      {note?.ok ? <div className="banner-ok cut-sm flex min-h-11 items-center gap-3 px-3"><span className="badge-volt cut-sm label px-3 py-1 text-xs">Key works</span><span className="text-sm">{note.message}</span></div> : null}
                      {note && !note.ok ? <ErrorLine message={note.message} hint={note.hint ?? ""} /> : null}
                    </div>
                  );
                })}
              </div>
            </details>
          ) : null}
          {snap.providers.length === 0 ? <p className="text-sm text-muted" data-no-providers="">No provider is installed. Add a provider extension, or restore the defaults, in Settings, Extensions.</p> : null}
          <button type="button" className="btn-outline cut label min-h-11 w-fit px-5 text-sm" onClick={() => void onTestKeys()} disabled={keyBusy}>
            {keyBusy ? "Testing…" : "Test key"}
          </button>
          <SaveBar busy={busy} saved={saved} onSave={save} />
        </>
      ) : null}
    </SettingsBody>
  );
}
