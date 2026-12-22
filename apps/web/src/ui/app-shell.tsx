"use client";

import { StartCard } from "./start-card";
import { Dialog } from "./dialog";
import Link from "next/link";
import { Suspense, useEffect, useState, type ReactNode } from "react";
import { usePathname } from "next/navigation";
import { toolShown, type DeploymentTool } from "@riff/core";
import { capabilities, deployment } from "@/brand";
import { AssetsIcon, CreateIcon, EditorIcon, ExploreIcon, HelpIcon, HistoryIcon, HomeIcon, MenuIcon, PlannerIcon, RecastLoopIcon, SearchIcon, SettingsIcon } from "./nav-icons";
import { LoadingIndicator } from "./loading-indicator";
import { Slashes } from "./slashes";
import { Wordmark } from "./wordmark";
import { useProviderKeys } from "./shell/provider-pill";
import { ActivityButton } from "./shell/activity";
import { ProjectMenu } from "./shell/project-menu";
import { AppFrame, CanvasHeader, useAppFrame } from "./kit";
import { ProjectPane } from "./shell/project-pane";
import { useProject } from "./use-project";
import { CommandPalette } from "./shell/command-palette";
import { UndoToast } from "./undo";
import { SHOWN_SETTINGS_SECTIONS } from "@/settings/sections";
import type { EventTool } from "@riff/core";
import { CreditChip } from "./engagement/engagement-ui";
import { recordDownload, recordToolOpened } from "./engagement/usage-beacon";
import { GuestProvider, useGuest, type GuestOptions } from "./guest";

/** What a screen counts as in usage records. Create counts as pictures or video by what it is making. */
function eventTool(current: RailId | undefined, search: string): EventTool | null {
  switch (current) {
    case "home": return "home";
    case "explore": return "explore";
    case "generate": return new URLSearchParams(search).get("output") === "image" ? "create-image" : "create-video";
    case "recast": return "recast";
    case "editor": return "editor";
    case "planner": return "planner";
    case "library": return "library";
    case "usage": return "history";
    case "settings": return "settings";
    default: return null;
  }
}

/** Settings opens on the first section this deployment shows (Keys in the free app, Plan where people pay). */
const SETTINGS_HOME = SHOWN_SETTINGS_SECTIONS[0]?.href ?? "/settings";

/** Which rail entry a screen belongs to. Catalog, guide and settings pages mark no tool. */
export type RailId = "home" | "explore" | "generate" | "editor" | "planner" | "recast" | "library" | "usage" | "settings" | "guide";

/** `part`: the deployment tool this entry is, when a deployment may leave it out (`deployment.ts`). */
type Tool = { id: RailId; label: string; href: string; icon: (props: { size?: number }) => ReactNode; part?: DeploymentTool };

const TOOLS: Tool[] = [
  { id: "home", label: "Home", href: "/", icon: HomeIcon },
  { id: "explore", label: "Explore", href: "/explore", icon: ExploreIcon },
  { id: "generate", label: "Create", href: "/generate", icon: CreateIcon },
  { id: "recast", label: "Recast", href: "/recast", icon: RecastLoopIcon },
  { id: "planner", label: "Planner", href: "/planner", icon: PlannerIcon, part: "planner" },
  { id: "editor", label: "Editor", href: "/editor", icon: EditorIcon },
  { id: "library", label: "Assets", href: "/library", icon: AssetsIcon },
  { id: "usage", label: "History", href: "/usage", icon: HistoryIcon },
];

