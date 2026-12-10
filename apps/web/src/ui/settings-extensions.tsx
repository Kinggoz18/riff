"use client";

import { AppPicker } from "./app-picker";
import { offerUndo } from "@/ui/undo";
import { useCallback, useEffect, useRef, useState } from "react";
import { extensionCallUsd, usdToMicros, type Estimate, type ExtensionCost, type ExtensionInput } from "@riff/core";
import { ConfirmDialog } from "./dialog";
import { ErrorLine, FieldLabel } from "@/ui/fields";
import Link from "next/link";
import { PriceLine } from "@/ui/price-line";
import { Select } from "@/ui/select";
import { getJson, sendJson } from "@/settings/api";
import { applyTheme } from "./settings-appearance";
import { ensureProviderCatalog } from "@/settings/provider-catalog";
import { useSettingsSnapshot } from "./settings-state";
import { AddToolsForm } from "@/ui/extensions/add-tools-form";
import { LocalModelsForm, type LocalProvider } from "@/ui/extensions/local-models-form";
import { postUpload } from "@/ui/upload-file";

type Tool = { id: string; label: string; tool: string; produces: "image" | "video" | "audio" | "text"; inputs: Record<string, ExtensionInput>; cost: ExtensionCost };
type Listed = { items: Tool[]; warnings: string[] };
type JobState = { id: string; status: "queued" | "running" | "succeeded" | "failed" | "cancelled"; progress?: { label?: string } | null; result?: { text?: string; assetId?: string | null; assetIds?: string[]; html?: string } | null; error?: { message: string; hint: string } | null };
type Question = { message: string; schema: { properties?: Record<string, { type?: string; enum?: string[]; title?: string; description?: string }> } | null };
type ProviderRow = { id: string; name: string; version: string; net: string[]; models: number; enabled: boolean; bundled: boolean; storedBytes: number; local: { address: string; models: LocalProvider["models"] } | null };
type ClientBlock = { id: string; label: string; kind: "command" | "file"; where: string; text: string; link?: { label: string; href: string } };
type Launch = { ready: boolean; clients: ClientBlock[]; paidJobs: boolean };
type ThemeRow = { id: string; label: string; scheme: "dark" | "light"; source: string; bundled: boolean; swatch?: string[] };
type Section = "providers" | "themes" | "tools" | "connect";
const SECTIONS: Array<{ id: Section; label: string }> = [{ id: "providers", label: "Providers" }, { id: "themes", label: "Themes" }, { id: "tools", label: "Tools" }, { id: "connect", label: "Connect apps" }];
type Pickable = Record<string, Array<{ value: string; label: string }>>;

/** A dot and a word, so the state never rests on colour alone: green when a key is saved, red when there is none, grey when off. */
function ProviderStatus({ enabled, connected, id, local = false }: { enabled: boolean; connected: boolean; id: string; /** Models on this computer need no key. */ local?: boolean }) {
  const state = !enabled ? "off" : connected || local ? "connected" : "no-key";
  const label = state === "off" ? "Off" : local ? "On this computer" : state === "connected" ? "Key saved" : "No key";
  const dot = state === "off" ? "bg-muted" : state === "connected" ? "bg-volt" : "bg-blood";
  return (
    <span className="inline-flex items-center gap-2 font-mono text-xs" data-provider-status={state} data-provider-status-for={id}>
      <span aria-hidden className={`inline-block h-2.5 w-2.5 rounded-full ${dot}`} />
      {label}
    </span>
  );
}

function validJson(text: string): boolean {
  try { const v = JSON.parse(text); return typeof v === "object" && v !== null; } catch { return false; }
}

/** A page a tool drew. It runs without network, storage or the app's origin: scripts may run, nothing can leave. */
function pageDoc(html: string): string {
  return `<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; script-src 'unsafe-inline'; font-src data:">${html}`;
}

function QuestionForm({ question, answers, setAnswers, onAnswer }: { question: Question; answers: Record<string, string | number | boolean>; setAnswers: (next: Record<string, string | number | boolean>) => void; onAnswer: (action: "accept" | "decline") => void }) {
  const fields = Object.entries(question.schema?.properties ?? {});
  return (
    <form className="grid gap-3 border border-line p-4" data-extension-question="" onSubmit={(e) => { e.preventDefault(); onAnswer("accept"); }}>
      <p className="text-sm">{question.message}</p>
      {fields.map(([name, spec]) => spec.type === "boolean" ? (
        <label key={name} className="flex min-h-11 items-center gap-3"><input type="checkbox" className="h-5 w-5 accent-[var(--hot)]" checked={answers[name] === true} onChange={(e) => setAnswers({ ...answers, [name]: e.target.checked })} /><span className="text-sm">{spec.title ?? name}</span></label>
      ) : (
        <div key={name}>
          <FieldLabel htmlFor={`q-${name}`}>{spec.title ?? name}</FieldLabel>
          {spec.enum?.length ? <Select id={`q-${name}`} ariaLabel={spec.title ?? name} value={typeof answers[name] === "string" ? (answers[name] as string) : ""} emptyLabel="Choose" options={spec.enum.map((o) => ({ value: o, label: o }))} onChange={(next) => setAnswers({ ...answers, [name]: next })} /> : <input id={`q-${name}`} type={spec.type === "number" ? "number" : "text"} className="field cut-sm w-full" value={typeof answers[name] === "string" ? (answers[name] as string) : ""} onChange={(e) => setAnswers({ ...answers, [name]: spec.type === "number" ? Number(e.target.value) : e.target.value })} />}
        </div>
      ))}
      <div className="flex gap-2">
        <button type="submit" className="btn-primary cut label min-h-11 px-4 text-xs">Answer</button>
        <button type="button" className="btn-outline cut label min-h-11 px-4 text-xs" onClick={() => onAnswer("decline")}>Skip</button>
      </div>
    </form>
  );
}

