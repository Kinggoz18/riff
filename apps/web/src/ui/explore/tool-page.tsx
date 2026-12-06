import Link from "next/link";
import {
  catalogPageHref,
  featuresForTool,
  launcherLabel,
  toolExampleSrc,
  toolThumbSrc,
  type CatalogPart,
  type ToolEntry,
} from "@riff/core";
import { catalogShown } from "@riff/core";
import { deployment } from "@/brand";
import { CatalogDetail } from "./catalog-detail";

const PARTS: Array<{ id: CatalogPart; label: string }> = [
  { id: "how", label: "How" },
  { id: "examples", label: "Examples" },
  { id: "inside", label: "Features" },
];

export function ToolPage({ tool, part }: { tool: ToolEntry; part: CatalogPart }) {
  const coming = tool.status === "coming";
  const guideHref = `/guide/${tool.guide}`;
  const inside = featuresForTool(tool.id).filter((row) => catalogShown(row, deployment));
  const tabs = inside.length > 0 ? PARTS : PARTS.filter((row) => row.id !== "inside");
  const shown: CatalogPart = part === "inside" && inside.length === 0 ? "how" : part;
  return (
    <CatalogDetail id={tool.id} title={tool.name} description={tool.what} guideHref={guideHref} tabs={tabs} part={shown}
      action={
        coming ? undefined : (
          <Link href={tool.href} className="btn-primary cut label inline-flex min-h-11 items-center px-6 text-sm">
            {launcherLabel(tool.href)}
          </Link>
        )
      }
    >
      {shown === "how" ? (
        <section className="catalog-section">
          {coming ? <p className="mb-4 text-sm text-muted">{tool.arrives}</p> : null}
          <h2 className="catalog-section-title">How</h2>
          <p className="mt-3 text-sm text-muted">{tool.goodFor}</p>
          <ol className="catalog-steps">
            {tool.how.map((line, i) => (
              <li key={line} className="catalog-step">
                <p className="label text-xs text-muted">{i + 1}</p>
                <p className="mt-2 text-sm">{line}</p>
              </li>
            ))}
          </ol>
        </section>
      ) : null}
      {shown === "examples" ? (
        <section className="catalog-section">
          <h2 className="catalog-section-title">Examples</h2>
          <ul className="catalog-examples">
            {tool.examples.map((slot, i) => (
              <li key={slot} className="overflow-hidden bg-surface-2">
                <img
                  src={i === 0 ? toolThumbSrc(tool.id) : toolExampleSrc(slot)}
                  alt=""
                  className="aspect-video w-full object-cover"
                />
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {shown === "inside" ? (
        <section className="catalog-section">
          <h2 className="catalog-section-title">Features inside</h2>
          <ul className="mt-6 flex flex-col gap-3">
            {inside.map((feature) => (
              <li key={feature.id}>
                <Link href={catalogPageHref(feature.id)} className="text-sm underline decoration-hairline underline-offset-4">
                  {feature.name}
                </Link>
                <span className="text-sm text-muted"> {feature.what}</span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </CatalogDetail>
  );
}
