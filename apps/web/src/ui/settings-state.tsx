"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type Dispatch,
  type ReactNode,
  type SetStateAction,
} from "react";
import { getJson, sendJson } from "@/settings/api";
import { ensureProviderCatalog } from "@/settings/provider-catalog";
import type { SettingsSnapshot } from "@/settings/types";
import { ErrorLine } from "./fields";

type SnapshotApi = {
  snap: SettingsSnapshot | null;
  setSnap: Dispatch<SetStateAction<SettingsSnapshot | null>>;
  loadErr: { message: string; hint: string } | null;
  setLoadErr: Dispatch<SetStateAction<{ message: string; hint: string } | null>>;
  reload: () => Promise<SettingsSnapshot | null>;
};

const SettingsSnapshotContext = createContext<SnapshotApi | null>(null);

function useSettingsSnapshotState(): SnapshotApi {
  const [snap, setSnap] = useState<SettingsSnapshot | null>(null);
  const [loadErr, setLoadErr] = useState<{ message: string; hint: string } | null>(null);

  const reload = useCallback(async () => {
    setLoadErr(null);
    try {
      // Both are read together: the provider list does not depend on the settings, and asking for one after the other
      // made every Settings page wait for two round trips.
      const [res] = await Promise.all([getJson<SettingsSnapshot>("/api/settings"), ensureProviderCatalog()]);
      if (!res.ok) {
        setLoadErr({ message: res.message, hint: res.hint });
        return null;
      }
      setSnap(res.data);
      return res.data;
    } catch {
      setLoadErr({ message: "Settings could not be loaded.", hint: "Try again." });
      return null;
    }
  }, []);

  useEffect(() => {
    void reload();
  }, [reload]);

  return { snap, setSnap, loadErr, setLoadErr, reload };
}

export function SettingsSnapshotProvider({ children }: { children: ReactNode }) {
  const value = useSettingsSnapshotState();
  return <SettingsSnapshotContext.Provider value={value}>{children}</SettingsSnapshotContext.Provider>;
}

export function useSettingsSnapshot(): SnapshotApi {
  const ctx = useContext(SettingsSnapshotContext);
  if (!ctx) {
    throw new Error("useSettingsSnapshot needs SettingsSnapshotProvider");
  }
  return ctx;
}

export function SettingsBody({
  snap,
  loadErr,
  children,
}: {
  snap: SettingsSnapshot | null;
  loadErr: { message: string; hint: string } | null;
  children: ReactNode;
}) {
  const { reload } = useSettingsSnapshot();
  if (loadErr && !snap) return (
    <div className="grid gap-4">
      <ErrorLine message={loadErr.message} />
      <button type="button" className="btn-outline cut-sm min-h-11 w-fit px-4" onClick={() => void reload()}>Try again</button>
    </div>
  );
  if (!snap) {
    return (
      <div className="flex flex-col gap-4">
        <div className="skeleton h-11 w-full" />
        <div className="skeleton h-11 w-full" />
        <div className="skeleton h-11 w-2/3" />
      </div>
    );
  }
  return (
    <EditTracker>
      {children}
      {loadErr ? <ErrorLine message={loadErr.message} hint={loadErr.hint} /> : null}
    </EditTracker>
  );
}

/** Whether the open section has edits not saved yet. Only sections with a Save button count; the rest apply at once. */
let tracking = 0;
let dirty = false;
const dirtyListeners = new Set<() => void>();
function setDirty(next: boolean) {
  if (dirty === next) return;
  dirty = next;
  dirtyListeners.forEach(notify => notify());
}
export function settingsHaveUnsavedEdits() { return dirty; }
export function discardSettingsEdits() { setDirty(false); }
function useSettingsDirty() {
  return useSyncExternalStore(notify => { dirtyListeners.add(notify); return () => { dirtyListeners.delete(notify); }; }, () => dirty, () => false);
}

function EditTracker({ children }: { children: ReactNode }) {
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const node = root.current;
    const mark = () => { if (tracking > 0) setDirty(true); };
    node?.addEventListener("riff:select-change", mark);
    return () => { node?.removeEventListener("riff:select-change", mark); setDirty(false); };
  }, []);
  const mark = () => { if (tracking > 0) setDirty(true); };
  return <div ref={root} className="flex flex-col gap-6" onInput={mark} onChange={mark}>{children}</div>;
}

export function SaveBar({ busy, saved, onSave }: { busy: boolean; saved: boolean; onSave: () => void }) {
  const unsaved = useSettingsDirty();
  useEffect(() => {
    tracking += 1;
    return () => { tracking -= 1; setDirty(false); };
  }, []);
  useEffect(() => {
    if (!unsaved) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [unsaved]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
        e.preventDefault();
        onSave();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onSave]);
  return (
    <div className="flex flex-wrap items-center gap-4">
      <button type="button" className="btn-primary cut label min-h-11 w-fit px-8 text-sm" disabled={busy} onClick={onSave}>
        {busy ? "Saving…" : "Save"}
      </button>
      {unsaved ? <p className="text-sm text-muted" role="status">Not saved yet</p> : saved ? <p className="text-sm" role="status">Saved</p> : null}
    </div>
  );
}

export async function savePatch(
  patch: unknown,
  setBusy: (v: boolean) => void,
  setSaved: (v: boolean) => void,
  setLoadErr: (v: { message: string; hint: string } | null) => void,
  setSnap: (v: SettingsSnapshot) => void,
  /** Where it is saved: the shared settings, or `/api/settings/choices` for a person's own choices. */
  url = "/api/settings",
): Promise<boolean> {
  setBusy(true);
  setSaved(false);
  const res = await sendJson<SettingsSnapshot>(url, "PUT", patch);
  setBusy(false);
  if (!res.ok) {
    setLoadErr({ message: res.message, hint: res.hint });
    return false;
  }
  setSnap(res.data);
  setSaved(true);
  setDirty(false);
  return true;
}