const MAKES: Record<Tool["produces"], string> = { text: "text", image: "a picture", audio: "a sound", video: "a clip" };

/** A tool's listed price in a few words. */
function priceOf(cost: ExtensionCost): string {
  if (cost.kind === "per-call") return `$${cost.usd.toFixed(2)} a call`;
  if (cost.kind === "per-second") return `$${cost.usd.toFixed(2)} a second`;
  return "No price listed";
}

const OUTCOME: Record<JobState["status"], string> = { queued: "Queued", running: "Working", succeeded: "Ready", failed: "Failed", cancelled: "Failed" };

/** The price in the shared price line: the listed cost for the seconds asked, or no price. */
function quoteFor(cost: ExtensionCost, seconds: number): Estimate {
  const usd = extensionCallUsd(cost, seconds);
  const micro = usd === null ? null : usdToMicros(usd);
  return { oneTake: micro, upTo: micro, lines: [{ label: "Run", model: "", microUsd: micro }] };
}

/** Connect apps: how other apps use Riff, and the tools from other apps listed in extensions.json. Pick one, fill its inputs, see the price, run it. */
export function SettingsExtensions() {
  const [data, setData] = useState<Listed | null>(null);
  const [error, setError] = useState<{ message: string; hint?: string } | null>(null);
  const [toolId, setToolId] = useState("");
  const [values, setValues] = useState<Record<string, string | boolean>>({});
  const [seconds, setSeconds] = useState("5");
  const [unpricedOk, setUnpricedOk] = useState(false);
  const [job, setJob] = useState<JobState | null>(null);
  const [busy, setBusy] = useState(false);
  const key = useRef("");
  const [copied, setCopied] = useState(false);
  const [section, setSection] = useState<Section>("providers");
  const [providers, setProviders] = useState<{ items: ProviderRow[]; warnings: string[]; removedBundled: string[] } | null>(null);
  const [removing, setRemoving] = useState<{ id: string; name: string; bundled: boolean; kind: "provider" | "theme" } | null>(null);
  /** The extension or tool being removed: the question stays open, saying so, until it is gone. */
  const [removeBusy, setRemoveBusy] = useState<string | null>(null);
  const [themes, setThemes] = useState<{ active: string; items: ThemeRow[]; warnings: string[] } | null>(null);
  const [uploadingFor, setUploadingFor] = useState<string | null>(null);
  const [providerNote, setProviderNote] = useState<string | null>(null);
  const [question, setQuestion] = useState<Question | null>(null);
  const [answers, setAnswers] = useState<Record<string, string | number | boolean>>({});
  const [pickable, setPickable] = useState<Pickable>({});
  const [localForm, setLocalForm] = useState<"new" | LocalProvider | null>(null);
  const [addingTool, setAddingTool] = useState(false);
  const [toolNote, setToolNote] = useState<string | null>(null);
  const [launch, setLaunch] = useState<Launch | null>(null);
  const [clientId, setClientId] = useState("claude-code");

  useEffect(() => {
    void loadProviders();
  }, []);

  useEffect(() => {
    void getJson<{ active: string; items: ThemeRow[]; warnings: string[] }>("/api/extensions/themes").then((got) => { if (got.ok) setThemes(got.data); });
  }, []);

  // The section is in the address (?section=themes), so a link or a reload lands where you were.
  useEffect(() => {
    const wanted = new URLSearchParams(window.location.search).get("section");
    if (SECTIONS.some((row) => row.id === wanted)) setSection(wanted as Section);
  }, []);

  function goSection(next: Section) {
    setSection(next);
    window.history.replaceState(null, "", next === "providers" ? "/settings/extensions" : `/settings/extensions?section=${next}`);
  }

  async function loadProviders() {
    const got = await getJson<{ items: ProviderRow[]; warnings: string[]; removedBundled: string[] }>("/api/extensions/providers");
    if (got.ok) setProviders(got.data);
  }

  async function loadThemes(apply = false) {
    const got = await getJson<{ active: string; items: ThemeRow[]; warnings: string[] }>("/api/extensions/themes");
    if (!got.ok) return;
    setThemes(got.data);
    if (apply) await chooseTheme(got.data.active);
  }

  async function confirmRemove() {
    if (!removing || removeBusy) return;
    const target = removing;
    setRemoveBusy(target.id);
    const got = await sendJson("/api/extensions/providers", "DELETE", { id: target.id }).finally(() => { setRemoveBusy(null); setRemoving(null); });
    if (!got.ok) { setError({ message: got.message, hint: got.hint }); return; }
    setProviderNote(`${target.name} was removed.${target.bundled ? " Restore defaults brings it back." : ""}`);
    await ensureProviderCatalog(true);
    await loadProviders();
    await loadThemes(target.kind === "theme");
  }

  async function restoreDefaults() {
    const removedBefore = providers?.removedBundled ?? [];
    const got = await sendJson<{ restored: string[] }>("/api/extensions/providers", "POST");
    if (!got.ok) { setError({ message: got.message, hint: got.hint }); return; }
    setProviderNote(got.data.restored.length ? "The extensions that ship with Riff are back." : "Nothing to restore.");
    await ensureProviderCatalog(true);
    await loadProviders();
    await loadThemes();
    if (removedBefore.length) offerUndo(`${removedBefore.length} ${removedBefore.length === 1 ? "extension" : "extensions"} restored.`, async () => {
      for (const id of removedBefore) await sendJson("/api/extensions/providers", "DELETE", { id });
      setProviderNote(null);
      await ensureProviderCatalog(true);
      await loadProviders();
      await loadThemes(true);
    });
  }

  async function chooseTheme(id: string) {
    const got = await sendJson<{ id: string; css: string; scheme: string }>("/api/extensions/themes", "PUT", { theme: id });
    if (!got.ok) { setError({ message: got.message, hint: got.hint }); return; }
    applyTheme(got.data);
    setThemes((current) => (current ? { ...current, active: got.data.id } : current));
  }

  async function toggleProvider(row: ProviderRow, enabled: boolean) {
    const mark = (on: boolean) => setProviders((current) => (current ? { ...current, items: current.items.map((item) => (item.id === row.id ? { ...item, enabled: on } : item)) } : current));
    mark(enabled);
    const got = await sendJson<{ warnings: string[] }>("/api/extensions/providers", "PUT", { id: row.id, enabled });
    if (!got.ok) { mark(!enabled); setError({ message: got.message, hint: got.hint }); return; }
    setProviderNote(enabled ? `${row.name} is on. Add its key in Settings, Keys, under Other providers.` : `${row.name} is off. Its saved key stays.`);
    await ensureProviderCatalog(true);
  }

  const loadTools = useCallback(async (select?: "last") => {
    const got = await getJson<Listed>("/api/extensions", { revision: Date.now() });
    if (!got.ok) { setError({ message: got.message, hint: got.hint }); return; }
    setData(got.data);
    const first = select === "last" ? got.data.items[got.data.items.length - 1] : got.data.items[0];
    setToolId((current) => (select !== "last" && current && got.data.items.some((row) => row.id === current) ? current : first?.id || ""));
    const start: Record<string, string | boolean> = {};
    for (const [name, spec] of Object.entries(first?.inputs ?? {})) if (spec.default !== undefined) start[name] = typeof spec.default === "boolean" ? spec.default : String(spec.default);
    setValues(start);
  }, []);
  useEffect(() => { void loadTools(); }, [loadTools]);

  useEffect(() => {
    void getJson<Launch>("/api/extensions/connect").then((got) => { if (got.ok) setLaunch(got.data); });
  }, []);
  const client = launch?.clients.find((row) => row.id === clientId) ?? launch?.clients[0] ?? null;

  async function removeTool(id: string, label: string) {
    if (removeBusy) return;
    setRemoveBusy(id);
    const got = await sendJson("/api/extensions/tools", "DELETE", { id }).finally(() => setRemoveBusy(null));
    if (!got.ok) { setError({ message: got.message, hint: got.hint }); return; }
    setJob(null);
    setToolNote(`${label} was removed.`);
    await loadTools();
  }

  const tool = data?.items.find((row) => row.id === toolId) ?? null;
  const acceptKey = tool ? [...new Set(Object.values(tool.inputs).filter((spec) => spec.type === "asset").map((spec) => spec.accept ?? "image"))].join(",") : "";
  const loadPickable = useCallback(() => {
    for (const kind of acceptKey.split(",").filter(Boolean)) {
      const url = kind === "audio" ? "/api/library/audio" : `/api/library/generated?kind=${kind === "video" ? "clip" : "still"}`;
      const urls = kind === "image" ? [url, "/api/library/references"] : [url];
      void Promise.all(urls.map((u) => getJson<{ items: Array<{ id: string; name: string; assetIds?: string[] }> }>(u))).then((parts) => {
        const rows = parts.flatMap((got) => (got.ok ? got.data.items : []).map((row) => ({ value: kind === "audio" ? row.id : row.assetIds?.[0] ?? "", label: row.name }))).filter((row) => row.value);
        setPickable((current) => ({ ...current, [kind]: rows }));
      });
    }
  }, [acceptKey]);
  useEffect(() => { loadPickable(); }, [loadPickable]);

  /** Upload a file for an input. It is saved to the regular library (a picture as a reference, a sound in Audio) and then chosen here. */
  async function uploadFor(name: string, kind: string, file: File | undefined) {
    if (!file) return;
    setUploadingFor(name);
    setError(null);
    try {
      const res = await postUpload(file, { reference: kind === "image" });
      const body = (await res.json().catch(() => ({}))) as { assetId?: string; id?: string; message?: string; hint?: string };
      const assetId = body.assetId ?? body.id;
      if (!res.ok || !assetId) { setError({ message: body.message ?? "The file could not be added.", hint: body.hint ?? "Try another file." }); return; }
      setValues((current) => ({ ...current, [name]: assetId }));
      setPickable((current) => ({ ...current, [kind]: [{ value: assetId, label: file.name.replace(/\.[^.]+$/, "") || "Upload" }, ...(current[kind] ?? [])] }));
      loadPickable();
    } catch {
      setError({ message: "The file could not be uploaded.", hint: "Check your connection and try again." });
    } finally {
      setUploadingFor(null);
    }
  }
  const perSecond = tool?.cost.kind === "per-second";
  const secondsNum = Number(seconds);
  const missing = tool ? Object.entries(tool.inputs).some(([name, spec]) => spec.required && (values[name] === undefined || values[name] === "")) : true;
  const unpriced = tool?.cost.kind === "unknown";
  const jsonBad = tool ? Object.entries(tool.inputs).some(([name, spec]) => spec.type === "json" && typeof values[name] === "string" && (values[name] as string).trim() !== "" && !validJson(values[name] as string)) : false;
  const ready = Boolean(tool) && !missing && !jsonBad && (!perSecond || secondsNum > 0) && (!unpriced || unpricedOk);

  useEffect(() => {
    if (!job || job.status === "succeeded" || job.status === "failed" || job.status === "cancelled") return;
    const timer = setInterval(() => {
      void getJson<JobState>(`/api/jobs/${job.id}`).then((got) => { if (got.ok) setJob(got.data); });
      void getJson<{ question: Question | null }>(`/api/extensions/question?job=${job.id}`).then((got) => { if (got.ok) setQuestion((current) => (got.data.question && current?.message === got.data.question.message ? current : got.data.question)); });
    }, 1500);
    return () => clearInterval(timer);
  }, [job]);

  const run = useCallback(async () => {
    if (!tool || busy) return;
    setBusy(true);
    setError(null);
    if (!key.current) key.current = `ui-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
    const input: Record<string, unknown> = {};
    for (const [name, spec] of Object.entries(tool.inputs)) {
      const v = values[name];
      if (v === undefined || v === "") continue;
      if (spec.type === "list") input[name] = String(v).split("\n").map((line) => line.trim()).filter(Boolean);
      else if (spec.type === "json") input[name] = JSON.parse(String(v));
      else input[name] = spec.type === "number" ? Number(v) : v;
    }
    const price = extensionCallUsd(tool.cost, perSecond ? secondsNum : 0);
    const got = await sendJson<{ id: string; status: JobState["status"] }>("/api/extensions", "POST", {
      extensionId: tool.id, input, idempotencyKey: key.current,
      ...(perSecond ? { durationSec: secondsNum } : {}),
      ...(price !== null ? { maxUsd: price } : { confirmUnpriced: true }),
    });
    setBusy(false);
    if (!got.ok) { setError({ message: got.message, hint: got.hint }); return; }
    key.current = "";
    setJob({ id: got.data.id, status: got.data.status });
  }, [tool, busy, values, perSecond, secondsNum]);

  const { snap } = useSettingsSnapshot();
  const result = job?.status === "succeeded" ? job.result : null;
  const choose = (next: string) => {
    setToolId(next);
    const picked = data?.items.find((row) => row.id === next);
    const start: Record<string, string | boolean> = {};
    for (const [name, spec] of Object.entries(picked?.inputs ?? {})) if (spec.default !== undefined) start[name] = typeof spec.default === "boolean" ? spec.default : String(spec.default);
    setValues(start);
    setUnpricedOk(false);
    setJob(null);
  };
  return (
    <div className="flex flex-col gap-8">
      <div className="flex flex-wrap gap-2" role="tablist" aria-label="Extension kinds">
        {SECTIONS.map((row) => (
          <button key={row.id} type="button" role="tab" aria-selected={section === row.id} data-extension-section={row.id} className={`chip cut-sm label text-xs ${section === row.id ? "chip-on" : ""}`} onClick={() => goSection(row.id)}>{row.label}</button>
        ))}
      </div>
      {section === "connect" ? (
      <section className="flex flex-col gap-3" aria-labelledby="connect-heading" data-connect="">
        <h2 id="connect-heading" className="heading text-lg">Use Riff from other apps</h2>
        <p className="text-sm text-muted">Any app that can launch an MCP server can use Riff: read your library, ask a price and, when you allow it, start jobs. <Link className="underline" href="/guide/connect#use-riff">See how</Link>.</p>
        <div className="panel grid min-w-0 grid-cols-[minmax(0,1fr)] gap-2 p-3" data-connect-card="">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h3 className="heading text-base">Riff&apos;s entry</h3>
            <p className="inline-flex flex-wrap items-center gap-x-4 gap-y-1 font-mono text-xs">
              <span className="inline-flex items-center gap-2"><span aria-hidden className="inline-block h-2.5 w-2.5 rounded-full bg-volt" />Reading is on</span>
              <span className="inline-flex items-center gap-2" data-paid-jobs={snap?.mcpSpend ? "on" : "off"}><span aria-hidden className={`inline-block h-2.5 w-2.5 rounded-full ${snap?.mcpSpend ? "bg-volt" : "bg-muted"}`} />Paid jobs are {snap?.mcpSpend ? "on" : "off"}</span>
            </p>
          </div>
          <div className="grid gap-2">
            <p className="label text-xs">Your AI app</p>
            <AppPicker apps={launch?.clients ?? []} value={client?.id ?? null} disabled={!launch} onChange={(next) => { setClientId(next); setCopied(false); }} />
          </div>
          {client ? <p className="text-xs text-muted">{launch?.ready ? "" : "Replace the paths with your Riff folder. "}{client.where}</p> : null}
          <pre className="guide-code min-w-0 max-w-full" data-mcp-config="" data-mcp-client={client?.id ?? ""} data-mcp-ready={launch?.ready ? "true" : "false"} tabIndex={0}>{client?.text ?? ""}</pre>
          <div className="flex flex-wrap gap-2">
            <button type="button" className="btn-outline cut-sm label inline-flex min-h-11 items-center px-3 text-xs" disabled={!client} onClick={() => { if (client) void navigator.clipboard?.writeText(client.text).then(() => { setCopied(true); setTimeout(() => setCopied(false), 2000); }, () => undefined); }}>{copied ? "Copied" : "Copy"}</button>
            {client?.link ? <a className="btn-outline cut-sm label inline-flex min-h-11 items-center px-3 text-xs" href={client.link.href}>{client.link.label}</a> : null}
          </div>
        </div>
        <p className="text-sm text-muted">Turn paid jobs on or off in <Link className="underline" href="/settings/advanced">Advanced</Link>.</p>
      </section>
      ) : null}
      {removing ? (
        <ConfirmDialog title={`Remove ${removing.name}?`} action="Remove" busy={removeBusy === removing.id} busyAction="Removing…" tone="danger" onConfirm={() => void confirmRemove()} onCancel={() => setRemoving(null)}>
          <p className="text-sm">{removing.bundled ? `It ships with Riff. ${removing.kind === "provider" ? "Its models leave Riff and your saved key stays." : "If it is the theme in use, Riff switches to another."} Restore defaults brings it back.` : "Its folder and what it stored are deleted."}</p>
        </ConfirmDialog>
      ) : null}
      {section === "themes" ? (
      <section className="flex flex-col gap-3" aria-labelledby="themes-heading" data-themes="">
        <h2 id="themes-heading" className="heading text-lg">Themes</h2>
        <p className="text-sm text-muted">A theme sets Riff&apos;s colours and nothing else. Riff Dark and Riff Light ship with Riff. Add your own as a theme extension; Riff refuses one that is hard to read. <Link className="underline" href="/guide/connect#themes">See how</Link>.</p>
        {themes?.active === "system" ? <p className="text-sm text-muted" data-themes-system="">Riff follows your device, light or dark, as <Link className="underline" href="/settings/appearance">Appearance</Link> says. Pick a theme here to keep one.</p> : null}
        <div role="radiogroup" aria-label="Theme" className="grid gap-3">
          {(themes?.items ?? []).map((row) => {
            const on = themes?.active === row.id;
            return (
              <div key={row.id} className="panel grid gap-2 p-3" data-theme-card={row.id}>
                <button type="button" role="radio" aria-checked={on} data-theme-option={row.id} className="theme-pick" onClick={() => void chooseTheme(row.id)}>
                  <span className="flex min-w-0 items-center gap-3">
                    <span className="theme-swatches" aria-hidden="true">{(row.swatch ?? []).map((colour, index) => <i key={index} style={{ background: colour }} />)}</span>
                    <span className="heading truncate text-base">{row.label}</span>
                  </span>
                  <span className="inline-flex flex-none items-center gap-2 font-mono text-xs" data-theme-state={on ? "on" : "off"}>
                    {on ? <span aria-hidden className="inline-block h-2.5 w-2.5 rounded-full bg-volt" /> : null}
                    {on ? "In use" : "Use"}
                  </span>
                </button>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-xs text-muted">{row.scheme === "dark" ? "Dark" : "Light"} · {row.bundled ? "Ships with Riff" : `From the ${row.source} extension`}. Colours only, no code.</p>
                  {!row.bundled ? <button type="button" className="btn-outline cut-sm label min-h-11 px-3 text-xs" data-remove-extension={row.source} onClick={() => setRemoving({ id: row.source, name: row.label, bundled: row.bundled, kind: "theme" })}>Remove</button> : null}
                </div>
              </div>
            );
          })}
        </div>
        {(themes?.warnings ?? []).map((line) => <p key={line} className="text-sm text-muted">{line}</p>)}
        <div>
          <button type="button" className="btn-outline cut label inline-flex min-h-11 items-center px-4 text-xs" data-restore-defaults="" onClick={() => void restoreDefaults()}>Restore defaults</button>
        </div>
        {providerNote ? <p className="text-sm" role="status" data-provider-note="">{providerNote}</p> : null}
        <p className="text-sm text-muted">What each theme field and colour means is in the guide: <Link className="underline" href="/guide/connect#theme-fields">theme fields</Link>.</p>
      </section>
      ) : null}
      {section === "providers" ? (
      <section className="flex flex-col gap-3" aria-labelledby="providers-heading" data-providers="">
        <h2 id="providers-heading" className="heading text-lg">Providers</h2>
        <p className="text-sm text-muted">Providers are where models come from. Replicate and Fal ship with Riff and can be turned off. Add local models to use ones running on this computer, or install another provider in the extensions folder of your data folder. <Link className="underline" href="/guide/connect#providers">See how</Link>.</p>
        {localForm ? (
          <LocalModelsForm key={localForm === "new" ? "new" : localForm.id} editing={localForm === "new" ? null : localForm} onCancel={() => setLocalForm(null)} onSaved={(note) => { setLocalForm(null); setProviderNote(note); void ensureProviderCatalog(true); void loadProviders(); }} />
        ) : (
          <div>
            <button type="button" className="btn-outline cut label inline-flex min-h-11 items-center px-4 text-xs" data-add-local-models="" onClick={() => { setProviderNote(null); setLocalForm("new"); }}>Add local models</button>
          </div>
        )}
        {providers && providers.items.length === 0 ? <p className="text-sm text-muted">No provider extensions installed.</p> : null}
        {(providers?.warnings ?? []).map((line) => <p key={line} className="text-sm text-muted">{line}</p>)}
        <ul className="grid gap-3" aria-label="Provider extensions">
          {(providers?.items ?? []).map((row) => (
            <li key={row.id} className="panel cut grid gap-2 p-3" data-provider-extension={row.id}>
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                  <h3 className="heading text-base">{row.name}</h3>
                  <ProviderStatus enabled={row.enabled} connected={Boolean(snap?.secrets[row.id]?.last4)} id={row.id} local={Boolean(row.local)} />
                </div>
                <p className="font-mono text-xs text-muted">v{row.version} · {row.models} {row.models === 1 ? "model" : "models"}{row.storedBytes > 0 ? ` · ${Math.max(1, Math.round(row.storedBytes / 1024))} KB stored` : ""}</p>
              </div>
              {row.bundled ? (
                <p className="text-xs text-muted">Ships with Riff and runs inside it. Reaches: {row.net.join(", ")}. Turn it off to hide its models; your saved key stays.</p>
              ) : row.local ? (
                <p className="text-xs text-muted" data-local-address="">Your own models at {row.local.address}. Nothing is paid for. Choose them in Settings, Models, under Custom.</p>
              ) : (
                <p className="text-xs text-muted">Says it reaches: {row.net.length ? row.net.join(", ") : "no hosts"}. It runs in its own process and cannot read other files or start other programs; the network is not blocked, so turn on only what you trust.</p>
              )}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="flex min-h-11 items-center gap-3">
                  <input type="checkbox" className="h-5 w-5 accent-[var(--hot)]" checked={row.enabled} onChange={(e) => void toggleProvider(row, e.target.checked)} />
                  <span className="text-sm">{row.enabled ? "On" : "Off"}</span>
                </label>
                <span className="flex flex-wrap gap-2">
                  {row.local ? <button type="button" className="btn-outline cut-sm label inline-flex min-h-11 items-center px-3 text-xs" data-edit-local={row.id} onClick={() => { setProviderNote(null); setLocalForm({ id: row.id, name: row.name, address: row.local!.address, models: row.local!.models }); }}>Edit models</button> : <Link href="/settings/keys" className="btn-outline cut-sm label inline-flex min-h-11 items-center px-3 text-xs" data-manage-key={row.id}>Manage key</Link>}
                  <Link href="/settings/models" className="btn-outline cut-sm label inline-flex min-h-11 items-center px-3 text-xs" data-manage-models={row.id}>Manage models</Link>
                </span>
                {!row.bundled ? <button type="button" className="btn-outline cut-sm label min-h-11 px-3 text-xs" data-remove-extension={row.id} onClick={() => setRemoving({ id: row.id, name: row.name, bundled: row.bundled, kind: "provider" })}>Remove</button> : null}
              </div>
            </li>
          ))}
        </ul>
        <div>
          <button type="button" className="btn-outline cut label inline-flex min-h-11 items-center px-4 text-xs" data-restore-defaults="" onClick={() => void restoreDefaults()}>Restore defaults</button>
        </div>
        {providerNote ? <p className="text-sm" role="status" data-provider-note="">{providerNote}</p> : null}
        <p className="text-sm text-muted">What each field of a provider extension means, and what Riff reads from a model, is in the guide: <Link className="underline" href="/guide/connect#provider-fields">provider fields</Link>, <Link className="underline" href="/guide/connect#model-schema">model schema</Link>.</p>
      </section>
      ) : null}
      {section === "tools" ? (
      <section className="flex flex-col gap-4" aria-labelledby="tools-heading">
        <h2 id="tools-heading" className="heading text-lg">Tools from other apps</h2>
        <p className="text-sm text-muted">A tool is one action from another app, run from here: it can make text, a picture, a sound or a clip. Add one by pasting its server entry. <Link className="underline" href="/guide/connect#extensions">See how</Link>.</p>
        {error ? <ErrorLine message={error.message} hint={error.hint ?? ""} /> : null}
        {addingTool ? (
          <AddToolsForm onCancel={() => setAddingTool(false)} onAdded={(note) => { setAddingTool(false); setToolNote(note); void loadTools("last"); }} />
        ) : (
          <div>
            <button type="button" className="btn-outline cut label inline-flex min-h-11 items-center px-4 text-xs" data-add-tool="" onClick={() => { setToolNote(null); setError(null); setAddingTool(true); }}>Add a tool</button>
          </div>
        )}
        {toolNote ? <p className="text-sm" role="status" data-tool-note="">{toolNote}</p> : null}
        {data === null ? <div className="skeleton h-24 w-full" /> : data.items.length === 0 ? (
          <div>
            <p className="text-sm">No tools yet.</p>
            <p className="mt-2 text-sm text-muted">Add a tool from any app that offers an MCP server. It then appears here, ready to run.</p>
            {data.warnings.map((line) => <p key={line} className="mt-2 text-sm text-muted">{line}</p>)}
          </div>
        ) : (
          <>
          {data.warnings.map((line) => <p key={line} className="text-sm text-muted">{line}</p>)}
          <ul className="grid gap-3" aria-label="Tools">
            {data.items.map((row) => {
              const on = row.id === toolId;
              const asks = Object.keys(row.inputs);
              return (
                <li key={row.id} className="panel grid gap-2 p-3" data-tool={row.id} data-tool-selected={on ? "true" : "false"}>
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <h3 className="heading text-base">{row.label}</h3>
                    <p className="font-mono text-xs text-muted">Makes {MAKES[row.produces]} · {priceOf(row.cost)}</p>
                  </div>
                  <p className="text-xs text-muted">Runs {row.tool} on its own server.{asks.length ? ` Asks for ${asks.slice(0, 4).join(", ")}${asks.length > 4 ? " and more" : ""}.` : " Asks for nothing."}</p>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <button type="button" className="btn-outline cut-sm label inline-flex min-h-11 items-center px-3 text-xs" aria-pressed={on} data-use-tool={row.id} onClick={() => choose(row.id)}>{on ? "Chosen" : "Use this tool"}</button>
                    <button type="button" className="btn-outline cut-sm label min-h-11 px-3 text-xs" data-remove-tool={row.id} disabled={removeBusy !== null} aria-busy={removeBusy === row.id || undefined} onClick={() => void removeTool(row.id, row.label)}>{removeBusy === row.id ? "Removing…" : "Remove"}</button>
                  </div>
                </li>
              );
            })}
          </ul>
          <form className="panel grid gap-4 p-4" onSubmit={(e) => { e.preventDefault(); if (ready) void run(); }} data-extension-form="" aria-label={tool ? `Run ${tool.label}` : "Run a tool"}>
            <h3 className="heading text-base">{tool ? `Run ${tool.label}` : "Choose a tool"}</h3>
            {tool ? Object.entries(tool.inputs).map(([name, spec]) => spec.type === "boolean" ? (
              <label key={name} className="flex min-h-11 items-center gap-3">
                <input type="checkbox" className="h-5 w-5 accent-[var(--hot)]" checked={values[name] === true} onChange={(e) => setValues({ ...values, [name]: e.target.checked })} />
                <span className="text-sm">{name}{spec.description ? ` · ${spec.description}` : ""}</span>
              </label>
            ) : (
              <div key={name}>
                <FieldLabel htmlFor={`ext-${name}`}>{name}{spec.required ? "" : " (optional)"}</FieldLabel>
                {spec.type === "list" || spec.type === "json" ? (
                  <textarea id={`ext-${name}`} className="field cut-sm min-h-24 w-full font-mono text-sm" value={typeof values[name] === "string" ? (values[name] as string) : ""} placeholder={spec.type === "list" ? "One item per line" : "{ }"} onChange={(e) => setValues({ ...values, [name]: e.target.value })} />
                ) : spec.type === "asset" ? (
                  <div className="grid gap-2">
                    <Select id={`ext-${name}`} ariaLabel={name} value={typeof values[name] === "string" ? (values[name] as string) : ""} emptyLabel={(pickable[spec.accept ?? "image"] ?? []).length ? "Choose from your library" : "Nothing in your library yet"} options={pickable[spec.accept ?? "image"] ?? []} onChange={(next) => setValues({ ...values, [name]: next })} />
                    <div>
                      <input type="file" hidden aria-label={`Upload for ${name}`} data-extension-upload={name} accept={spec.accept === "audio" ? "audio/mpeg,audio/wav,audio/mp4,audio/aac,.mp3,.wav,.m4a" : spec.accept === "video" ? "video/mp4,video/webm,video/quicktime" : "image/png,image/jpeg,image/webp"} onChange={(e) => { void uploadFor(name, spec.accept ?? "image", e.target.files?.[0]); e.target.value = ""; }} />
                      <button type="button" className="btn-outline cut-sm label min-h-11 px-3 text-xs" disabled={uploadingFor !== null} onClick={() => (document.querySelector(`[data-extension-upload="${name}"]`) as HTMLInputElement | null)?.click()}>{uploadingFor === name ? "Adding…" : "Upload a file"}</button>
                      <span className="ml-3 text-xs text-muted">{spec.accept === "audio" ? "Saved to Assets, Audio." : spec.accept === "video" ? "Saved with your uploaded clips." : "Saved to Assets, References."}</span>
                    </div>
                  </div>
                ) : spec.options?.length ? (
                  <Select id={`ext-${name}`} ariaLabel={name} value={typeof values[name] === "string" ? (values[name] as string) : ""} emptyLabel="Choose" options={spec.options.map((o) => ({ value: String(o), label: String(o) }))} onChange={(next) => setValues({ ...values, [name]: next })} />
                ) : (
                  <input id={`ext-${name}`} type={spec.type === "number" ? "number" : "text"} className="field cut-sm w-full" value={typeof values[name] === "string" ? (values[name] as string) : ""} onChange={(e) => setValues({ ...values, [name]: e.target.value })} />
                )}
                {spec.description ? <p className="mt-1 text-xs text-muted">{spec.description}</p> : null}
              </div>
            )) : null}
            {perSecond ? (
              <div>
                <FieldLabel htmlFor="extension-seconds">Seconds</FieldLabel>
                <input id="extension-seconds" type="number" min={1} max={600} className="field cut-sm w-28 font-mono" value={seconds} onChange={(e) => setSeconds(e.target.value)} />
              </div>
            ) : null}
            {tool ? <PriceLine estimate={quoteFor(tool.cost, perSecond ? secondsNum : 0)} /> : null}
            {unpriced ? (
              <label className="flex min-h-11 items-center gap-3">
                <input type="checkbox" className="h-5 w-5 accent-[var(--hot)]" checked={unpricedOk} onChange={(e) => setUnpricedOk(e.target.checked)} />
                <span className="text-sm">Run it without a price</span>
              </label>
            ) : null}
            <div>
              <button type="submit" className="btn-primary cut label inline-flex min-h-11 items-center justify-center px-6 text-sm" disabled={!ready || busy || job?.status === "queued" || job?.status === "running"}>Let it rip</button>
            </div>
          </form>
          </>
        )}
        {job ? (
          <div aria-label="Result" className="panel flex flex-col gap-2 p-4">
            <h3 className="heading text-base">Result</h3>
            <p className="label text-xs" data-extension-status={job.status} role="status">{OUTCOME[job.status]}{job.status === "running" || job.status === "queued" ? ` · ${job.progress?.label || "running the tool"}` : ""}</p>
            {job.status === "running" || job.status === "queued" ? (
              <div>
                <button type="button" className="btn-outline cut-sm label min-h-11 px-3 text-xs" data-extension-stop="" onClick={() => void sendJson(`/api/jobs/${job.id}`, "POST", { action: "cancel" })}>Stop</button>
              </div>
            ) : null}
            {job.status === "failed" || job.status === "cancelled" ? <ErrorLine message={job.error?.message ?? "The tool did not finish."} hint={job.error?.hint ?? "Try again."} /> : null}
            {question && job.status === "running" ? <QuestionForm question={question} answers={answers} setAnswers={setAnswers} onAnswer={(action) => { void sendJson("/api/extensions/question", "POST", { job: job.id, action, ...(action === "accept" ? { content: answers } : {}) }); setQuestion(null); setAnswers({}); }} /> : null}
            {result?.text ? <p className="whitespace-pre-wrap text-sm" data-extension-text="">{result.text}</p> : null}
            {(result?.assetIds?.length ? result.assetIds : result?.assetId ? [result.assetId] : []).map((id) => (
              <div key={id} className="grid gap-2" data-extension-asset={id}>
                {tool?.produces === "image" ? <img src={`/api/media/${id}`} alt={`${tool.label} result`} className="w-full" /> : null}
                {tool?.produces === "video" ? <video src={`/api/media/${id}`} controls preload="metadata" className="w-full" aria-label={`${tool.label} result`} /> : null}
                {tool?.produces === "audio" ? <audio src={`/api/media/${id}`} controls className="w-full" aria-label={`${tool.label} result`} /> : null}
                <div className="flex flex-wrap gap-2">
                  <a className="btn-outline cut label inline-flex min-h-11 items-center px-4 text-xs" href={`/api/media/${id}?download=1`}>Download</a>
                  <a className="btn-outline cut label inline-flex min-h-11 items-center px-4 text-xs" href={tool?.produces === "audio" ? "/library/audio" : "/library/generated"}>{tool?.produces === "audio" ? "Open in Audio" : "Open in Generated"}</a>
                </div>
              </div>
            ))}
            {result?.html ? <iframe title={`${tool?.label ?? "Tool"} page`} data-extension-html="" sandbox="allow-scripts" srcDoc={pageDoc(result.html)} className="h-80 w-full border border-line bg-white" /> : null}
          </div>
        ) : null}
      <p className="text-sm text-muted">What each field of a tool means is in the guide: <Link className="underline" href="/guide/connect#tool-fields">tool fields</Link>.</p>
      </section>
      ) : null}
    </div>
  );
}
