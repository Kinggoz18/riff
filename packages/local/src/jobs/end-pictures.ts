import { comesInPartway, shotClipModel, encodeRolePick, endpointForInputs, END_FRAME_KEYS, inputProps, loadRoleModel, videoReferenceRoom, type Project, type Shot } from "@riff/core";
import { clientForRole } from "../provider/for-role.js";
import type { SecretBox } from "../secrets/secrets.js";
import type { SettingsStore } from "../settings/settings-store.js";

type Env = { settings: SettingsStore; secrets: SecretBox };

/** Whether a video model is sent a clip's first frame and no pictures of people beside it; with `last`, whether it takes a last frame too. */
async function takesFramesOnly(env: Env, key: string, last: boolean): Promise<boolean> {
  try {
    const { client, pick } = clientForRole({ roles: { ...env.settings.getModelRoles(), videoPreview: key }, role: "videoPreview", getKey: (kind) => env.secrets.getText(kind) });
    // A clip that starts from a picture is made on the model's own endpoint for one, where a provider keeps two.
    const twin = endpointForInputs(pick.id, { startUrl: "https://input.invalid/start" });
    const model = await loadRoleModel(client, twin ? { ...pick, id: twin } : pick);
    const props = inputProps(model.schema);
    return (!last || END_FRAME_KEYS.some((name) => name in props)) && videoReferenceRoom(model, false) === 0;
  } catch {
    return false;
  }
}

/**
 * Which shots are asked for on a model that takes frames only: the shot's own model, else the film's, else the default. No model
 * is looked up for a film where nobody comes into a shot partway. `about` asks it of other shots, whether or not their model
 * takes a last frame.
 */
export async function framesOnlyShots(env: Env, shots: readonly Shot[], world: Pick<Project["world"], "models">, about?: readonly Shot[]): Promise<(shot: Shot) => boolean> {
  const standing = env.settings.getModelRoles().videoPreview ?? "";
  const keyOf = (shot: Shot) => { const own = shotClipModel(shot, world); return own ? encodeRolePick(own.provider, own.id) : standing; };
  const keys = [...new Set((about ?? shots.filter(comesInPartway)).map(keyOf))].filter(Boolean);
  const alone = new Set((await Promise.all(keys.map(async (key) => ((await takesFramesOnly(env, key, !about)) ? key : "")))).filter(Boolean));
  return (shot) => alone.has(keyOf(shot));
}
