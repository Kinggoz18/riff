"use client";

import { useRouter } from "next/navigation";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { Dialog } from "@/ui/dialog";
import { getJson } from "@/settings/api";
import { SearchIcon } from "@/ui/nav-icons";
import { queueIdea, queuePromptOnly } from "@/ui/generate/handoff";
import { billingRouteHidden, keyRouteHidden, linkState, budgetRouteHidden, ownSettingsRouteHidden, supportRouteHidden } from "@riff/core";
import { deployment } from "@/brand";

type Command = { id: string; group: "Start" | "Go to" | "Settings" | "Help" | "Your media"; label: string; hint?: string; href: string; words?: string; before?: () => void };

const ALL_COMMANDS: Command[] = [
  { id: "home", group: "Go to", label: "Home", href: "/", words: "start quick prompt" },
  { id: "create-video", group: "Go to", label: "Create a video", href: "/generate?output=video", words: "generate clip shot" },
  { id: "create-image", group: "Go to", label: "Create an image", href: "/generate?output=still", words: "generate still picture photo" },
  { id: "recast", group: "Go to", label: "Recast", href: "/recast", words: "swap motion transfer cast outfit product" },
  { id: "planner", group: "Go to", label: "Planner", href: "/planner", words: "storyboard shots script short film" },
  { id: "editor", group: "Go to", label: "Editor", href: "/editor", words: "timeline trim cut export" },
  { id: "assets", group: "Go to", label: "Assets", hint: "References", href: "/library", words: "library uploads media" },
  { id: "generated", group: "Go to", label: "Generated media", hint: "Assets", href: "/library/generated", words: "library clips stills" },
  { id: "characters", group: "Go to", label: "Characters", hint: "Assets", href: "/library/avatars", words: "avatars cast sheet" },
  { id: "history", group: "Go to", label: "History", hint: "Jobs and spend", href: "/usage", words: "usage spent cost ledger jobs" },
  { id: "keys", group: "Settings", label: "Provider keys", href: "/settings/keys", words: "fal replicate api" },
  { id: "appearance", group: "Settings", label: "Appearance", href: "/settings/appearance", words: "light dark mode theme system colours colors" },
  { id: "storage", group: "Settings", label: "Storage", href: "/settings/storage", words: "bucket disk s3 r2" },
  { id: "models", group: "Settings", label: "Models and presets", href: "/settings/models", words: "low medium high custom" },
  { id: "budget", group: "Settings", label: "Spend limits", href: "/settings/budget", words: "budget caps" },
  { id: "extensions", group: "Settings", label: "Extensions and MCP", href: "/settings/extensions", words: "mcp connect tools apps" },
  { id: "quality", group: "Settings", label: "Quality", href: "/settings/quality", words: "reshoots retries weak motion" },
  { id: "advanced", group: "Settings", label: "Advanced settings", href: "/settings/advanced", words: "retention automatic routing choose models for me" },
  { id: "guide", group: "Help", label: "Guide", href: "/guide", words: "help how docs" },
  { id: "catalog", group: "Help", label: "Tools and features", href: "/explore", words: "explore catalog" },
  { id: "contact", group: "Help", label: "Contact us", href: "/contact", words: "support help email ticket problem billing" },
];

/** What this deployment offers: a hidden tool's commands are left out, and so are pages it does not serve (Keys, Plan, Storage). */
const COMMANDS: Command[] = ALL_COMMANDS.filter(command => linkState(deployment, command.href) !== "hidden" && !keyRouteHidden(deployment, command.href) && !billingRouteHidden(deployment, command.href) && !budgetRouteHidden(deployment, command.href) && !ownSettingsRouteHidden(deployment, command.href) && !supportRouteHidden(deployment, command.href, "GET"));
const CAN_PLAN = linkState(deployment, "/planner") !== "hidden";

type MediaHit = { id: string; name: string; kind: string; assetIds: string[] };

function matches(command: Command, query: string) {
  const text = `${command.label} ${command.hint ?? ""} ${command.words ?? ""}`.toLowerCase();
  return query.split(/\s+/).every(word => text.includes(word));
}

