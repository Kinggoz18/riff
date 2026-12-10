"use client";

import { useRouter } from "next/navigation";
import { createContext, useCallback, useContext, useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import type { BotCheckWidget } from "@riff/core";
import { Dialog } from "./dialog";
import { clearProjectForGuest } from "./project-context";
import { SignInForm } from "./sign-in-form";

/** What the sign-in card needs, read by the page on the server for a guest (`deployment.guests`). */
export type GuestOptions = { google: boolean; botCheck: BotCheckWidget | null; freeAppUrl: string | null; news: boolean };

/**
 * Before: keep what the person made before the browser may leave the page (Continue with Google goes to Google and back).
 * Then: what to do once they are signed in, when it is safe to go on by itself (it never spends: a paid action is pressed
 * again).
 */
export type AskOptions = { before?: () => void; then?: () => void; next?: string };

type Guest = {
  /** Nobody is signed in, on a page guests may look around: actions ask them to sign in. */
  visitor: boolean;
  /** Opens the sign-in card over the page. */
  ask: (options?: AskOptions) => void;
};

const GuestContext = createContext<Guest>({ visitor: false, ask: () => {} });

/** Whether the person is a guest, and the way to ask them to sign in. Outside a guest page, never a visitor. */
export function useGuest(): Guest {
  return useContext(GuestContext);
}

/**
 * Runs an action for a signed-in person, or asks a guest to sign in first. The returned function is what a button calls.
 * `continueAfter`: the action is safe to run by itself once they are in (it moves or keeps a draft; it never spends).
 */
export function useGuestGate() {
  const { visitor, ask } = useGuest();
  return useCallback(<A extends unknown[]>(action: (...args: A) => void, options: Omit<AskOptions, "then"> & { continueAfter?: boolean } = {}) => (...args: A) => {
    if (!visitor) { action(...args); return; }
    ask({ ...options, then: options.continueAfter ? () => action(...args) : undefined });
  }, [visitor, ask]);
}

/** A write the server refused for want of a session: the guest is asked to sign in, and the page keeps what it showed. */
function refusedWrite(input: RequestInfo | URL, init: RequestInit | undefined, res: Response): boolean {
  const method = (init?.method ?? (input instanceof Request ? input.method : "GET")).toUpperCase();
  if (method === "GET" || method === "HEAD" || res.status !== 401) return false;
  const url = new URL(input instanceof Request ? input.url : String(input), window.location.href);
  return url.origin === window.location.origin && url.pathname.startsWith("/api/") && !url.pathname.startsWith("/api/account");
}

/** A page of this app that is a person's own, which a guest is asked to sign in for (the pages guests may open are not). */
function signInPath(pathname: string): boolean {
  return ["/library", "/usage", "/settings", "/guide"].some((prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`));
}

export function GuestProvider({ options, children }: { options: GuestOptions | null; children: ReactNode }) {
  const router = useRouter();
  const visitor = options !== null;
  // Before the page's parts read it on their first draw: a guest has no project.
  useState(() => { if (visitor && typeof window !== "undefined") clearProjectForGuest(); return null; });
  const [asking, setAsking] = useState<{ then?: () => void; next: string } | null>(null);
  const titleId = useId();
  const askRef = useRef<(o?: AskOptions) => void>(() => {});

  const ask = useCallback((o: AskOptions = {}) => {
    o.before?.();
    setAsking({ then: o.then, next: o.next ?? `${window.location.pathname}${window.location.search}` });
  }, []);
  askRef.current = ask;

  // The safety net under every button: any write a guest's page sends comes back refused by the server, which never acts
  // without a session; that answer opens the sign-in card instead of leaving the page to show an error alone.
  useEffect(() => {
    if (!visitor) return;
    const original = window.fetch;
    window.fetch = async (input, init) => {
      const res = await original(input, init);
      if (refusedWrite(input, init, res)) askRef.current();
      return res;
    };
    return () => { window.fetch = original; };
  }, [visitor]);

  // Choosing a file to upload, or opening a page that is a person's own (Assets, History, Settings, a plan), asks a guest to
  // sign in first, in place, instead of opening a file they could not add or leaving for the sign-in page.
  useEffect(() => {
    if (!visitor) return;
    const onClick = (event: MouseEvent) => {
      const target = event.target instanceof Element ? event.target : null;
      const file = target?.closest("input[type=file], label[for]");
      const input = file instanceof HTMLInputElement ? file : file instanceof HTMLLabelElement ? document.getElementById(file.htmlFor) : null;
      const link = target?.closest("a[href]");
      const own = link instanceof HTMLAnchorElement && link.origin === window.location.origin && signInPath(link.pathname);
      if ((input instanceof HTMLInputElement && input.type === "file") || own) {
        event.preventDefault();
        event.stopPropagation();
        // Once they are in, a link they followed opens as they asked; a file they choose again themselves.
        const next = own ? `${link.pathname}${link.search}` : undefined;
        askRef.current(next ? { next, then: () => window.location.assign(next) } : undefined);
      }
    };
    document.addEventListener("click", onClick, true);
    return () => document.removeEventListener("click", onClick, true);
  }, [visitor]);

  const signedIn = useCallback(() => {
    const then = asking?.then;
    setAsking(null);
    // The same page, drawn again for the person now signed in; what they typed stays, as the page itself stays.
    router.refresh();
    if (then) window.setTimeout(then, 0);
  }, [asking, router]);

  const value = useMemo<Guest>(() => ({ visitor, ask }), [visitor, ask]);
  return (
    <GuestContext.Provider value={value}>
      {children}
      {asking && options ? (
        <Dialog labelledBy={titleId} dismiss="explicit" className="guest-sign-in-dialog" onClose={() => setAsking(null)}>
          <SignInForm google={options.google} botCheck={options.botCheck} freeAppUrl={options.freeAppUrl} news={options.news} inPlace={{ next: asking.next, onSignedIn: signedIn, onClose: () => setAsking(null), titleId }} />
        </Dialog>
      ) : null}
    </GuestContext.Provider>
  );
}
