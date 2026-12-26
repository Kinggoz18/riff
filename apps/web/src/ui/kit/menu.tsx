"use client";

import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";

/**
 * A disabled item says why in one line, so nothing is greyed out without a reason.
 * `confirm` makes a two-step item: the first press asks with that label, the second runs it.
 */
export type MenuItem = {
  label: string;
  /** A destination opens like a link (and in a new tab with a modifier); `onSelect` then runs only if given. */
  href?: string;
  onSelect?: () => void;
  tone?: "danger";
  disabled?: string | false | null;
  checked?: boolean;
  hint?: string;
  /** A keyboard shortcut, shown as a key and announced through aria-keyshortcuts. */
  shortcut?: string;
  confirm?: string;
};
/** `note`: one quiet line for the whole group, such as why some tools are not shown yet. */
export type MenuGroup = { label?: string; note?: string; items: ReadonlyArray<MenuItem | false | null | undefined> };

type TriggerProps = { ref: (node: HTMLButtonElement | null) => void; "aria-haspopup": "menu"; "aria-expanded": boolean; "aria-controls": string | undefined; onClick: () => void };

/** The one anchored menu behind every ⋯, opened and closed by its own button. */
export function Menu({ label, groups, trigger, align = "end" }: { label: string; groups: ReadonlyArray<MenuGroup>; trigger: (props: TriggerProps) => ReactNode; align?: "start" | "end" }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const button = useRef<HTMLButtonElement | null>(null);
  return (
    <>
      {trigger({ ref: node => { button.current = node; }, "aria-haspopup": "menu", "aria-expanded": open, "aria-controls": open ? id : undefined, onClick: () => setOpen(value => !value) })}
      {open ? <MenuList id={id} label={label} groups={groups} anchor={button.current} align={align} onClose={() => setOpen(false)} /> : null}
    </>
  );
}

/**
 * The menu itself, for a caller that owns the open state (a card's ⋯ that lives in another component). It opens under
 * `anchor`, arrow keys move, Esc and a click outside close it and focus returns to `anchor`. It floats above panes, so a
 * panel's overflow never clips it.
 */