export function CommandPalette({ onClose }: { onClose: () => void }) {
  const router = useRouter();
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const [media, setMedia] = useState<Command[]>([]);
  const [mediaState, setMediaState] = useState<"idle" | "loading" | "error">("idle");
  const listId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const trimmed = query.trim().toLowerCase();

  useEffect(() => {
    if (trimmed.length < 2) { setMedia([]); setMediaState("idle"); return; }
    const controller = new AbortController();
    setMediaState("loading");
    const timer = setTimeout(() => {
      const q = encodeURIComponent(trimmed);
      void Promise.all([
        getJson<{ items: MediaHit[] }>(`/api/library/generated?q=${q}&limit=5`, { signal: controller.signal }),
        getJson<{ items: MediaHit[] }>(`/api/library/references?q=${q}&limit=5`, { signal: controller.signal }),
      ]).then(([generated, references]) => {
        if (controller.signal.aborted) return;
        if (!generated.ok && !references.ok) { setMediaState("error"); setMedia([]); return; }
        const rows: Command[] = [
          ...(generated.ok ? generated.data.items : []).map(row => ({ id: `g-${row.id}`, group: "Your media" as const, label: row.name, hint: row.kind === "clip" ? "Clip" : "Image", href: `/library/generated?id=${encodeURIComponent(row.id)}` })),
          ...(references.ok ? references.data.items : []).map(row => ({ id: `r-${row.id}`, group: "Your media" as const, label: row.name, hint: "Reference", href: `/library?id=${encodeURIComponent(row.id)}` })),
        ];
        setMedia(rows);
        setMediaState("idle");
      }).catch(() => { if (!controller.signal.aborted) setMediaState("error"); });
    }, 180);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [trimmed]);

  const typed = query.trim();
  // A sentence starts Create with those words; /plan, /edit and /recast open those tools with them (/plan only where the
  // deployment has the Planner).
  const start = useMemo<Command[]>(() => {
    const slash = /^\/(plan|edit|recast)\b\s*(.*)$/i.exec(typed);
    if (slash) {
      const rest = slash[2]!.trim();
      const tool = slash[1]!.toLowerCase();
      // Without the Planner, /plan makes the words in Create instead.
      if (tool === "plan" && !CAN_PLAN) return rest ? [{ id: "start-create", group: "Start", label: `Make this in Create: ${rest}`, href: "/generate", before: () => queuePromptOnly(rest) }] : [];
      if (tool === "plan") return [{ id: "start-plan", group: "Start", label: rest ? `Plan: ${rest}` : "Plan a short", href: "/planner", before: () => { if (rest) queueIdea(rest); } }];
      if (tool === "edit") return [{ id: "start-edit", group: "Start", label: "Open the Editor", href: "/editor" }];
      return [{ id: "start-recast", group: "Start", label: "Open Recast", href: "/recast" }];
    }
    if (/\s/.test(typed) && typed.length >= 8) return [{ id: "start-create", group: "Start", label: `Make this in Create: ${typed}`, href: "/generate", before: () => queuePromptOnly(typed) }];
    return [];
  }, [typed]);
  const results = useMemo(() => [...start, ...(trimmed && !trimmed.startsWith("/") ? COMMANDS.filter(command => matches(command, trimmed)) : trimmed ? [] : COMMANDS), ...media], [start, trimmed, media]);
  useEffect(() => setActive(0), [trimmed]);
  const safeActive = Math.min(active, Math.max(0, results.length - 1));

  function go(command: Command | undefined) {
    if (!command) return;
    command.before?.();
    onClose();
    router.push(command.href);
  }

  function onKeyDown(event: React.KeyboardEvent) {
    if (event.key === "ArrowDown") { event.preventDefault(); setActive(i => (results.length ? (i + 1) % results.length : 0)); }
    else if (event.key === "ArrowUp") { event.preventDefault(); setActive(i => (results.length ? (i - 1 + results.length) % results.length : 0)); }
    else if (event.key === "Home") { event.preventDefault(); setActive(0); }
    else if (event.key === "End") { event.preventDefault(); setActive(Math.max(0, results.length - 1)); }
    else if (event.key === "Enter") { event.preventDefault(); go(results[safeActive]); }
  }

  useEffect(() => {
    document.getElementById(`${listId}-${safeActive}`)?.scrollIntoView({ block: "nearest" });
  }, [listId, safeActive]);

  let lastGroup = "";
  return (
    <Dialog label="Search RIFF Studio" className="palette-dialog" onClose={onClose}>
      <div className="palette panel cut">
        <div className="palette-input">
          <SearchIcon />
          <input
            ref={inputRef}
            data-dialog-initial=""
            className="min-w-0 flex-1 bg-transparent font-mono text-sm outline-none placeholder:text-muted"
            placeholder="Search, or describe what to make"
            aria-label="Search"
            role="combobox"
            aria-expanded="true"
            aria-controls={listId}
            aria-activedescendant={results.length ? `${listId}-${safeActive}` : undefined}
            aria-autocomplete="list"
            value={query}
            onChange={event => setQuery(event.target.value)}
            onKeyDown={onKeyDown}
          />
          <button type="button" className="palette-esc label" onClick={onClose}>Close</button>
        </div>
        <ul id={listId} role="listbox" aria-label="Results" className="palette-list">
          {results.map((command, index) => {
            const heading = command.group !== lastGroup ? command.group : null;
            lastGroup = command.group;
            return (
              <li key={command.id} role="presentation">
                {heading ? <p className="palette-group label" aria-hidden="true">{heading}</p> : null}
                <div
                  id={`${listId}-${index}`}
                  role="option"
                  aria-selected={index === safeActive}
                  className={index === safeActive ? "palette-option palette-option-on" : "palette-option"}
                  onMouseMove={() => setActive(index)}
                  onClick={() => go(command)}
                >
                  <span className="truncate">{command.label}</span>
                  {command.hint ? <span className="label ml-auto shrink-0 text-[11px] text-muted">{command.hint}</span> : null}
                </div>
              </li>
            );
          })}
        </ul>
        <p className="palette-foot font-mono text-xs text-muted" role="status">
          {mediaState === "loading" ? "Searching your media…" : mediaState === "error" ? "Your media could not be searched. Try again." : results.length === 0 ? "Nothing matches. Try a tool name or a file name." : "↑ ↓ to move · Enter to open · Esc to close"}
        </p>
      </div>
    </Dialog>
  );
}
