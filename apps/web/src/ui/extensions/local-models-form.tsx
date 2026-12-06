"use client";

import { useState } from "react";
import type { LocalModel, LocalModelKind } from "@riff/core";
import { ErrorLine, FieldLabel } from "@/ui/fields";
import { Select } from "@/ui/select";
import { sendJson } from "@/settings/api";

export type LocalProvider = { id: string; name: string; address: string; models: LocalModel[] };
type Row = { id: string; does: LocalModelKind };

const KINDS: Array<{ value: LocalModelKind; label: string }> = [
  { value: "text", label: "Writes text" },
  { value: "vision", label: "Reads pictures" },
  { value: "image", label: "Makes pictures" },
  { value: "video", label: "Makes clips" },
];

/** What each kind is used for, in the words Settings, Models uses. */
const USED_FOR: Record<LocalModelKind, string> = {
  text: "Planner",
  vision: "Planner, QA vision and Describe",
  image: "Image",
  video: "Video preview and Video final",
};

/** A first guess from the model's name, which the person can change. */
function guessKind(name: string): LocalModelKind {
  const n = name.toLowerCase();
  if (/video|t2v|i2v|animate/.test(n)) return "video";
  if (/vision|[-_.]vl\b|multimodal/.test(n)) return "vision";
  if (/diffusion|image|t2i/.test(n)) return "image";
  return "text";
}

/**
 * Add or change the models served on this computer. The person gives an address; Riff asks the server which models it has,
 * and they tick the ones to use and say what each does. Saving writes the extension and turns it on.
 */
