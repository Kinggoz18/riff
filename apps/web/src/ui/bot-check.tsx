"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { BotCheckWidget } from "@riff/core";

/** Cloudflare Turnstile's script, loaded only on the sign-in page and only where this build has a bot check. */
const TURNSTILE_SCRIPT = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";

type Turnstile = {
  render(el: HTMLElement, options: Record<string, unknown>): string | null | undefined;
  reset(id: string): void;
  remove(id: string): void;
};

declare global {
  interface Window {
    turnstile?: Turnstile;
  }
}

/** How long a step waits for the check before it goes without a token (and is refused with a plain line). */
const WAIT_MS = 60_000;

let loading: Promise<Turnstile | null> | null = null;

function loadTurnstile(): Promise<Turnstile | null> {
  if (window.turnstile) return Promise.resolve(window.turnstile);
  loading ??= new Promise((resolve) => {
    const script = document.createElement("script");
    script.src = TURNSTILE_SCRIPT;
    script.async = true;
    script.onload = () => resolve(window.turnstile ?? null);
    script.onerror = () => {
      // Blocked or offline: the step goes without a token and the server says so in a plain line. Next time, try again.
      loading = null;
      script.remove();
      resolve(null);
    };
    document.head.appendChild(script);
  });
  return loading;
}

/** How a step that carried the check ended: `passed` (this browser is remembered now), `refused`, or some other failure. */
export type BotCheckOutcome = "passed" | "refused" | "other";

export type BotCheck = {
  /** Where the check sits in the form's flow. */
  box: (el: HTMLElement | null) => void;
  /** True only while Cloudflare asks the person something; otherwise the box takes no room. */
  shown: boolean;
  /** The token for the next step: waits for the running check, or null when none is needed (or it could not run). */
  token: () => Promise<string | null>;
  /** Tells the check how the step went, so a refusal runs it (again) and a pass stops it. */
  after: (outcome: BotCheckOutcome) => void;
  /**
   * Where the check stands, for the steps that need it: `ready` (a token is in hand, or none is needed: no check here or a
   * remembered pass), `waiting` (Cloudflare is still checking), or `failed` (it could not run or did not pass; `retry`).
   * A step that sends a code stays locked until it is `ready`.
   */
  status: "ready" | "waiting" | "failed";
  /** Runs the check again after it failed. */
  retry: () => void;
};

/**
 * Runs the sign-in page's bot check, where this build has one (`check` is null in the free app, which never loads it).
 * Managed and shown only when Cloudflare needs the person to do something; a browser with a pass is not checked unless a
 * step is refused for want of one. Each token is used once.
 */
export function useBotCheck(check: BotCheckWidget | null): BotCheck {
  const [needed, setNeeded] = useState(() => check !== null && !check.remembered);
  // A new round renders the check afresh: after its script failed to load, or a refusal with no check on the page.
  const [round, setRound] = useState(0);
  const [el, setEl] = useState<HTMLElement | null>(null);
  const [shown, setShown] = useState(false);
  const widget = useRef<{ api: Turnstile; id: string } | null>(null);
  /** The token Cloudflare gave and no step has used yet; `null` with `failed` set when the check could not run. */
  const ready = useRef<string | null>(null);
  const failed = useRef(false);
  const waiter = useRef<((token: string | null) => void) | null>(null);
  const used = useRef(false);
  const [status, setStatus] = useState<BotCheck["status"]>(() => (check !== null && !check.remembered ? "waiting" : "ready"));

  const hand = useCallback((token: string | null) => {
    failed.current = token === null;
    setStatus(token === null ? "failed" : "ready");
    const take = waiter.current;
    waiter.current = null;
    if (take) take(token);
    else ready.current = token;
  }, []);

  useEffect(() => {
    if (!check || !needed) { setStatus("ready"); return; }
    if (!el) return;
    let gone = false;
    failed.current = false;
    setStatus("waiting");
    void loadTurnstile().then((api) => {
      if (gone) return;
      if (!api) return hand(null);
      const theme = /^\s*(only\s+)?light\s*$/.test(getComputedStyle(document.documentElement).colorScheme) ? "light" : "dark";
      const id = api.render(el, {
        sitekey: check.siteKey,
        action: check.action,
        appearance: "interaction-only",
        size: "flexible",
        theme,
        "response-field": false,
        "before-interactive-callback": () => setShown(true),
        "after-interactive-callback": () => setShown(false),
        callback: (token: string) => hand(token),
        "expired-callback": () => {
          // Turnstile fetches a fresh one on its own; until it does, a step waits.
          ready.current = null;
          setStatus("waiting");
        },
        "error-callback": () => {
          hand(null);
          // Handled here: the step says so in a plain line, and Turnstile tries again on its own.
          return true;
        },
        "timeout-callback": () => hand(null),
      });
      if (id) widget.current = { api, id };
      else hand(null);
    });
    return () => {
      gone = true;
      if (widget.current) widget.current.api.remove(widget.current.id);
      widget.current = null;
      ready.current = null;
      waiter.current?.(null);
      waiter.current = null;
      setShown(false);
    };
  }, [check, needed, el, round, hand]);

  const token = useCallback((): Promise<string | null> => {
    used.current = false;
    if (!check || !needed) return Promise.resolve(null);
    used.current = true;
    const now = ready.current;
    ready.current = null;
    // Each token is good once: the next step waits for a fresh one, unless this one earns a pass.
    if (now) { setStatus("waiting"); return Promise.resolve(now); }
    // The check could not run: the step goes without a token, and the server says so in a plain line.
    if (failed.current) return Promise.resolve(null);
    return new Promise((resolve) => {
      const timer = setTimeout(() => hand(null), WAIT_MS);
      waiter.current = (token) => {
        clearTimeout(timer);
        resolve(token);
      };
    });
  }, [check, needed, hand]);

  const after = useCallback(
    (outcome: BotCheckOutcome) => {
      if (!check) return;
      if (outcome === "passed") setNeeded(false);
      else if (outcome === "refused" && !needed) setNeeded(true);
      // A token is good once: a step that used one and did not pass gets the next one ready.
      else if (used.current && widget.current) widget.current.api.reset(widget.current.id);
      else if (used.current) setRound((n) => n + 1);
      used.current = false;
    },
    [check, needed],
  );

  const retry = useCallback(() => { setStatus("waiting"); setRound((n) => n + 1); }, []);

  return { box: setEl, shown, token, after, status, retry };
}
