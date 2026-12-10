"use client";

import { AppPicker } from "./app-picker";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { getJson, sendJson } from "@/settings/api";
import { ErrorLine, FieldLabel } from "./fields";
import { useBusy } from "./use-busy";

type Block = { id: string; label: string; kind: "command" | "file" | "address"; where: string; text: string; link?: { label: string; href: string } };
type Grant = { id: string; name: string; scopes: string[]; dailyCapMicroUsd: number | null; lastUsedAt: string | null; createdAt: string };
type Key = Grant & { prefix: string };
type App = Grant & { clientUri: string | null };
type Listed = { address: string; clients: Block[]; keys: Key[]; apps: App[]; confirmAboveCredits: number | null };

const credits = (micro: number) => Math.round(micro / 10_000);

/** What a key or app may do, in a few words. */
function powers(grant: Grant): string {
  if (!grant.scopes.includes("riff.spend")) return "Can read";
  return grant.dailyCapMicroUsd === null ? "Can start jobs" : `Can start jobs, up to ${credits(grant.dailyCapMicroUsd).toLocaleString()} credits a day`;
}

function used(at: string | null): string {
  if (!at) return "Not used yet";
  const min = Math.round((Date.now() - new Date(at).getTime()) / 60_000);
  if (min < 1) return "Used just now";
  if (min < 60) return `Used ${min} min ago`;
  if (min < 48 * 60) return `Used ${Math.round(min / 60)} h ago`;
  return `Used ${new Date(at).toLocaleDateString()}`;
}

/**
 * Settings, Connect apps, where AI apps reach Riff over the internet (the online service): Riff's address for each app,
 * the apps the person signed in, and keys for scripts. The free app has the same section in Extensions, for apps on the
 * person's own computer.
 */
