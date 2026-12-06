import { httpError, readProjectContext, writeProjectMemory } from "@/composition";
import { parseMemory } from "@riff/core";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await ctx.params;
    const project = await readProjectContext(id);
    const memory = project?.world.memory;
    if (!memory) return Response.json({ message: "That project was not found.", hint: "Pick a project from the switcher." }, { status: 404 });
    return Response.json({ project, memory });
  } catch (e) {
    const err = httpError(e);
    return Response.json({ message: "The project memory could not be loaded.", hint: err.hint || "Reload the page." }, { status: err.status });
  }
}

/** Body: { revision, cast?, look?, rules? }. A stale revision answers 409 and changes nothing. */
export async function PUT(req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await ctx.params;
    const body = (await req.json().catch(() => null)) as { revision?: unknown; cast?: unknown; look?: unknown; rules?: unknown; scene?: unknown; sceneReferences?: unknown; sceneNotes?: unknown; places?: unknown; props?: unknown } | null;
    if (!body || typeof body.revision !== "number") return Response.json({ message: "The change had no revision.", hint: "Reload the page, then try again." }, { status: 400 });
    const clean = parseMemory({ cast: body.cast, look: body.look, rules: body.rules, scene: body.scene, sceneReferences: body.sceneReferences, sceneNotes: body.sceneNotes, places: body.places, props: body.props });
    const patch = {
      ...(body.cast !== undefined ? { cast: clean.cast } : {}),
      ...(body.look !== undefined ? { look: clean.look } : {}),
      ...(body.rules !== undefined ? { rules: clean.rules } : {}),
      ...(body.scene !== undefined ? { scene: clean.scene } : {}),
      ...(body.sceneReferences !== undefined ? { sceneReferences: clean.sceneReferences } : {}),
      ...(body.sceneNotes !== undefined ? { sceneNotes: clean.sceneNotes } : {}),
      // An empty list clears places or props.
      ...(body.places !== undefined ? { places: clean.places ?? [] } : {}),
      ...(body.props !== undefined ? { props: clean.props ?? [] } : {}),
    };
    return Response.json({ memory: await writeProjectMemory(id, body.revision, patch) });
  } catch (e) {
    const err = httpError(e);
    return Response.json({ message: err.message || "The project memory could not be saved.", hint: err.hint || "Reload the page, then try again." }, { status: err.status });
  }
}
