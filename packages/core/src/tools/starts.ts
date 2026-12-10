/**
 * The first step for someone arriving from one of the site's tool pages (`?start=<page>` on the app screen its button opens).
 * Each names the job in a few words, says the one thing to do first, and offers it as a button; the person can always leave
 * it and look around. Keyed by the site's page slugs (riff-studio-landing `TOOL_PAGES`); an unknown key shows nothing.
 */
export type StartAction = "upload-video" | "upload-photo" | "begin";
/** What follows the upload by itself: Remove background opens on the new photo or clip. */
export type StartThen = "remove-background";
export type StartCard = { title: string; says: string; step: StartAction; then?: StartThen };

export const START_CARDS: Readonly<Record<string, StartCard>> = {
  "ai-video-generator": { title: "Make a video", says: "Write what happens in the shot. Add a photo of your character if you have one, then see the price and make it.", step: "begin" },
  "free-ai-video-generator": { title: "Make a video", says: "Write what happens in the shot. Add a photo of your character if you have one, then see the price and make it.", step: "begin" },
  "image-to-video": { title: "Turn a photo into a video", says: "Add your photo as the start frame, write how it should move, and see the price before you make it.", step: "begin" },
  "ai-image-generator": { title: "Make a picture", says: "Write the picture you want. Add photos for the model to match if you have them.", step: "begin" },
  "image-background-remover": { title: "Remove a background", says: "Upload a photo. Then press Remove background, see the cutout beside it, and save it or keep editing.", step: "upload-photo", then: "remove-background" },
  "video-background-remover": { title: "Remove a video's background", says: "Upload a clip. Remove background opens on it with its price. Press Let it rip, and the transparent clip takes its place on the timeline.", step: "upload-video", then: "remove-background" },
  "video-speed-changer": { title: "Change a video's speed", says: "Upload a clip. Then select it and set Speed under Clip, from slow motion to fast forward.", step: "upload-video" },
  "add-text-to-video": { title: "Add text to a video", says: "Upload a clip. Then choose T on the timeline, type your words, and drag them into place.", step: "upload-video" },
  "resize-video-for-reels-shorts": { title: "Resize for Reels and Shorts", says: "Upload a clip. Then choose Portrait 9:16 when you export, and fill or fit the frame.", step: "upload-video" },
  "ai-video-editor": { title: "Edit a video with AI", says: "Upload your clips or photos. Then select one and choose ✦ to fix, extend, reframe or give it a voice.", step: "upload-video" },
  "ai-voiceover": { title: "Add a voiceover", says: "Upload a clip. Then choose ✦, pick Voiceover, type the words and choose a voice.", step: "upload-video" },
  "ai-lip-sync": { title: "Lip sync a clip", says: "Upload a clip with a face in it. Then choose ✦, then Lip sync.", step: "upload-video" },
  "ai-sound-effects": { title: "Add sound effects", says: "Upload a clip. Then choose ✦, pick Sound effects, and say what should be heard.", step: "upload-video" },
  "video-color-match-and-loudness": { title: "Match colour and loudness", says: "Upload your clips. Then turn on Finish when you export, and they look and sound like one film.", step: "upload-video" },
  "ai-face-swap-video": { title: "Swap who is in a video", says: "Upload the clip, then add a photo of who should be in it. The motion and timing stay.", step: "begin" },
};

export function startCardFor(key: string | null | undefined): StartCard | null {
  return key && Object.hasOwn(START_CARDS, key) ? START_CARDS[key]! : null;
}
