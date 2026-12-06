"use client";

import { useRef, useState, type ReactNode } from "react";
import type { CastItem } from "@riff/core";
import type { GenerateOutput } from "./types";
import { PromptCount } from "@/ui/prompt-count";

export function Composer({ prompt, cap, capFrom = "model", output, busy, onPrompt, onOpenRefs, cast, improve, chip, line, action, blocking }: {
  prompt: string; cap: number; capFrom?: "model" | "riff"; output: GenerateOutput; busy: boolean; onPrompt: (value: string) => void; onOpenRefs: () => void;
  cast: CastItem[]; improve: ReactNode; chip: ReactNode; line: ReactNode; action: ReactNode;
  /** Block the shot, for video: the switch sits in the composer row; its choices are in the layout canvas. */
  blocking?: ReactNode;
}) {
  const input = useRef<HTMLTextAreaElement>(null);
  const [mention, setMention] = useState<string | null>(null);
  const matches = mention === null ? [] : cast.filter(item => item.name.toLowerCase().startsWith(mention.toLowerCase()));
  const names = cast.map(item => `@${item.name}`).sort((a, b) => b.length - a.length);
  const escaped = names.map(name => name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  const mentionPattern = escaped.length ? new RegExp(`(${escaped.join("|")})(?=\\s|[,.!?]|$)`, "gi") : null;
  const parts = mentionPattern ? prompt.split(mentionPattern) : [prompt];
  const hasMentions = parts.length > 1;
  const over = prompt.length > cap;
  return <section className="create-compose" aria-label="Composer">
    <div className="create-prompt-wrap" onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setMention(null); }}>
      {over ? <div className="create-prompt-mirror" aria-hidden="true">{prompt.slice(0, cap)}<mark className="prompt-over">{prompt.slice(cap)}</mark></div>
        : hasMentions ? <div className="create-prompt-mirror" aria-hidden="true">{parts.map((part, index) => index % 2 ? <mark key={index}>{part}</mark> : part)}</div> : null}
      <label htmlFor="generate-prompt" className="sr-only">Prompt</label>
      <textarea ref={input} id="generate-prompt" className="create-prompt" data-mentions={hasMentions || over || undefined} aria-describedby="generate-prompt-count" maxLength={cap} rows={2} placeholder={output === "still" ? "Describe the image you want to create…" : "Describe the video you want to create…"} value={prompt} disabled={busy} onChange={event => {
        onPrompt(event.target.value); const before = event.target.value.slice(0, event.target.selectionStart); setMention(before.match(/@([^@\n]*)$/)?.[1] ?? null);
      }} onKeyDown={event => { if (event.key === "Escape") setMention(null); }} />
      {matches.length ? <div className="create-mentions" role="group" aria-label="Mention cast">{matches.map(item => <button type="button" key={item.id} onClick={() => {
        const pos = input.current?.selectionStart ?? prompt.length; const before = prompt.slice(0, pos).replace(/@[^@\n]*$/, `@${item.name} `); onPrompt(before + prompt.slice(pos)); setMention(null); input.current?.focus();
      }}>{item.name}</button>)}</div> : null}
    </div>
    <div className="create-compose-controls"><button type="button" className="kit-icon" title="Just this take" aria-label="Attach references · Just this take" disabled={busy} onClick={onOpenRefs}>
      <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><path d="m8 13 6-6a3 3 0 1 1 4 4l-8 8a5 5 0 0 1-7-7l9-9m-5 12 7-7" /></svg>
    </button>{improve}{chip}{blocking}<div className="create-compose-action">{action}</div></div>
    <div className="create-compose-line"><PromptCount id="generate-prompt-count" length={prompt.length} cap={cap} from={capFrom} />{line}</div>
  </section>;
}
