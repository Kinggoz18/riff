import Link from "next/link";
import { writeToolQuery, type CatalogPart } from "@riff/core";
import type { ReactNode } from "react";
import { Canvas, CanvasHeader, Workspace } from "@/ui/kit";

export function CatalogDetail({ id, title, description, guideHref, tabs, part, action, children }: {
  id: string;
  title: string;
  description: string;
  guideHref: string;
  tabs: readonly { id: CatalogPart; label: string }[];
  part: CatalogPart;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <Workspace className="catalog-detail">
      <CanvasHeader title={title} actions={
        <div className="kit-text-tabs catalog-tabs" role="tablist" aria-label={`${title} sections`}>
          {tabs.map(tab => <Link key={tab.id} href={writeToolQuery(id, tab.id)} role="tab" aria-selected={tab.id === part}>
            {tab.label}
          </Link>)}
        </div>
      }><span className="catalog-title" aria-hidden="true">{title}</span></CanvasHeader>
      <Canvas label={`${title} canvas`}>
        <div className="catalog-reading" data-part={part}>
          {part === "examples" ? children : null}
          <div className="catalog-intro"><p>{description}</p>{action}</div>
          {part === "examples" ? null : children}
          <Link href={guideHref} className="btn-quiet min-h-11 w-fit">Learn more</Link>
        </div>
      </Canvas>
    </Workspace>
  );
}
