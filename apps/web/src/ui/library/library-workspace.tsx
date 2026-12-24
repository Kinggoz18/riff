"use client";

import Link from "next/link";
import { createContext, useContext, useState, type ReactNode } from "react";
import { Sheet } from "@/ui/dialog";
import { Canvas, CanvasHeader, Inspector, Workspace } from "@/ui/kit";
import { ChevronIcon, SearchIcon } from "@/ui/nav-icons";
import { ASSET_FILTERS, assetsHref, type AssetFilter } from "./filters";

export const ASSET_PRIMARY = "btn-primary cut label min-h-11 px-4";

/** Whether the Trash filter shows: only where the deployment keeps a Trash and it holds something (the page decides). */
const TrashShownContext = createContext(false);
export function TrashShown({ shown, children }: { shown: boolean; children: ReactNode }) {
  return <TrashShownContext.Provider value={shown}>{children}</TrashShownContext.Provider>;
}

export function LibraryWorkspace({ filter, query, onQuery, onSearch, primary, more, views, below, details, form, children }: {
  filter: AssetFilter;
  query?: string;
  onQuery?: (value: string) => void;
  onSearch?: () => void;
  primary?: ReactNode;
  more?: ReactNode;
  views?: ReactNode;
  /** What stands above the files where the header has no room for it. */
  below?: ReactNode;
  details?: ReactNode;
  form?: boolean;
  children: ReactNode;
}) {
  const [searchOpen, setSearchOpen] = useState(false);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const trashShown = useContext(TrashShownContext);
  const shownFilters = ASSET_FILTERS.filter(([id]) => id !== "trash" || trashShown || filter === "trash");
  const filterLabel = ASSET_FILTERS.find(([id]) => id === filter)?.[1];
  const filters = (className: string, onSelect?: () => void) => <div className={`kit-view-switch asset-filters ${className}`} role="tablist" aria-label="Asset type">
    {shownFilters.map(([id, label]) => <Link key={id} href={assetsHref(id, { q: query })} role="tab" aria-selected={filter === id} onClick={onSelect}>{label}</Link>)}
  </div>;
  const search = (id: string, done: () => void) => <input type="search" id={id} className="field asset-search" aria-label="Search assets" placeholder="Search assets…" value={query ?? ""} onChange={event => onQuery?.(event.target.value)} onKeyDown={event => { if (event.key === "Enter") { event.preventDefault(); done(); } }} />;
  return <Workspace className={form ? "asset-workspace asset-workspace-form" : "asset-workspace"}>
    <CanvasHeader title="Assets" inspectorBeforeMore hideInspector actions={onQuery ? <>
      <div className="asset-search-wide" onBlur={onSearch}>{search("asset-search", () => onSearch?.())}</div>
      <button type="button" className="kit-icon asset-search-narrow" aria-label="Search assets" title="Search assets" onClick={() => setSearchOpen(true)}><SearchIcon /></button>
    </> : null} more={more} primary={primary}>
      {views ?? <>{filters("asset-filter-wide")}<button className="asset-filter-narrow kit-plan-chip" type="button" aria-label={`Asset type: ${filterLabel}`} aria-haspopup="dialog" onClick={() => setFiltersOpen(true)}>{filterLabel}<ChevronIcon /></button></>}
    </CanvasHeader>
    <Canvas label="Assets canvas" className="asset-canvas">{below}{children}</Canvas>
    {!form ? <Inspector name="Asset details" detailsOnly settings={details ?? <p className="text-muted">Select an asset to see its details.</p>} /> : null}
    {filtersOpen ? <Sheet title="Asset type" label="Asset filters" size="sm" dismiss="light" onClose={() => setFiltersOpen(false)}>
      {filters("asset-filter-list", () => setFiltersOpen(false))}
    </Sheet> : null}
    {searchOpen ? <Sheet title="Search assets" size="sm" dismiss="light" onClose={() => setSearchOpen(false)} footer={<button type="button" className="btn-outline cut label min-h-11 px-4 text-xs" onClick={() => { onSearch?.(); setSearchOpen(false); }}>Done</button>}>
      {search("asset-search-mobile", () => { onSearch?.(); setSearchOpen(false); })}
    </Sheet> : null}
  </Workspace>;
}
