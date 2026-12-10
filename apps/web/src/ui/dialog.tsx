"use client";
import { useEffect, useId, useRef, useSyncExternalStore, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import { CloseIcon } from "./nav-icons";

let locks = 0;
let previousOverflow = "";

/** Native modal containment also applies to nested dialogs and their floating controls. */
export function useModalLifecycle(ref: RefObject<HTMLDialogElement | null>) {
  useEffect(() => {
    const node = ref.current;
    if (!node) return;
    const active = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    if (locks++ === 0) { previousOverflow = document.body.style.overflow; document.body.style.overflow = "hidden"; }
    node.showModal();
    const initial = node.querySelector<HTMLElement>("[data-dialog-initial]") ?? [...node.querySelectorAll<HTMLButtonElement>("button")].find(button => /^(cancel|close)/i.test(button.textContent?.trim() ?? ""));
    initial?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Tab" || [...document.querySelectorAll("dialog[open]")].at(-1) !== node) return;
      const items = [...node.querySelectorAll<HTMLElement>('button, a[href], input, textarea, select, [tabindex]')].filter(item => item.tabIndex >= 0 && !item.matches(":disabled") && item.getClientRects().length > 0);
      const first = items[0]; const last = items.at(-1);
      if (!first) { event.preventDefault(); node.focus(); return; }
      if (event.shiftKey && (document.activeElement === first || document.activeElement === node)) { event.preventDefault(); last?.focus(); }
      else if (!event.shiftKey && (document.activeElement === last || document.activeElement === node)) { event.preventDefault(); first.focus(); }
    };
    node.addEventListener("keydown", onKey);
    return () => {
      node.removeEventListener("keydown", onKey);
      node.close();
      if (--locks === 0) document.body.style.overflow = previousOverflow;
      if (active?.isConnected) active.focus({ preventScroll: true });
    };
  }, [ref]);
}

/**
 * Opens the dialog beside `anchor` (its trigger), kept inside the viewport, instead of centred or in a corner. It lines up
 * with the trigger's nearer side, so a trigger at the right of the screen opens its dialog leftwards, over its own area
 * rather than the panel next to it, and it follows the trigger if the layout moves it (a panel opening, a slider in the
 * dialog resizing the area it sits in).
 */
function useAnchor(ref: RefObject<HTMLDialogElement | null>, anchor: RefObject<HTMLElement | null> | undefined) {
  // Runs after useModalLifecycle has opened the dialog, so its width is known.
  useEffect(() => {
    const node = ref.current;
    const target = anchor?.current;
    if (!node || !target) return;
    let last = "";
    const place = () => {
      const at = target.getBoundingClientRect();
      const width = node.offsetWidth;
      const height = node.offsetHeight;
      const key = `${at.left},${at.top},${at.right},${at.bottom},${width},${height},${window.innerWidth},${window.innerHeight}`;
      if (key === last) return;
      last = key;
      const gutter = 8;
      const fromRight = at.left + at.width / 2 > window.innerWidth / 2;
      const wanted = fromRight ? at.right - width : at.left;
      const left = Math.min(Math.max(gutter, wanted), Math.max(gutter, window.innerWidth - width - gutter));
      // Below the trigger when it fits, above it when the trigger sits low (a composer at the bottom of the screen).
      const below = at.bottom + 4;
      const top = below + height > window.innerHeight - gutter && at.top - height - 4 >= gutter ? at.top - height - 4 : Math.max(gutter, Math.min(below, window.innerHeight - height - gutter));
      node.style.margin = "0";
      node.style.inset = `${Math.round(top)}px auto auto ${Math.round(left)}px`;
    };
    place();
    // A frame-by-frame look costs nothing while nothing moves, and catches every way the trigger can move.
    let frame = requestAnimationFrame(function watch() { place(); frame = requestAnimationFrame(watch); });
    return () => cancelAnimationFrame(frame);
  }, [ref, anchor]);
}

/**
 * `light`: a click outside closes it, for lists and pickers. `explicit`: only Esc, Close or Cancel do, for confirms and forms,
 * so a stray click never throws away what was typed or asked.
 */
type Dismiss = "light" | "explicit";
type DialogProps = { children: ReactNode; label?: string; labelledBy?: string; onClose: () => void; className?: string; anchor?: RefObject<HTMLElement | null>; dismiss?: Dismiss };

const subscribeClient = () => () => {};

export function Dialog(props: DialogProps) {
  // Newly opened client dialogs mount immediately; server hydration starts without a portal.
  const mounted = useSyncExternalStore(subscribeClient, () => true, () => false);
  return mounted ? <DialogPortal {...props} /> : null;
}

function DialogPortal({ children, label, labelledBy, onClose, className = "", anchor, dismiss = "light" }: DialogProps) {
  const ref = useRef<HTMLDialogElement>(null);
  useModalLifecycle(ref);
  useAnchor(ref, anchor);
  return createPortal(<dialog ref={ref} aria-label={label} aria-labelledby={labelledBy} className={`workspace-dialog ${className}`} onCancel={event => { if (event.target !== ref.current) return; event.preventDefault(); event.stopPropagation(); onClose(); }} onClick={event => { if (dismiss === "light" && event.target === ref.current) onClose(); }}>{children}</dialog>, document.body);
}

export type SheetSize = "sm" | "md" | "lg";

/**
 * The one dialog shell: a title row with Close, the body, and a footer with Cancel on the left and the action on the right.
 * Three widths: 420, 560 and 720 px.
 */
export function Sheet({ title, label, size = "md", footer, children, onClose, dismiss = "explicit", anchor, className = "" }: { title: string; /** A name for assistive tech when it should stay the same across titles. */ label?: string; size?: SheetSize; footer?: ReactNode; children: ReactNode; onClose: () => void; dismiss?: Dismiss; anchor?: RefObject<HTMLElement | null>; className?: string }) {
  const titleId = useId();
  return (
    <Dialog label={label} labelledBy={label ? undefined : titleId} onClose={onClose} dismiss={dismiss} anchor={anchor} className={`sheet-dialog ${className}`}>
      <div className="sheet" data-size={size}>
        <header className="sheet-head">
          <h2 id={titleId} className="sheet-title">{title}</h2>
          <button type="button" className="kit-icon sheet-close" aria-label="Close" title="Close" onClick={onClose}><CloseIcon /></button>
        </header>
        <div className="sheet-body">{children}</div>
        {footer ? <footer className="sheet-foot">{footer}</footer> : null}
      </div>
    </Dialog>
  );
}

export type ConfirmTone = "primary" | "danger";

/**
 * Asked only before spending money, deleting a project or plan, replacing a plan, or stopping work in progress.
 * Everything else runs at once and offers Undo. Focus starts on Cancel.
 */
/** `busy`: the action is running; both buttons wait and the action says so (`busyAction`, else "Working…"). */
export function ConfirmDialog({ title, children, action, busyAction, tone = "primary", busy = false, onConfirm, onCancel }: { title: string; children: ReactNode; action: string; busyAction?: string; tone?: ConfirmTone; busy?: boolean; onConfirm: () => void; onCancel: () => void }) {
  return (
    <Sheet title={title} size="sm" onClose={onCancel} footer={<>
      <button type="button" className="btn-quiet" data-dialog-initial="" disabled={busy} onClick={onCancel}>Cancel</button>
      <button type="button" className={tone === "danger" ? "btn-danger cut-sm" : "btn-primary cut-sm btn-sized"} disabled={busy} aria-busy={busy || undefined} onClick={onConfirm}>{busy ? busyAction ?? "Working…" : action}</button>
    </>}>
      {children}
    </Sheet>
  );
}
