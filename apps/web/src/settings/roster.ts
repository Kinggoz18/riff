"use client";

import { useEffect, useState } from "react";
import { parseModelRoster, type ModelRoster } from "@riff/core";
import { deployment } from "@/brand";
import { getJson } from "./api";

let cached: ModelRoster | null | undefined;
let loading: Promise<void> | null = null;

/** Where the service owns the settings, it may choose the models too; the free app never asks. */
const asks = deployment.settings === "service";

/**
 * The service's model roster: `ready` once known, and the roster itself (null where there is none). Lists of models wait
 * for it, so nothing the service does not offer is shown even for a moment.
 */
export function useModelRoster(): { ready: boolean; roster: ModelRoster | null } {
  const [roster, setRoster] = useState<ModelRoster | null | undefined>(asks ? cached : null);
  useEffect(() => {
    if (!asks || cached !== undefined) return;
    let live = true;
    loading ??= getJson<{ roster: unknown }>("/api/settings/roster").then((res) => {
      loading = null;
      if (res.ok) cached = parseModelRoster(res.data.roster);
    });
    void loading.then(() => {
      if (live && cached !== undefined) setRoster(cached);
    });
    return () => {
      live = false;
    };
  }, []);
  return { ready: roster !== undefined, roster: roster ?? null };
}