export function LocalModelsForm({ editing, onSaved, onCancel }: { editing: LocalProvider | null; onSaved: (note: string) => void; onCancel: () => void }) {
  const [name, setName] = useState(editing?.name ?? "My computer");
  const [address, setAddress] = useState(editing?.address ?? "");
  const [key, setKey] = useState("");
  const [rows, setRows] = useState<Row[]>(editing?.models.map((model) => ({ id: model.id, does: model.does })) ?? []);
  const [found, setFound] = useState<string[] | null>(null);
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState<"find" | "save" | null>(null);
  const [error, setError] = useState<{ message: string; hint?: string } | null>(null);

  const chosen = new Set(rows.map((row) => row.id));
  const add = (id: string) => { const clean = id.trim(); if (clean && !chosen.has(clean)) setRows((current) => [...current, { id: clean, does: guessKind(clean) }]); };
  const remove = (id: string) => setRows((current) => current.filter((row) => row.id !== id));

  async function find() {
    setBusy("find");
    setError(null);
    const got = await sendJson<{ models: string[] }>("/api/extensions/local/models", "POST", { address, key, id: editing?.id });
    setBusy(null);
    if (!got.ok) { setFound(null); setError({ message: got.message, hint: got.hint }); return; }
    setFound(got.data.models);
    if (!got.data.models.length) setError({ message: "That server lists no models.", hint: "Load a model on it, or add one by name below." });
  }

  async function save() {
    setBusy("save");
    setError(null);
    // What a model takes beyond its kind is kept from the saved list, so an edit here never drops it.
    const kept = new Map((editing?.models ?? []).map((model) => [model.id, model]));
    const models = rows.map((row) => ({ ...(kept.get(row.id)?.does === row.does ? kept.get(row.id) : {}), id: row.id, name: kept.get(row.id)?.name ?? row.id, does: row.does }));
    const got = await sendJson<{ id: string; name: string; models: number }>("/api/extensions/local", "POST", { id: editing?.id, name, address, key, models });
    setBusy(null);
    if (!got.ok) { setError({ message: got.message, hint: got.hint }); return; }
    onSaved(`${got.data.name} is on with ${got.data.models} ${got.data.models === 1 ? "model" : "models"}. Choose them in Settings, Models, under Custom.`);
  }

  return (
    <form className="panel grid gap-4 p-4" data-local-models-form="" aria-label={editing ? `Edit ${editing.name}` : "Add local models"} onSubmit={(e) => { e.preventDefault(); if (rows.length && address.trim() && !busy) void save(); }}>
      <div>
        <h3 className="heading text-base">{editing ? `Edit ${editing.name}` : "Add local models"}</h3>
        <p className="mt-1 text-sm text-muted">Use models running on this computer or your network. Nothing is sent to a provider and nothing is paid for.</p>
      </div>
      <div>
        <FieldLabel htmlFor="local-address">Address of your model server</FieldLabel>
        <div className="flex flex-wrap gap-2">
          <input id="local-address" className="field min-w-0 flex-1 font-mono" value={address} placeholder="http://127.0.0.1:8080/v1" autoComplete="off" spellCheck={false} onChange={(e) => { setAddress(e.target.value); setFound(null); }} />
          <button type="button" className="btn-outline label min-h-11 px-4 text-xs" disabled={!address.trim() || busy !== null} onClick={() => void find()}>{busy === "find" ? "Looking…" : "Find models"}</button>
        </div>
        <p className="mt-1 text-xs text-muted">The address the server shows when it starts. It usually ends in /v1.</p>
      </div>
      {found?.length ? (
        <fieldset className="grid gap-1" data-local-found="">
          <legend className="label">Models on that server</legend>
          {found.map((id) => (
            <label key={id} className="flex min-h-11 items-center gap-3">
              <input type="checkbox" className="h-5 w-5 accent-[var(--hot)]" checked={chosen.has(id)} onChange={(e) => (e.target.checked ? add(id) : remove(id))} />
              <span className="font-mono text-sm">{id}</span>
            </label>
          ))}
        </fieldset>
      ) : null}
      <div>
        <FieldLabel htmlFor="local-model-name">Add a model by name</FieldLabel>
        <div className="flex flex-wrap gap-2">
          <input id="local-model-name" className="field min-w-0 flex-1 font-mono" value={typed} placeholder="The model's name on your server" autoComplete="off" spellCheck={false} onChange={(e) => setTyped(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); add(typed); setTyped(""); } }} />
          <button type="button" className="btn-outline label min-h-11 px-4 text-xs" disabled={!typed.trim()} onClick={() => { add(typed); setTyped(""); }}>Add</button>
        </div>
      </div>
      {rows.length ? (
        <ul className="grid gap-3" aria-label="Models to use" data-local-chosen="">
          {rows.map((row) => (
            <li key={row.id} className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_220px_auto] sm:items-center">
              <div className="min-w-0">
                <p className="truncate font-mono text-sm">{row.id}</p>
                <p className="text-xs text-muted">Used for {USED_FOR[row.does]}.</p>
              </div>
              <Select id={`local-does-${row.id}`} ariaLabel={`What ${row.id} does`} value={row.does} options={KINDS} onChange={(next) => setRows((current) => current.map((item) => (item.id === row.id ? { ...item, does: next as LocalModelKind } : item)))} />
              <button type="button" className="btn-quiet min-h-11 px-3 text-sm" aria-label={`Remove ${row.id}`} onClick={() => remove(row.id)}>Remove</button>
            </li>
          ))}
        </ul>
      ) : <p className="text-sm text-muted">No models chosen yet. Find the models on your server, or add one by name.</p>}
      <details>
        <summary className="label cursor-pointer text-muted">Name and key</summary>
        <div className="mt-3 grid gap-3">
          <div>
            <FieldLabel htmlFor="local-name">Name</FieldLabel>
            <input id="local-name" className="field w-full" value={name} maxLength={40} disabled={Boolean(editing)} onChange={(e) => setName(e.target.value)} />
          </div>
          <div>
            <FieldLabel htmlFor="local-key">Key (only if your server asks for one)</FieldLabel>
            <input id="local-key" type="password" className="field w-full font-mono" value={key} autoComplete="off" placeholder={editing ? "Leave empty to keep the saved key" : "Most local servers need none"} onChange={(e) => setKey(e.target.value)} />
          </div>
        </div>
      </details>
      {error ? <ErrorLine message={error.message} hint={error.hint ?? ""} /> : null}
      <div className="flex flex-wrap gap-2">
        <button type="submit" className="btn-primary label min-h-11 px-6 text-sm" disabled={!rows.length || !address.trim() || busy !== null}>{busy === "save" ? "Saving…" : editing ? "Save" : "Add and turn on"}</button>
        <button type="button" className="btn-outline label min-h-11 px-4 text-xs" onClick={onCancel}>Cancel</button>
      </div>
    </form>
  );
}
