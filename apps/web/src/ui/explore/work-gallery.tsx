"use client";

import { workCssAspect, workRatio, type Work } from "@riff/core";
import { useState, type CSSProperties } from "react";
import { Card } from "@/ui/kit";
import { WorkMedia, hoverPlay } from "./work-media";
import { WorkViewer } from "./work-viewer";

/** A work as a page shows it, with its Details facts worked out on the server (`workFacts`), so no model list ships here. */
export type ShownWork = { work: Work; facts: Array<[string, string]> };

/** Works in rows of one height, each as wide as its shape; a card is its picture and a title, and opens the work. */
export function WorkGallery({ works, label }: { works: readonly ShownWork[]; label: string }) {
  const [open, setOpen] = useState<ShownWork | null>(null);
  return <>
    <ul className="explore-works" aria-label={label}>
      {works.map((shown) => <li key={shown.work.id} style={{ "--ar": workRatio(shown.work) } as CSSProperties} {...hoverPlay}>
        <Card className="explore-work" aspect={workCssAspect(shown.work)} name={shown.work.title} picture={<WorkMedia work={shown.work} />} onClick={() => setOpen(shown)} />
      </li>)}
    </ul>
    {open ? <WorkViewer work={open.work} facts={open.facts} onClose={() => setOpen(null)} /> : null}
  </>;
}

/** The entry's hero work, large, playing while it is in view; it opens like any other work. */
export function HeroWork({ shown }: { shown: ShownWork }) {
  const [open, setOpen] = useState(false);
  return <>
    <button type="button" className="explore-hero-watch" style={{ aspectRatio: workCssAspect(shown.work) }} aria-label={shown.work.title} onClick={() => setOpen(true)}><WorkMedia work={shown.work} inView /></button>
    {open ? <WorkViewer work={shown.work} facts={shown.facts} onClose={() => setOpen(false)} /> : null}
  </>;
}

/** A tool's card on Explore: its hero's picture and its name, playing on hover like the works below it. */
export function ToolCard({ name, href, hero }: { name: string; href: string; hero: Work | null }) {
  return <li {...hoverPlay}>
    <Card className="explore-tool" name={name} href={href} picture={hero ? <WorkMedia work={hero} /> : <span className="explore-media" />} />
  </li>;
}
