"use client";

import { useEffect, useState } from "react";
import { getJson } from "@/settings/api";

type KeyState = { fal: boolean; replicate: boolean };

let cached: { at: number; value: KeyState } | null = null;

/** Reads which provider keys are saved. Keys are the user's own; nothing here is a plan or a balance. */
function readKeys(signal: AbortSignal): Promise<KeyState | null> {
  if (cached && Date.now() - cached.at < 30_000) return Promise.resolve(cached.value);
  return getJson<KeyState>("/api/settings/providers", { signal }).then(got => {
    if (!got.ok) return null;
    const value = { fal: got.data.fal === true, replicate: got.data.replicate === true };
    cached = { at: Date.now(), value };
    return value;
  }).catch(() => null);
}

/** Forget the cached key state, so a saved or removed key shows on the next screen. */
export function forgetProviderKeys() {
  cached = null;
  window.dispatchEvent(new Event(KEYS_EVENT));
}

const KEYS_EVENT = "riff:provider-keys";

/** Which provider keys are saved, shared by the key-health dot on the gear and the Settings > Keys detail. */
export function useProviderKeys(enabled = true): KeyState | null {
  const [keys, setKeys] = useState<KeyState | null>(cached?.value ?? null);
  useEffect(() => {
    if (!enabled) return;
    let live = true;
    const load = () => void readKeys(new AbortController().signal).then(value => { if (live && value) setKeys(value); });
    load();
    window.addEventListener(KEYS_EVENT, load);
    return () => { live = false; window.removeEventListener(KEYS_EVENT, load); };
  }, [enabled]);
  return keys;
}
