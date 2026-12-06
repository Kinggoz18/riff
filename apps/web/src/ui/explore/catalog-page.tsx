import Link from "next/link";
import {
  catalogById,
  catalogPageHref,
  catalogShown,
  catalogWorks,
  deepLinkFor,
  featuresForTool,
  launcherLabel,
  toolById,
  workFacts,
  type CatalogEntry,
} from "@riff/core";
import { deployment } from "@/brand";
import { Canvas, CanvasHeader, InspectorSection, Workspace } from "@/ui/kit";
import { HeroWork, WorkGallery } from "./work-gallery";

/**
 * A tool's or a feature's page, one template for both. The hero work beside the name, one line and the one main action,
 * which opens the tool; the steps folded; the other works; for a tool, its features folded. The header holds only the way
 * back, so the action reads after what it acts on.
 */
export function CatalogPage({ entry }: { entry: CatalogEntry }) {
  const coming = entry.status === "coming";
  const parent = entry.kind === "feature" ? toolById(entry.usedIn[0] ?? "") : null;
  const works = catalogWorks(entry).filter((work) => catalogById(work.entry) && catalogShown(catalogById(work.entry)!, deployment)).map((work) => ({ work, facts: workFacts(work, catalogById(work.entry)?.name ?? entry.name, deployment) }));
  const [hero, ...more] = works;
  const inside = entry.kind === "tool" ? featuresForTool(entry.id).filter((row) => catalogShown(row, deployment)) : [];
  const openIn = entry.kind === "feature" && !coming ? entry.usedIn.flatMap((id) => {
    const tool = toolById(id);
    return tool && catalogShown(tool, deployment) ? [{ id: tool.id, name: tool.name, href: deepLinkFor(entry, tool.id) }] : [];
  }) : [];
  return (
    <Workspace className="explore-workspace">
      <CanvasHeader hideInspector>
        <nav className="explore-crumbs" aria-label="Breadcrumb">
          <Link prefetch={false} href="/explore">Explore</Link>
          {parent ? <><span aria-hidden="true">/</span><Link prefetch={false} href={catalogPageHref(parent.id)}>{parent.name}</Link></> : null}
          <span aria-hidden="true">/</span><span aria-current="page">{entry.name}</span>
        </nav>
      </CanvasHeader>
      <Canvas label={`${entry.name} canvas`}>
        <div className="explore-entry">
          <section className="explore-hero" data-media={hero ? true : undefined} aria-labelledby="entry-name">
            {hero ? <HeroWork shown={hero} /> : null}
            <div className="explore-hero-text">
              <h1 id="entry-name" className="heading">{entry.name}</h1>
              <p className="explore-hero-what">{coming && entry.arrives ? `${entry.what} ${entry.arrives}` : entry.what}</p>
              {coming ? null : <Link prefetch={false} href={entry.href} className="explore-hero-go btn-primary cut label inline-flex min-h-11 items-center px-6">{launcherLabel(entry.href)}</Link>}
              <InspectorSection label="How it works">
                <ol className="explore-steps">{entry.how.map((line, i) => <li key={line}><span aria-hidden="true">{i + 1}</span><p>{line}</p></li>)}</ol>
                {openIn.length > 1 ? <p className="explore-open-in">{openIn.map((tool) => <Link key={tool.id} prefetch={false} href={tool.href} className="explore-text-link">Open in {tool.name}</Link>)}</p> : null}
                <Link prefetch={false} href={`/guide/${entry.guide}`} className="explore-text-link">Read the guide</Link>
              </InspectorSection>
            </div>
          </section>
          {more.length > 0 ? <section aria-labelledby="entry-works">
            <header className="explore-section-head"><h2 id="entry-works">Made with {entry.name}</h2></header>
            <WorkGallery works={more} label={`Made with ${entry.name}`} />
          </section> : null}
          {inside.length > 0 ? <div className="explore-inside">
            <InspectorSection label={`What's in ${entry.name}`} summary={`${inside.length} features`}>
              <ul className="explore-features">
                {inside.map((feature) => <li key={feature.id}><Link prefetch={false} href={catalogPageHref(feature.id)}><span>{feature.name}</span><span>{feature.what}</span></Link></li>)}
              </ul>
            </InspectorSection>
          </div> : null}
        </div>
      </Canvas>
    </Workspace>
  );
}
