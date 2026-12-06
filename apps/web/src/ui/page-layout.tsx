"use client";

import { useEffect, useState, type HTMLAttributes, type ReactNode } from "react";
import { Dialog } from "./dialog";
import { ScrollFade } from "./scroll-fade";

export function PageLayout({
  title,
  subtitle,
  nav,
  toolbar,
  action,
  aside,
  asideStart,
  titleStyle = "heading",
  icon,
  className,
  children,
  workspace,
  fill = false,
  footer,
}: {
  /** Fixed bar under the body, the same height on every step of a tool. */
  footer?: ReactNode;
  /** Body does not scroll on its own from 900px: its children share the viewport height and scroll inside themselves. */
  fill?: boolean;
  workspace?: WorkspaceRegions;
  title: string;
  subtitle?: ReactNode;
  nav?: ReactNode;
  toolbar?: ReactNode;
  action?: ReactNode;
  aside?: ReactNode;
  asideStart?: boolean;
  titleStyle?: "heading" | "project" | "hidden";
  icon?: ReactNode;
  className?: string;
  children?: ReactNode;
}) {
  const side = aside ? <div className="flex min-w-0 flex-col gap-6">{aside}</div> : null;
  const main = <div className="flex min-w-0 flex-col gap-6">{children}</div>;
  const body = side ? (
    <div
      className={[
        "page-aside",
        fill ? "fill-grow" : "",
        asideStart
          ? "grid gap-6 min-[900px]:grid-cols-[minmax(12rem,16rem)_minmax(0,1fr)]"
          : "grid gap-6 min-[900px]:grid-cols-[minmax(0,1fr)_minmax(280px,360px)]",
      ].filter(Boolean).join(" ")}
    >
      {asideStart ? (fill ? <ScrollFade className="page-col">{side}</ScrollFade> : side) : null}
      {fill ? <ScrollFade className="page-col">{main}</ScrollFade> : main}
      {asideStart ? null : fill ? <ScrollFade className="page-col">{side}</ScrollFade> : side}
    </div>
  ) : (
    children
  );

  return (
    <div className={["page-fit flex flex-col gap-6", fill ? "page-fill" : "", className].filter(Boolean).join(" ")}>
      <header className="flex flex-wrap items-start justify-between gap-4">
        {titleStyle === "hidden" ? (
          <h1 className="sr-only">{title}</h1>
        ) : titleStyle === "project" ? (
          <div className="flex min-w-0 items-center gap-2 text-muted">
            {icon}
            <h1 className="text-base font-medium text-text">{title}</h1>
            {subtitle ? (
              <>
                <span aria-hidden="true">{">"}</span>
                <p className="truncate text-sm text-muted">{subtitle}</p>
              </>
            ) : null}
          </div>
        ) : (
          <div>
            <h1 className="heading">{title}</h1>
            {subtitle ? <p className="mt-3 text-muted">{subtitle}</p> : null}
          </div>
        )}
        {titleStyle === "hidden" && action ? <div className="min-w-0 flex-1">{action}</div> : action}
      </header>
      {nav ? <div data-page-split="">{nav}</div> : null}
      {toolbar}
      <ScrollFade className="page-body">{workspace ? <Workspace {...workspace} /> : body}</ScrollFade>
      {footer}
    </div>
  );
}

type SectionTag = "section" | "aside" | "article";

export function PageSection({
  as: Tag = "section",
  padded = "default",
  className,
  children,
  ...rest
}: {
  as?: SectionTag;
  padded?: "default" | "tight";
  className?: string;
  children: ReactNode;
} & HTMLAttributes<HTMLElement>) {
  const pad = padded === "tight" ? "p-5" : "gap-6 p-6 min-[900px]:p-8";
  return (
    <Tag data-page-section="" className={["panel cut flex min-w-0 flex-col", pad, className].filter(Boolean).join(" ")} {...rest}>
      {children}
    </Tag>
  );
}

export type WorkspaceRegions = {
  stage: ReactNode;
  browser?: { label: string; content: ReactNode };
  inspector?: { label: string; content: ReactNode };
  timeline?: ReactNode;
  activity?: ReactNode;
};

/** Tool regions share the existing page/shell; only the active mobile sheet is mounted. */
export function Workspace({ stage, browser, inspector, timeline, activity }: WorkspaceRegions) {
  const [width, setWidth] = useState(1440);
  const [sheet, setSheet] = useState<"assets" | "controls" | null>(null);
  useEffect(() => {
    const read = () => { setWidth(window.innerWidth); };
    const readSheet = () => {
      const value = new URL(window.location.href).searchParams.get("workspace");
      setSheet(value === "assets" || value === "controls" ? value : null);
    };
    read(); readSheet();
    window.addEventListener("resize", read);
    window.addEventListener("popstate", readSheet);
    return () => { window.removeEventListener("resize", read); window.removeEventListener("popstate", readSheet); };
  }, []);
  const browserDocked = width >= 1600;
  const inspectorDocked = width >= 900;
  function open(next: typeof sheet) {
    setSheet(next);
    const url = new URL(window.location.href);
    if (next) url.searchParams.set("workspace", next); else url.searchParams.delete("workspace");
    window.history.pushState(null, "", `${url.pathname}${url.search}`);
  }
  const active = sheet === "assets" && !browserDocked ? browser : sheet === "controls" && !inspectorDocked ? inspector : null;
  return <div className="studio-workspace">
    <div className="flex flex-wrap gap-2">
      {browser && !browserDocked ? <button type="button" className="btn-outline cut min-h-11 px-4 text-xs" onClick={() => open("assets")}>{browser.label}</button> : null}
      {inspector && !inspectorDocked ? <button type="button" className="btn-outline cut min-h-11 px-4 text-xs" onClick={() => open("controls")}>Controls</button> : null}
    </div>
    <div className="studio-regions" data-browser={Boolean(browser && browserDocked)} data-inspector={Boolean(inspector && inspectorDocked)}>
      {browser && browserDocked ? <aside className="studio-browser" aria-label={browser.label}>{browser.content}</aside> : null}
      <section className="studio-stage" aria-label="Media">{stage}</section>
      {inspector && inspectorDocked ? <aside className="studio-inspector" aria-label={inspector.label}>{inspector.content}</aside> : null}
    </div>
    {timeline ? <section className="studio-timeline" aria-label="Sequence">{timeline}</section> : null}
    {activity ? <section className="studio-activity" aria-label="Activity">{activity}</section> : null}
    {active ? <Dialog label={active.label} onClose={() => open(null)} className="workspace-sheet"><div className="panel cut flex min-w-0 flex-col gap-4 p-4"><header className="flex items-center justify-between gap-4"><h2 className="label text-sm">{active.label}</h2><button type="button" className="btn-outline cut min-h-11 px-3 text-xs" onClick={() => open(null)}>Close</button></header>{active.content}</div></Dialog> : null}
  </div>;
}
