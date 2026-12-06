import Link from "next/link";
import {
  deepLinkFor,
  launcherLabel,
  toolById,
  toolExampleSrc,
  toolThumbSrc,
  usedInLabel,
  type CatalogPart,
  type FeatureEntry,
} from "@riff/core";
import { CatalogDetail } from "./catalog-detail";

const PARTS: Array<{ id: CatalogPart; label: string }> = [
  { id: "how", label: "How" },
  { id: "examples", label: "Examples" },
  { id: "inside", label: "Use" },
];

export function FeaturePage({ feature, part }: { feature: FeatureEntry; part: CatalogPart }) {
  const coming = feature.status === "coming";
  const guideHref = `/guide/${feature.guide}`;
  const tools = feature.usedIn.map((id) => toolById(id)).filter((row) => row !== null);
  return (
    <CatalogDetail id={feature.id} title={feature.name} description={feature.what} guideHref={guideHref} tabs={PARTS} part={part}
      action={
        coming || part === "inside" ? undefined : (
          <Link href={feature.href} className="btn-primary cut label inline-flex min-h-11 items-center px-6 text-sm">
            {launcherLabel(feature.href)}
          </Link>
        )
      }
    >
      {part === "how" ? (
        <section className="catalog-section">
          {coming ? <p className="mb-4 text-sm text-muted">{feature.arrives}</p> : null}
          <h2 className="catalog-section-title">Good for</h2>
          <p className="mt-4 text-sm">{feature.goodFor}</p>
          {feature.usedIn.length > 0 ? <p className="mt-3 text-sm text-muted">{usedInLabel(feature.usedIn)}</p> : null}
          <ol className="catalog-steps">
            {feature.how.map((line, i) => (
              <li key={line} className="catalog-step">
                <p className="label text-xs text-muted">{i + 1}</p>
                <p className="mt-2 text-sm">{line}</p>
              </li>
            ))}
          </ol>
        </section>
      ) : null}
      {part === "examples" ? (
        <section className="catalog-section">
          <h2 className="catalog-section-title">Examples</h2>
          <ul className="catalog-examples">
            {feature.examples.map((slot, i) => (
              <li key={slot} className="overflow-hidden bg-surface-2">
                <img
                  src={i === 0 ? toolThumbSrc(feature.id) : toolExampleSrc(slot)}
                  alt=""
                  className="aspect-video w-full object-cover"
                />
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {part === "inside" ? (
        <section className="catalog-section">
          <h2 className="catalog-section-title">How to use it</h2>
          {coming ? (
            <p className="mt-4 text-sm text-muted">{feature.arrives}</p>
          ) : (
            <ul className="mt-6 flex flex-col gap-3">
              {tools.map((tool) => (
                <li key={tool.id}>
                  <Link href={deepLinkFor(feature, tool.id)} className="text-sm underline decoration-hairline underline-offset-4">
                    Open in {tool.name}
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>
      ) : null}
    </CatalogDetail>
  );
}