export function MenuList({ id, label, groups, anchor, align = "end", onClose }: { id?: string; label: string; groups: ReadonlyArray<MenuGroup>; anchor: HTMLElement | null; align?: "start" | "end"; onClose: () => void }) {
  const list = useRef<HTMLDivElement | null>(null);
  const menuId = useId();
  const [place, setPlace] = useState<{ top: number; left: number } | null>(null);
  const [armed, setArmed] = useState<string | null>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  /** Where the button stood when the menu was placed beside it. */
  const placedBy = useRef<{ top: number; left: number } | null>(null);

  useLayoutEffect(() => {
    const position = () => {
      const at = anchor?.getBoundingClientRect();
      const node = list.current;
      if (!at || !node) return;
      placedBy.current = { top: at.top, left: at.left };
      const gutter = 8;
      const width = node.offsetWidth;
      const height = node.offsetHeight;
      const wanted = align === "end" ? at.right - width : at.left;
      const left = Math.min(Math.max(gutter, wanted), window.innerWidth - width - gutter);
      const below = at.bottom + 4;
      const top = below + height > window.innerHeight - gutter && at.top - height - 4 > gutter ? at.top - height - 4 : Math.max(gutter, Math.min(below, window.innerHeight - height - gutter));
      setPlace({ top: Math.round(top), left: Math.round(left) });
    };
    position();
    window.addEventListener("resize", position);
    return () => window.removeEventListener("resize", position);
  }, [anchor, align]);

  useEffect(() => {
    const close = (refocus: boolean) => { closeRef.current(); if (refocus) anchor?.focus(); };
    const onDown = (event: MouseEvent) => {
      const target = event.target as Node;
      if (!list.current?.contains(target) && !anchor?.contains(target)) close(false);
    };
    // Only a scroll that carries the button away closes the menu. The last of one from before the menu opened still arrives
    // after it, as when a swiped timeline comes to rest under a tap, and that must not shut what was just opened.
    const onScroll = (event: Event) => {
      if (list.current?.contains(event.target as Node)) return;
      const at = anchor?.getBoundingClientRect(), from = placedBy.current;
      if (at && from && Math.abs(at.top - from.top) < 1 && Math.abs(at.left - from.left) < 1) return;
      close(false);
    };
    document.addEventListener("mousedown", onDown);
    window.addEventListener("scroll", onScroll, true);
    return () => { document.removeEventListener("mousedown", onDown); window.removeEventListener("scroll", onScroll, true); };
  }, [anchor]);

  useEffect(() => {
    if (place) list.current?.querySelector<HTMLElement>("[role^=menuitem]:not([aria-disabled=true])")?.focus();
  }, [place]);

  function onKey(event: React.KeyboardEvent) {
    const items = [...(list.current?.querySelectorAll<HTMLElement>("[role^=menuitem]") ?? [])];
    const at = items.indexOf(document.activeElement as HTMLElement);
    const move = (to: number) => { event.preventDefault(); setArmed(null); items[(to + items.length) % items.length]?.focus(); };
    if (event.key === "ArrowDown") move(at + 1);
    else if (event.key === "ArrowUp") move(at - 1);
    else if (event.key === "Home") move(0);
    else if (event.key === "End") move(items.length - 1);
    else if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); onClose(); anchor?.focus(); }
    else if (event.key === "Tab") onClose();
  }

  const shown = groups.map(group => ({ ...group, items: group.items.filter((item): item is MenuItem => Boolean(item)) })).filter(group => group.items.length > 0 || group.note);

  return createPortal(
    <div ref={list} id={id} role="menu" aria-label={label} className="menu" style={place ? { top: place.top, left: place.left } : { visibility: "hidden", top: 0, left: 0 }} onKeyDown={onKey}>
      {shown.map((group, index) => (
        <div key={group.label ?? index} role="group" aria-label={group.label} className="menu-group">
          {group.label ? <p className="menu-group-label" aria-hidden="true">{group.label}</p> : null}
          {group.note ? <p className="menu-note">{group.note}</p> : null}
          {group.items.map(item => {
            const reason = item.disabled || null;
            const asking = armed === item.label && item.confirm;
            const hint = reason ?? item.hint ?? null;
            // The name is the action; a hint or the reason it is off is its description.
            const hintId = hint ? `${menuId}-${item.label.replace(/\W+/g, "-")}` : undefined;
            const body = <><span className="menu-item-label">{asking ? item.confirm : item.label}{item.shortcut ? <kbd className="menu-item-key" aria-hidden="true">{item.shortcut}</kbd> : null}</span>{hint ? <span id={hintId} className="menu-item-hint" aria-hidden="true">{hint}</span> : null}</>;
            if (item.href && !reason) return <a key={item.label} href={item.href} role="menuitem" tabIndex={-1} aria-describedby={hintId} className="menu-item" onClick={() => { onClose(); item.onSelect?.(); }}>{body}</a>;
            return (
              <button key={item.label} type="button" tabIndex={-1}
                role={item.checked === undefined ? "menuitem" : "menuitemcheckbox"}
                aria-checked={item.checked === undefined ? undefined : item.checked}
                aria-disabled={reason ? true : undefined}
                aria-keyshortcuts={item.shortcut}
                aria-describedby={hintId}
                className={item.tone === "danger" ? "menu-item menu-item-danger" : "menu-item"}
                onClick={() => {
                  if (reason) return;
                  if (item.confirm && !asking) { setArmed(item.label); return; }
                  onClose();
                  if (item.checked === undefined) anchor?.focus();
                  item.onSelect?.();
                }}>
                {body}
              </button>
            );
          })}
        </div>
      ))}
    </div>, document.body);
}