// The app's links do not prefetch. Every screen is rendered on request, so Next's prefetch of them returns an empty shell:
// a click still waits for the full render, while the shell requests (two per link on every page) compete with the screen's
// own requests and cost the server work.
//
// `visitor`: a public page (`publicPages` in `deployment.ts`) seen by someone who is not signed in. The top bar then holds
// only the wordmark and Sign in: the project, search, activity, guide and settings all belong to a signed-in person.
export function AppShell({ children, current, visitor: publicVisitor = false, guest = null }: { children: ReactNode; current?: RailId; visitor?: boolean; /** A guest on a page guests may look around: actions ask them to sign in, in place. */ guest?: GuestOptions | null }) {
  const visitor = publicVisitor || guest !== null;
  const [menu, setMenu] = useState(false);
  const [search, setSearch] = useState(false);
  const keys = useProviderKeys(!visitor);
  const pathname = usePathname() ?? "/";
  // No dot while all is well; a blood dot only when no provider key is saved at all.
  const keyProblem = keys !== null && !keys.fal && !keys.replicate;
  const [tool, setTool] = useState<EventTool | null>(null);

  // Usage records (where the build keeps them): the tool opened, and any download started from it.
  useEffect(() => {
    if (visitor) return;
    const opened = eventTool(current, window.location.search);
    setTool(opened);
    if (opened) recordToolOpened(opened);
  }, [visitor, current, pathname]);
  useEffect(() => {
    if (visitor || !tool) return;
    const onClick = (event: MouseEvent) => {
      const link = event.target instanceof Element ? event.target.closest("a[download], a[href*='download=1']") : null;
      if (link) recordDownload(tool);
    };
    document.addEventListener("click", onClick, true);
    return () => document.removeEventListener("click", onClick, true);
  }, [visitor, tool]);

  useEffect(() => {
    if (visitor) return;
    const onKey = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setMenu(false);
        setSearch(open => !open);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [visitor]);

  // Recast is not tied to a project, so it has no project pane; it has the inspector like the other tools.
  const hasProject = !visitor && (current === "generate" || current === "planner" || current === "editor");
  const showInspector = hasProject || current === "recast" || current === "library" || current === "usage";
  const showDefaultHeader = false;
  return <GuestProvider options={guest}>
    <AppFrame tool={current ?? "page"} underlay={<Slashes tone="app" />} project={hasProject ? <ShellProjectPane editor={current === "editor"} /> : undefined} inspector={showInspector}
      topbar={<header className="topbar relative z-40">
        <button type="button" className="topbar-icon topbar-menu" aria-label="Menu" title="Menu" aria-expanded={menu} onClick={() => setMenu(true)}>
          <MenuIcon />
        </button>
        <Link prefetch={false} href="/" className="topbar-brand" aria-label="RIFF Studio home">
          <Wordmark className="topbar-logo" />
        </Link>
        {visitor ? <div className="topbar-end topbar-visitor">
          <TopbarSignIn pathname={pathname} />
        </div> : <>
        <ProjectMenu />
        <button type="button" className="topbar-search cut-sm" onClick={() => setSearch(true)} aria-keyshortcuts="Meta+K Control+K">
          <SearchIcon />
          <span className="topbar-search-text">Search or describe what to make…</span>
          <kbd className="topbar-kbd" aria-hidden="true">⌘K</kbd>
        </button>
        <div className="topbar-end">
          <CreditChip tool={tool} />
          <ActivityButton />
          <Link prefetch={false} href="/guide" className={current === "guide" ? "topbar-icon topbar-icon-on topbar-guide" : "topbar-icon topbar-guide"} aria-label="Guide" aria-current={current === "guide" ? "page" : undefined} title="Guide">
            <HelpIcon />
          </Link>
          <Link prefetch={false} href={SETTINGS_HOME} className={current === "settings" ? "topbar-icon topbar-icon-on topbar-gear" : "topbar-icon topbar-gear"} aria-label={keyProblem ? "Settings. A provider key needs attention." : "Settings"} aria-current={current === "settings" ? "page" : undefined} title="Settings">
            <SettingsIcon />
            {keyProblem ? <span aria-hidden="true" className="key-dot" /> : null}
          </Link>
        </div>
        </>}
      </header>}
      rail={<aside aria-label="Rail" className="rail hidden min-[900px]:flex"><RailNav current={current} layout="rail" /></aside>}>
      <Suspense fallback={null}><LoadingIndicator /></Suspense>
      {showDefaultHeader ? <div className="kit-default-header"><CanvasHeader /></div> : null}
      <div className="kit-legacy">{children}</div>
      <StartCard />
    </AppFrame>

      {menu ? (
        <Dialog label="Menu" className="rail-dialog" onClose={() => setMenu(false)}>
          <aside className="relative z-10 flex h-full w-[248px] flex-col gap-4 overflow-y-auto bg-bg p-4">
            <button type="button" className="btn-outline cut min-h-11 px-3 text-xs" onClick={() => setMenu(false)}>Close menu</button>
            <RailNav current={current} layout="drawer" onNavigate={() => setMenu(false)} />
            {visitor ? null : <nav className="rail-nav rail-nav-drawer rail-nav-more" aria-label="Help and settings">
              <Link prefetch={false} href="/guide" className={current === "guide" ? "rail-tool rail-tool-on cut" : "rail-tool cut"} aria-current={current === "guide" ? "page" : undefined} onClick={() => setMenu(false)}><HelpIcon size={20} /><span className="label">Guide</span></Link>
              <Link prefetch={false} href={SETTINGS_HOME} className={current === "settings" ? "rail-tool rail-tool-on cut" : "rail-tool cut"} aria-current={current === "settings" ? "page" : undefined} onClick={() => setMenu(false)}><SettingsIcon size={20} /><span className="label">Settings</span></Link>
            </nav>}
          </aside>
        </Dialog>
      ) : null}
      {search && !visitor ? <CommandPalette onClose={() => setSearch(false)} /> : null}
      <UndoToast />
  </GuestProvider>;
}

function RailNav({ current, layout, onNavigate }: { current?: RailId; layout: "rail" | "drawer"; onNavigate?: () => void }) {
  return (
    <nav className={layout === "rail" ? "rail-nav" : "rail-nav rail-nav-drawer"} aria-label="App">
      {TOOLS.map((tool) => {
        if (tool.id === "recast" && !capabilities.recast) return null;
        if (tool.part && !toolShown(deployment, tool.part)) return null;
        const Icon = tool.icon;
        const selected = current === tool.id;
        return (
          <Link
            key={tool.id}
            prefetch={false}
            href={tool.href}
            className={selected ? "rail-tool rail-tool-on cut" : "rail-tool cut"}
            aria-current={selected ? "page" : undefined}
            onClick={onNavigate}
          >
            <Icon size={layout === "rail" ? 24 : 20} />
            <span className="label">{tool.label}</span>
          </Link>
        );
      })}
    </nav>
  );
}

/** The project pane shows the selected project's memory. The first project is the default, as in the switcher. */
function ShellProjectPane({ editor }: { editor: boolean }) {
  // The tab's project id is known before its memory loads, so the pane says Loading rather than asking for a project.
  const { id } = useProject();
  const { setAssetsTarget } = useAppFrame();
  return <ProjectPane projectId={id} assets={editor ? <div ref={setAssetsTarget} /> : undefined} />;
}

/** Sign in in the top bar: over a page guests may look around it opens the card in place; elsewhere it is the sign-in page. */
function TopbarSignIn({ pathname }: { pathname: string }) {
  const { visitor, ask } = useGuest();
  const className = "btn-outline cut label inline-flex min-h-11 items-center px-5";
  if (visitor) return <button type="button" className={className} onClick={() => ask()}>Sign in</button>;
  return <Link prefetch={false} href={`/sign-in?next=${encodeURIComponent(pathname)}`} className={className}>Sign in</Link>;
}
