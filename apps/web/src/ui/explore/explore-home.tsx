import Link from "next/link";
import {
  EXPLORE_ROWS, EXPLORE_ROW_LABELS, FEATURES, TOOLS, catalogPageHref, catalogShown, toolThumbSrc, writeExploreQuery, type ExploreRowId,
} from "@riff/core";
import { deployment } from "@/brand";
import { Canvas, CanvasHeader, Card, Workspace } from "@/ui/kit";

export function ExploreHome({ row }: { row: ExploreRowId }) {
  const entries = (row === "tools" ? TOOLS : FEATURES).filter(entry => catalogShown(entry, deployment));
  return (
    <Workspace className="explore-workspace">
      <CanvasHeader title="Tools and features" actions={
        <div className="kit-text-tabs catalog-tabs" role="tablist" aria-label="Explore">
          {EXPLORE_ROWS.map(id => <Link key={id} href={writeExploreQuery(id)} role="tab" aria-selected={id === row}>
            {EXPLORE_ROW_LABELS[id]}
          </Link>)}
        </div>
      }><span aria-hidden="true">Explore</span></CanvasHeader>
      <Canvas label="Explore canvas">
        <ul className="explore-grid" data-row={row}>
          {entries.map(entry => <li key={entry.id}>
            <Card className="catalog-card" name={entry.name} meta={<p>{entry.what}</p>}
              href={catalogPageHref(entry.id)}
              picture={<img src={toolThumbSrc(entry.id)} alt="" loading="lazy" />} />
          </li>)}
        </ul>
      </Canvas>
    </Workspace>
  );
}
