"use client";

import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { ChevronIcon } from "./nav-icons";

/** `disabled`: shown, but locked; choosing it does nothing. `icon`: a small picture before the words, shown in the list and once chosen. */
export type SelectOption = { value: string; label: string; disabled?: boolean; icon?: ReactNode };

export function Select({
  id,
  value,
  options,
  disabled,
  onChange,
  emptyLabel = "Select",
  mono = false,
  ariaLabel,
  className,
  inputValue,
  onInputChange,
}: {
  id: string;
  value: string;
  options: SelectOption[];
  disabled?: boolean;
  onChange: (value: string) => void;
  emptyLabel?: string;
  mono?: boolean;
  ariaLabel?: string;
  className?: string;
  inputValue?: string;
  onInputChange?: (value: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ top?: number; bottom?: number; left: number; width: number; maxHeight: number } | null>(null);
  const listId = useId();
  const [active, setActive] = useState(0);
  const typed = useRef({ text: "", at: 0 });
  const rootRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const selected = options.find((opt) => opt.value === value);
  const display = selected?.label ?? emptyLabel;

  function place(btn: Element) {
    const r = btn.getBoundingClientRect();
    const maxH = 240;
    const gap = 4;
    const margin = 8;
    const below = window.innerHeight - r.bottom - gap - margin;
    const above = r.top - gap - margin;
    const openUp = below < Math.min(maxH, 160) && above > below;
    const left = Math.min(Math.max(8, r.left), Math.max(8, window.innerWidth - r.width - 8));
    const maxHeight = Math.max(96, Math.min(maxH, openUp ? above : below));
    return openUp
      ? { bottom: window.innerHeight - r.top + gap, left, width: r.width, maxHeight }
      : { top: r.bottom + gap, left, width: r.width, maxHeight };
  }

  useEffect(() => {
    if (!open) return;
    const btn = onInputChange ? rootRef.current : rootRef.current?.querySelector("button");
    if (btn) setPos(place(btn));
    const onDoc = (e: MouseEvent) => {
      const t = e.target as Node;
      if (rootRef.current?.contains(t) || listRef.current?.contains(t)) return;
      setOpen(false);
    };
    const onReposition = () => {
      const el = onInputChange ? rootRef.current : rootRef.current?.querySelector("button");
      if (!el) return;
      setPos(place(el));
    };
    document.addEventListener("mousedown", onDoc);
    window.addEventListener("resize", onReposition);
    document.addEventListener("scroll", onReposition, true);
    return () => {
      document.removeEventListener("mousedown", onDoc);
      window.removeEventListener("resize", onReposition);
      document.removeEventListener("scroll", onReposition, true);
    };
  }, [open, onInputChange]);

  useEffect(() => { if (disabled) setOpen(false); }, [disabled]);
  useEffect(() => { if (open) listRef.current?.querySelector(`[data-index="${active}"]`)?.scrollIntoView({ block: "nearest" }); }, [active, open, pos]);
  function openList(index = Math.max(0, options.findIndex(option => option.value === value))) {
    setActive(index); setOpen(true); typed.current = { text: "", at: 0 };
  }
  function commit(index: number) {
    const option = options[index];
    if (option?.disabled) return;
    if (option) {
      onChange(option.value);
      // Lets a form around it notice a choice, as it notices typing, without each caller wiring it.
      if (option.value !== value) rootRef.current?.dispatchEvent(new Event("riff:select-change", { bubbles: true }));
    }
    setOpen(false); rootRef.current?.querySelector(onInputChange ? "input" : "button")?.focus();
  }
  function onKey(event: KeyboardEvent) {
    if (disabled) return;
    if (event.key === "Escape" && open) { event.preventDefault(); event.stopPropagation(); setOpen(false); rootRef.current?.querySelector(onInputChange ? "input" : "button")?.focus(); return; }
    if (event.key === "Tab") { setOpen(false); return; }
    if (!options.length) return;
    if (["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) {
      event.preventDefault();
      if (event.key === "Home") openList(0);
      else if (event.key === "End") openList(options.length - 1);
      else if (!open) openList();
      else setActive(index => (index + (event.key === "ArrowDown" ? 1 : -1) + options.length) % options.length);
      return;
    }
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      if (open) commit(active); else openList();
      return;
    }
    if (event.key.length === 1 && !event.metaKey && !event.ctrlKey && !event.altKey) {
      event.preventDefault();
      const now = Date.now();
      const buffer = now - typed.current.at < 700 ? typed.current.text + event.key.toLowerCase() : event.key.toLowerCase();
      typed.current = { text: buffer, at: now };
      const search = [...buffer].every(char => char === buffer[0]) ? buffer[0]! : buffer;
      const start = open ? active : Math.max(0, options.findIndex(option => option.value === value));
      for (let n = 1; n <= options.length; n++) {
        const index = (start + n) % options.length;
        if (options[index]!.label.toLowerCase().startsWith(search)) { setActive(index); setOpen(true); break; }
      }
    }
  }

  return (
    <div ref={rootRef} className={onInputChange ? "relative flex min-w-0" : "relative"} onBlur={event => {
      if (!rootRef.current?.contains(event.relatedTarget) && !listRef.current?.contains(event.relatedTarget)) setOpen(false);
    }}>
      {onInputChange ? <input
        id={id}
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        aria-activedescendant={open && options.length ? `${listId}-${active}` : undefined}
        aria-label={ariaLabel}
        autoComplete="off"
        spellCheck={false}
        disabled={disabled}
        className="field cut-sm w-full min-w-0 flex-1 font-mono text-sm"
        placeholder={emptyLabel}
        value={inputValue}
        onChange={event => { onInputChange(event.target.value); setOpen(true); setActive(0); }}
        onKeyDown={event => {
          if (["ArrowDown", "ArrowUp", "Escape", "Tab"].includes(event.key) || (open && event.key === "Enter")) onKey(event);
        }}
      /> : null}
      <button
        type="button"
        id={onInputChange ? `${id}-options` : id}
        role={onInputChange ? undefined : "combobox"}
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        aria-activedescendant={!onInputChange && open && options.length ? `${listId}-${active}` : undefined}
        onKeyDown={onKey}
        aria-haspopup="listbox"
        aria-label={onInputChange ? `${ariaLabel ?? id} options` : ariaLabel}
        disabled={disabled}
        className={`field field-select cut-sm flex ${onInputChange ? "w-11 shrink-0" : "w-full"} items-center gap-3 text-left text-sm ${mono ? "font-mono" : ""} ${className ?? ""}`}
        onClick={() => {
          if (!disabled) { if (open) setOpen(false); else openList(); }
        }}
      >
        {onInputChange ? null : <>{selected?.icon ? <span className="select-icon" aria-hidden="true">{selected.icon}</span> : null}<span className={`min-w-0 flex-1 truncate ${selected ? "" : "text-muted"}`} data-select-prompt={selected ? undefined : ""} title={typeof display === "string" ? display : undefined}>{display}</span></>}
        <ChevronIcon className="shrink-0 text-muted" />
      </button>
      {open && pos
        ? createPortal(
            <ul
              ref={listRef}
              id={listId}
              role="listbox"
              aria-labelledby={id}
              onKeyDown={onKey}
              className="panel cut-sm fixed z-50 overflow-auto py-1"
              style={{ top: pos.top, bottom: pos.bottom, left: pos.left, width: pos.width, maxHeight: pos.maxHeight }}
            >
              {onInputChange && options.length === 0 ? <li className="px-3.5 py-2.5 text-sm text-muted" role="presentation">No checked models. Test the provider key in Keys.</li> : null}
              {options.map((opt, index) => {
                const on = opt.value === value;
                return (
                  <li role="presentation" key={opt.value || "__empty"}>
                    <button
                      type="button"
                      role="option"
                      id={`${listId}-${index}`}
                      data-index={index}
                      tabIndex={-1}
                      onMouseEnter={() => setActive(index)}
                      aria-selected={on}
                      aria-disabled={opt.disabled || undefined}
                      data-value={opt.value}
                      className={`min-h-11 w-full ${index === active ? "bg-surface-2" : ""} px-3.5 py-2.5 text-left text-sm hover:bg-[color:var(--surface-2)] ${mono ? "font-mono" : ""} ${on ? "text-hot" : ""} ${opt.disabled ? "cursor-not-allowed text-muted" : ""}`}
                      onClick={() => {
                        commit(index);
                      }}
                    >
                      {opt.disabled ? <span className="flex items-center justify-between gap-3"><span>{opt.label}</span><LockGlyph /></span> : opt.icon ? <span className="flex items-center gap-3"><span className="select-icon" aria-hidden="true">{opt.icon}</span><span>{opt.label}</span></span> : opt.label}
                    </button>
                  </li>
                );
              })}
            </ul>,
            rootRef.current?.closest("dialog") ?? document.body,
          )
        : null}
    </div>
  );
}

/** Marks a locked option: shown, but waiting on something (credit, for a model). In a sentence that says so, it is decorative. */
export function LockGlyph({ decorative = false }: { decorative?: boolean }) {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" className="lock-glyph shrink-0" {...(decorative ? { "aria-hidden": true } : { "aria-label": "Locked", role: "img" })}>
      <rect x="5" y="11" width="14" height="10" rx="2" />
      <path d="M8 11V8a4 4 0 0 1 8 0v3" />
    </svg>
  );
}