export function SettingsConnect() {
  const [data, setData] = useState<Listed | null>(null);
  const [error, setError] = useState<{ message: string; hint: string } | null>(null);
  const [clientId, setClientId] = useState("claude");
  const [copied, setCopied] = useState(false);
  const [making, setMaking] = useState(false);
  const [made, setMade] = useState<string | null>(null);

  const load = useCallback(async () => {
    const got = await getJson<Listed>("/api/mcp/list");
    if (!got.ok) { setError({ message: got.message, hint: got.hint }); return; }
    setData(got.data);
  }, []);
  useEffect(() => { void load(); }, [load]);

  // Until an app has signed in, the list looks again every few seconds, so the app shows up here as soon as it connects.
  const waiting = data !== null && data.apps.length === 0 && data.keys.every((k) => k.lastUsedAt === null);
  useEffect(() => {
    if (!waiting) return;
    const timer = setInterval(() => { if (document.visibilityState === "visible") void load(); }, 5000);
    return () => clearInterval(timer);
  }, [waiting, load]);

  // One removal at a time, said on its own button until the list shows it gone.
  const { busy: removing, run } = useBusy<string>();
  async function act(action: string, body: { id: string }) {
    await run(body.id, async () => {
      const got = await sendJson("/api/mcp/" + action, "POST", body);
      if (!got.ok) { setError({ message: got.message, hint: got.hint }); return; }
      setError(null);
      await load();
    });
  }

  const client = data?.clients.find((row) => row.id === clientId) ?? data?.clients[0] ?? null;
  return (
    <div className="flex flex-col gap-8">
      <section className="flex flex-col gap-3" aria-labelledby="connect-heading" data-connect-online="">
        <h2 id="connect-heading" className="heading text-lg">Use Riff from your AI apps</h2>
        <p className="text-sm text-muted">Claude, Cursor, Codex and other AI apps can see your library and prices and, when you allow it, start jobs with your credit. <Link className="underline" href="/guide/ai-apps#connect">See how</Link>.</p>
        <div className="panel grid min-w-0 grid-cols-[minmax(0,1fr)] gap-2 p-3" data-connect-card="">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h3 className="heading text-base">Riff&apos;s address</h3>
            <p className="inline-flex items-center gap-2 font-mono text-xs" data-connected={data?.apps.length ?? 0}>
              <span aria-hidden className={`inline-block h-2.5 w-2.5 rounded-full ${data?.apps.length ? "bg-volt" : "bg-muted"}`} />
              {data?.apps.length ? `${data.apps.length} ${data.apps.length === 1 ? "app" : "apps"} connected` : "No app yet"}
            </p>
          </div>
          <div className="grid gap-2">
            <p className="label text-xs">Your AI app</p>
            <AppPicker apps={data?.clients ?? []} value={client?.id ?? null} disabled={!data} onChange={(next) => { setClientId(next); setCopied(false); }} />
          </div>
          {client ? <p className="text-xs text-muted">{client.where}</p> : null}
          <pre className="guide-code min-w-0 max-w-full" data-mcp-remote={client?.id ?? ""} tabIndex={0}>{client?.text ?? ""}</pre>
          <div className="flex flex-wrap gap-2">
            <button type="button" className="btn-outline cut-sm label inline-flex min-h-11 items-center px-3 text-xs" disabled={!client} onClick={() => { if (client) void navigator.clipboard?.writeText(client.text).then(() => { setCopied(true); setTimeout(() => setCopied(false), 2000); }, () => undefined); }}>{copied ? "Copied" : "Copy"}</button>
            {client?.link ? <a className="btn-outline cut-sm label inline-flex min-h-11 items-center px-3 text-xs" href={client.link.href}>{client.link.label}</a> : null}
          </div>
        </div>

        <div className="panel grid gap-2 p-3" data-connected-apps="">
          <h3 className="heading text-base">Connected apps</h3>
          {data === null ? <div className="skeleton h-11 w-full" /> : data.apps.length === 0 ? (
            <p className="text-xs text-muted">Once your app has signed in, it shows here. Ask it to list your Riff library to check.</p>
          ) : (
            <ul className="grid gap-2">
              {data.apps.map((app) => (
                <li key={app.id} className="flex items-center justify-between gap-3" data-app={app.id}>
                  <div className="grid min-w-0 flex-1 gap-0.5">
                    <span className="text-sm">{app.name}</span>
                    <span className="text-xs text-muted">{powers(app)} · {used(app.lastUsedAt)}</span>
                  </div>
                  <button type="button" className="btn-outline cut-sm label min-h-11 shrink-0 px-3 text-xs" disabled={Boolean(removing)} aria-busy={removing === app.id || undefined} onClick={() => void act("revoke-app", { id: app.id })}>{removing === app.id ? "Disconnecting…" : "Disconnect"}</button>
                </li>
              ))}
            </ul>
          )}
        </div>

        <details className="disclosure" data-keys="">
          <summary className="label text-xs text-muted">Keys for scripts</summary>
          <div className="grid gap-3 pt-3">
            <p className="text-xs text-muted">For a script or an app that can&apos;t sign in. Send the key as <span className="font-mono">Authorization: Bearer</span>.</p>
            {made ? (
              <div className="panel grid min-w-0 grid-cols-[minmax(0,1fr)] gap-2 p-3" data-new-key="">
                <p className="text-xs text-muted">Copy it now: Riff shows it only once.</p>
                <pre className="guide-code min-w-0 max-w-full" tabIndex={0}>{made}</pre>
                <div className="flex flex-wrap gap-2">
                  <button type="button" className="btn-outline cut-sm label inline-flex min-h-11 items-center px-3 text-xs" onClick={() => void navigator.clipboard?.writeText(made)}>Copy</button>
                  <button type="button" className="btn-outline cut-sm label inline-flex min-h-11 items-center px-3 text-xs" onClick={() => setMade(null)}>Done</button>
                </div>
              </div>
            ) : making ? (
              <NewKey onCancel={() => setMaking(false)} onMade={async (secret) => { setMaking(false); setMade(secret); await load(); }} onError={setError} />
            ) : (
              <div><button type="button" className="btn-outline cut label inline-flex min-h-11 items-center px-4 text-xs" onClick={() => setMaking(true)}>Make a key</button></div>
            )}
            {data?.keys.length ? (
              <ul className="panel grid gap-2 p-3" aria-label="Keys">
                {data.keys.map((key) => (
                  <li key={key.id} className="flex items-center justify-between gap-3" data-key={key.id}>
                    <div className="grid min-w-0 flex-1 gap-0.5">
                      <span className="text-sm">{key.name} <span className="font-mono text-xs text-muted">{key.prefix}…</span></span>
                      <span className="text-xs text-muted">{powers(key)} · {used(key.lastUsedAt)}</span>
                    </div>
                    <button type="button" className="btn-outline cut-sm label min-h-11 shrink-0 px-3 text-xs" disabled={Boolean(removing)} aria-busy={removing === key.id || undefined} onClick={() => void act("revoke-key", { id: key.id })}>{removing === key.id ? "Revoking…" : "Revoke"}</button>
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
        </details>
        {error ? <ErrorLine message={error.message} hint={error.hint} /> : null}
      </section>
      <p className="text-sm text-muted">Jobs an app starts use your credit{data?.confirmAboveCredits ? `; a clip over ${data.confirmAboveCredits.toLocaleString()} credits waits for your OK in the app` : ""}.</p>
    </div>
  );
}

function NewKey({ onCancel, onMade, onError }: { onCancel: () => void; onMade: (secret: string) => Promise<void>; onError: (e: { message: string; hint: string }) => void }) {
  const [name, setName] = useState("");
  const [spend, setSpend] = useState(false);
  const [daily, setDaily] = useState("500");
  const [busy, setBusy] = useState(false);
  async function make() {
    setBusy(true);
    const got = await sendJson<{ secret: string }>("/api/mcp/create-key", "POST", { name, spend, dailyCapCredits: spend && daily.trim() ? Number(daily) : null });
    setBusy(false);
    if (!got.ok) { onError({ message: got.message, hint: got.hint }); return; }
    await onMade(got.data.secret);
  }
  return (
    <form className="panel grid gap-3 p-3" aria-label="Make a key" onSubmit={(e) => { e.preventDefault(); void make(); }}>
      <div>
        <FieldLabel htmlFor="key-name">Name</FieldLabel>
        <input id="key-name" className="field cut-sm w-full" value={name} maxLength={60} required disabled={busy} placeholder="My script" onChange={(e) => setName(e.target.value)} />
      </div>
      <label className="flex min-h-11 items-center gap-3">
        <input type="checkbox" className="h-5 w-5 accent-[var(--hot)]" checked={spend} disabled={busy} onChange={(e) => setSpend(e.target.checked)} />
        <span className="text-sm">Let it start jobs with my credit</span>
      </label>
      {spend ? (
        <div>
          <FieldLabel htmlFor="key-daily">Daily limit</FieldLabel>
          <div className="flex items-center gap-3">
            <input id="key-daily" type="number" inputMode="numeric" min={1} step={1} className="field cut-sm w-32 font-mono" value={daily} disabled={busy} onChange={(e) => setDaily(e.target.value.replace(/[^\d]/g, ""))} />
            <span className="text-sm text-muted">credits a day</span>
          </div>
        </div>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <button type="submit" className="btn-primary cut label min-h-11 px-4 text-xs" disabled={busy || !name.trim() || (spend && !Number(daily))} aria-busy={busy || undefined}>{busy ? "Making…" : "Make key"}</button>
        <button type="button" className="btn-outline cut label min-h-11 px-4 text-xs" disabled={busy} onClick={onCancel}>Cancel</button>
      </div>
    </form>
  );
}
