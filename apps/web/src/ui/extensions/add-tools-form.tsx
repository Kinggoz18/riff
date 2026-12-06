"use client";

import { useState } from "react";
import type { ExtensionInput } from "@riff/core";
import { ErrorLine, FieldLabel } from "@/ui/fields";
import { Select } from "@/ui/select";
import { sendJson } from "@/settings/api";

type Makes = "text" | "image" | "audio" | "video";
type FoundTool = { tool: string; label: string; description: string; inputs: Record<string, ExtensionInput> };
type FoundServer = { name: string; server: { command: string; args?: string[]; env?: Record<string, string> }; tools: FoundTool[] };

const MAKES: Array<{ value: Makes; label: string }> = [
  { value: "text", label: "Text" },
  { value: "image", label: "A picture" },
  { value: "audio", label: "A sound" },
  { value: "video", label: "A clip" },
];

/** A first guess from the tool's name, which the person can change. A description often names what the tool reads, so it is not used. */
function guessMakes(tool: FoundTool): Makes {
  const name = tool.tool.toLowerCase();
  if (/video|clip|animat/.test(name)) return "video";
  if (/audio|sound|speech|voice|music|speak/.test(name)) return "audio";
  if (/image|picture|photo|poster|draw|render|logo/.test(name)) return "image";
  return "text";
}

/**
 * Add tools from another app without editing a file: paste the server's entry, Riff starts it and reads its tools, and the
 * person ticks the ones to add and says what each makes. The chosen tools are written to extensions.json.
 */
export function AddToolsForm({ onAdded, onCancel }: { onAdded: (note: string) => void; onCancel: () => void }) {
  const [entry, setEntry] = useState("");
  const [servers, setServers] = useState<FoundServer[] | null>(null);
  const [picked, setPicked] = useState<Record<string, Makes>>({});
  const [busy, setBusy] = useState<"find" | "add" | null>(null);
  const [error, setError] = useState<{ message: string; hint?: string } | null>(null);
  const keyOf = (server: number, tool: string) => `${server}:${tool}`;
  const count = Object.keys(picked).length;

  async function find() {
    setBusy("find");
    setError(null);
    setPicked({});
    const got = await sendJson<{ servers: FoundServer[] }>("/api/extensions/tools/find", "POST", { entry });
    setBusy(null);
    if (!got.ok) { setServers(null); setError({ message: got.message, hint: got.hint }); return; }
    setServers(got.data.servers);
    if (!got.data.servers.some((row) => row.tools.length)) setError({ message: "That server offers no tools.", hint: "Check the entry and try again." });
  }

  async function add() {
    if (!servers) return;
    setBusy("add");
    setError(null);
    let added = 0;
    for (const [index, row] of servers.entries()) {
      const tools = row.tools.filter((tool) => picked[keyOf(index, tool.tool)]).map((tool) => ({ tool: tool.tool, label: tool.label, inputs: tool.inputs, produces: picked[keyOf(index, tool.tool)] }));
      if (!tools.length) continue;
      const got = await sendJson<{ added: string[] }>("/api/extensions/tools", "POST", { server: row.server, tools });
      if (!got.ok) { setBusy(null); setError({ message: got.message, hint: got.hint }); return; }
      added += got.data.added.length;
    }
    setBusy(null);
    onAdded(`${added} ${added === 1 ? "tool" : "tools"} added.`);
  }

  return (
    <form className="panel grid gap-4 p-4" data-add-tools-form="" aria-label="Add a tool" onSubmit={(e) => { e.preventDefault(); if (count && !busy) void add(); }}>
      <div>
        <h3 className="heading text-base">Add a tool</h3>
        <p className="mt-1 text-sm text-muted">Paste the server entry from the tool&apos;s instructions: the mcpServers block, or the command that starts it. Riff starts the server once to read its tools. No tool is run.</p>
      </div>
      <div>
        <FieldLabel htmlFor="tool-entry">Server entry</FieldLabel>
        <textarea id="tool-entry" className="field min-h-28 w-full font-mono text-sm" value={entry} spellCheck={false} placeholder={'{ "mcpServers": { "posters": { "command": "node", "args": ["/path/to/server.js"] } } }'} onChange={(e) => { setEntry(e.target.value); setServers(null); }} />
      </div>
      <div>
        <button type="button" className="btn-outline label min-h-11 px-4 text-xs" disabled={!entry.trim() || busy !== null} onClick={() => void find()}>{busy === "find" ? "Reading its tools…" : "Find tools"}</button>
      </div>
      {servers?.map((row, index) => row.tools.length ? (
        <fieldset key={`${index}:${row.name}`} className="grid gap-3" data-found-tools={row.name}>
          <legend className="label">{servers.length > 1 ? `Tools on ${row.name}` : "Tools on that server"}</legend>
          {row.tools.map((tool) => {
            const key = keyOf(index, tool.tool);
            const on = key in picked;
            return (
              <div key={key} className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_180px] sm:items-center">
                <label className="flex min-h-11 items-start gap-3">
                  <input type="checkbox" className="mt-1 h-5 w-5 flex-none accent-[var(--hot)]" checked={on} onChange={(e) => setPicked((current) => { const next = { ...current }; if (e.target.checked) next[key] = guessMakes(tool); else delete next[key]; return next; })} />
                  <span className="min-w-0">
                    <span className="block text-sm">{tool.label}</span>
                    {tool.description ? <span className="block text-xs text-muted">{tool.description}</span> : null}
                  </span>
                </label>
                {on ? <Select id={`tool-makes-${index}-${tool.tool}`} ariaLabel={`What ${tool.label} makes`} value={picked[key]!} options={MAKES} onChange={(next) => setPicked((current) => ({ ...current, [key]: next as Makes }))} /> : null}
              </div>
            );
          })}
        </fieldset>
      ) : null)}
      {error ? <ErrorLine message={error.message} hint={error.hint ?? ""} /> : null}
      <div className="flex flex-wrap gap-2">
        <button type="submit" className="btn-primary label min-h-11 px-6 text-sm" disabled={!count || busy !== null}>{busy === "add" ? "Adding…" : count > 1 ? `Add ${count} tools` : "Add tool"}</button>
        <button type="button" className="btn-outline label min-h-11 px-4 text-xs" onClick={onCancel}>Cancel</button>
      </div>
      <p className="text-xs text-muted">An added tool shows No price listed and asks before each run. Set a price, or let an input take a picture from your library, in extensions.json in your data folder.</p>
    </form>
  );
}
