import { TOOLS, catalogById, catalogPageHref, catalogShown, catalogWorks, workFacts, worksShown } from "@riff/core";
import { deployment } from "@/brand";
import { Canvas, CanvasHeader, Workspace } from "@/ui/kit";
import { ToolCard, WorkGallery } from "./work-gallery";

/** Explore: the tools, then the works made in Riff. The works carry the page; a card is a picture and a few words. */
export function ExploreHome() {
  const tools = TOOLS.filter((tool) => catalogShown(tool, deployment));
  const works = worksShown(deployment).map((work) => ({ work, facts: workFacts(work, catalogById(work.entry)?.name ?? "", deployment) }));
  return (
    <Workspace className="explore-workspace">
      <CanvasHeader title="Explore" hideInspector><span aria-hidden="true">Explore</span></CanvasHeader>
      <Canvas label="Explore canvas">
        <div className="explore-page">
          <section aria-labelledby="explore-tools">
            <header className="explore-section-head"><h2 id="explore-tools">Tools</h2></header>
            <ul className="explore-tools-row">
              {tools.map((tool) => <ToolCard key={tool.id} name={tool.name} href={catalogPageHref(tool.id)} hero={catalogWorks(tool)[0] ?? null} />)}
            </ul>
          </section>
          {works.length > 0 ? <section aria-labelledby="explore-works">
            <header className="explore-section-head"><h2 id="explore-works">Made in Riff</h2></header>
            <WorkGallery works={works} label="Works made in Riff" />
          </section> : null}
        </div>
      </Canvas>
    </Workspace>
  );
}
