import { encodeRolePick, loadRoleModel, pictureEndpoint, rosterAllows, schemaTakesImageIn, type CatalogModel, type ModelRoster, type ProviderClient, type RolePick } from "@riff/core";

/** Whether a pick's own endpoint for pictures may be used here: it has one, and the roster (where there is one) lists it. */
export function offeredPictureEndpoint(pick: RolePick, roster: ModelRoster | null): RolePick | null {
  const id = pictureEndpoint(pick.provider, pick.id);
  return id && rosterAllows(roster, "imageEdit", encodeRolePick(pick.provider, id)) ? { ...pick, id, version: null } : null;
}

/**
 * The endpoint a picture is made on. A provider may split one model into an endpoint for words and one that takes pictures: with
 * any picture attached, a words-only pick runs on its other half, so nobody is refused for a model that can take them.
 */
export async function modelForPictures(opts: { client: ProviderClient; pick: RolePick; model: CatalogModel; pictures: boolean; roster: ModelRoster | null }): Promise<{ pick: RolePick; model: CatalogModel }> {
  const other = opts.pictures && !schemaTakesImageIn(opts.model.schema) ? offeredPictureEndpoint(opts.pick, opts.roster) : null;
  return other ? { pick: other, model: await loadRoleModel(opts.client, other) } : { pick: opts.pick, model: opts.model };
}
