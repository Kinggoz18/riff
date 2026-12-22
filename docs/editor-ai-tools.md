# The Editor's sound tools

Four tools make or change sound with a model.
Each makes a new asset; nothing already on the timeline changes.

Lip sync, Voiceover and Sound effects are in the Editor's AI tools.
The Planner's Sound step uses the same tools for a whole cut, and Music is made there only.
The Planner is in the free app only.
Each section says where a detail holds: the Editor, the Planner, or both.

On this page:

- [Which model each tool uses](#which-model-each-tool-uses)
- [How a request is built](#how-a-request-is-built)
- [How many words an edit takes](#how-many-words-an-edit-takes)
- [How much of a clip an edit takes](#how-much-of-a-clip-an-edit-takes)
- [Lip sync](#lip-sync)
- [Voiceover](#voiceover)
- [Sound effects](#sound-effects)
- [Music](#music)
- [How a price is worked out](#how-a-price-is-worked-out)
- [How each request was checked](#how-each-request-was-checked)

## Which model each tool uses

The free app picks a model by the quality you choose in Settings, from the provider your key is for.
Riff Online uses fal's models.

| Tool | Replicate (free app) | fal (Riff Online, or a fal key in the free app) |
| --- | --- | --- |
| [Lip sync](#lip-sync) | Sync Lipsync 2, `sync/lipsync-2` | Sync Lipsync 2, `fal-ai/sync-lipsync/v2` |
| [Voiceover](#voiceover) | MiniMax Speech 02 Turbo, `minimax/speech-02-turbo` | ElevenLabs Turbo v2.5, `fal-ai/elevenlabs/tts/turbo-v2.5` |
| [Sound effects](#sound-effects) | Mirelo SFX 1.5, `mirelo/video-to-sfx-v1.5` (Mirelo SFX 1, `mirelo/video-to-sfx-v1`, at low quality) | Mirelo SFX 2.0, `mirelo-ai/sfx2.0/video-to-audio` |
| [Music](#music) | Stable Audio 2.5, `stability-ai/stable-audio-2.5`; ElevenLabs Music, `elevenlabs/music`, at high quality | Stable Audio 2.5, `fal-ai/stable-audio-25/text-to-audio`; ElevenLabs Music, `fal-ai/elevenlabs/music`, at high quality |

You can choose another model for any tool in Settings, Models.
Riff lists a model for a tool when its schema shows it does that job.

Music is made from the Planner, so it is in the free app only.
See [Music](#music).

## How a request is built

Riff reads each model's schema and sends only the fields it lists.
Names, types, required fields, choices and limits all come from the schema.

The schemas Riff pins are recorded in two files:

- `packages/core/src/provider/replicate/schema-snapshot.json`
- `packages/core/src/provider/fal/schema-snapshot.json`

Clips and sounds reach a model as links from your storage bucket.
Set one up in Settings, Storage; Riff on local disk alone says so before anything is sent.

## How many words an edit takes

Each edit takes as many words as its model does.
The limit is read from the field the words go in: the number it lists, or the one its description states.

Where Riff wraps your words in its own (a marked area, the seconds to add), that wording's room comes off the limit.

When a model lists no limit, Riff uses a named fallback from `packages/core/src/jobs/limits.ts`:

- 1,500 characters for an edit's words (`EDIT_PROMPT_MAX`);
- 4,000 characters for a voiceover (`SPEECH_TEXT_MAX`).

In the Editor, the count shows as you near the limit.
Over it, the count says how much to remove and Let it rip waits.
Nothing you type is ever cut: words over the limit are refused when the edit is queued, with the model named.

Limits of the models Riff picks:

- MiniMax Speech 02 Turbo: 10,000 characters, stated in its schema.
- ElevenLabs Turbo v2.5: none listed, so 4,000.
- Mirelo SFX 2.0: 2,000 characters.
- Mirelo SFX 1 and 1.5: none listed, so 1,500.
- ElevenLabs Music: 4,100 characters.
- Stable Audio 2.5: none listed, so 1,500.

## How much of a clip an edit takes

This holds for every Editor edit that sends the clip itself: Fix an area, Lip sync, Sound effects, Upscale and Reframe.
Extend and Bridge send a frame, not the clip, unless their model carries a clip on.

Each edit takes as long a clip as its model does.
The limit is read from the model's schema: the clip field's own description (for example "Maximum video duration is 30 seconds"), or a limit stated once for the whole model (for example "Videos are limited to 5 minutes").
The reader is `videoLimitsFromSchema` in `packages/core/src/provider/schema.ts`.
A size stated only for a clip sent inline, such as "a base64 data URI up to 8 MB", is not a limit, because Riff sends a link.

Before anything is sent, the edit's sheet shows **Part to edit**:

- It starts on the part of the clip kept on the timeline, cut to the longest clip the model takes.
- From and To choose the seconds; a clip the model can take whole offers **Whole clip**.
- The note under them says what goes to the model, or why the part cannot go, with the model named. Let it rip waits until the part fits.
- The price is for the part, not the whole clip.

When the edit is queued, the part is checked again against the model (`stepInputProblem`), so nothing the model would refuse is paid for.
Fix and Reframe make the part again, so a part is also no longer than the longest clip their model makes (`editOutputLongest`).

What happens to a part:

| Edit | What is sent | What comes back |
| --- | --- | --- |
| Fix an area | The chosen seconds. | The changed seconds, put back into the whole clip at the same frames, under the clip's own sound. |
| Lip sync | The chosen seconds, and the voice cut to the same length, starting where the part does. | The synced seconds, put back into the whole clip, speaking the voice there and keeping the clip's own sound around it. |
| Sound effects | The chosen seconds. | A sound for those seconds, laid on the timeline under that part of the clip. |
| Upscale, Reframe | The chosen seconds. | A new clip of those seconds alone, because the picture is a different size or shape and cannot go back into the clip. |

Parts are at least 1 second; Fix's marked seconds may be half a second.

### Clip limits of the models Riff picks

Read from each model's schema and public page.
"None stated" means neither the schema nor the page gives a limit, so Riff sends the whole clip unless you choose a part.

| Edit | Model | Longest clip | Other limits |
| --- | --- | --- | --- |
| Fix, Reframe (Replicate, medium and high) | Kling O1 Edit, `kwaivgi/kling-o1` | 10 seconds | At least 3 seconds, 200 MB, 720 to 2160 pixels a side. Extend from a frame makes 5 or 10 seconds. |
| Fix, Reframe (Replicate, low) | Gemini Omni 1.2 Flash, `google/gemini-omni-1.2-flash` | 15 seconds | An edit keeps the clip's length and shape. |
| Fix, Reframe (fal) | Luma Ray 3.2, `luma/agent/ray/v3.2/video-to-video` | 10 seconds | It makes 5 or 10 seconds, so a longer part would come back short. Riff asks for the length that holds the part. |
| Lip sync (Replicate) | Sync Lipsync 2, `sync/lipsync-2` | None stated | Sync's own service splits long clips into 30 to 40 second pieces |
| Lip sync (fal) | Sync Lipsync 2, `fal-ai/sync-lipsync/v2` | None stated | |
| Sound effects (Replicate) | Mirelo SFX 1.5 and 1, `mirelo/video-to-sfx-v1.5` and `-v1` | 10 seconds | Its page says a longer clip is cut to 10 seconds, so Riff asks for a part. |
| Sound effects (fal) | Mirelo SFX 2.0, `mirelo-ai/sfx2.0/video-to-audio` | None stated; makes up to 600 seconds of sound | At least 1 second |
| Upscale (Replicate, low) | ByteDance Video Upscaler, `bytedance/video-upscaler` | None stated | |
| Upscale (Replicate, medium) | Topaz Video Upscale, `topazlabs/video-upscale` | None stated | Up to 60 fps |
| Upscale (Replicate, high) | SeedVR2, `zsxkib/seedvr2` | None stated | Its page says it works on 121 frames and pads or cuts beyond that |
| Upscale (fal, low) | ByteDance Upscaler, `fal-ai/bytedance-upscaler/upscale/video` | None stated | |
| Upscale (fal, medium and high) | Topaz Precision and Generative, `topaz/upscale/video/precision` and `/generative` | 5 minutes | |

SeedVR2's page says it works on 121 frames at a time; whether it keeps a longer clip whole or cuts it is unconfirmed.

A video you import into Riff may be up to 80 seconds and 200 MB.
Recast still takes 3 to 30 seconds of it: Trim cuts that part, and nothing is spent.

## Lip sync

Makes the people in a clip speak a sound, so the mouth follows the voice.

In the Editor you give it:

- a clip on the timeline;
- a sound: a [voiceover](#voiceover) or an uploaded voice;
- your confirmation that the face and voice are yours or used with permission.

In the Planner, each shot's spoken line is placed where it starts in the shot first, inside a sound as long as the clip.

What is sent, in both:

- the clip and the sound, as links;
- the model's mode that fills a short sound with silence (`sync_mode: silence`), so the clip keeps its length.

What comes back: a new clip, the same length, speaking the sound.

Limits and formats:

- Neither schema lists a length limit.
- In the Editor the sound is sent as it is stored; voiceovers are MP3.
- In the Planner the placed voice is sent as WAV.
- Sync's Replicate schema describes its sound input as a `.wav` file.

Price: by the second of clip, $0.05 a second on both providers ($3 a minute on fal).

## Voiceover

Reads words aloud in a voice you pick.

In the Editor you give it:

- the words to say, as many as the voice's model takes ([limits](#how-many-words-an-edit-takes));
- a voice;
- your confirmation that the voice is yours or used with permission.

In the Planner, each spoken line also carries:

- how the line is said;
- what the speaker sounds like;
- the line said just before;
- the speaker's saved voice, if there is one.

What is sent, where the model lists the field:

- the words, with the model's own pause mark where they pause (MiniMax's `<#0.4#>`), in both;
- the voice, in both;
- how the line is said, as an emotion from the model's list or a speed or pitch nudge, from the Planner only;
- the line said just before (ElevenLabs' `previous_text`), from the Planner only;
- the speaker's saved voice instead of a named one, to a model that takes a sample, from the Planner only.

What comes back: one sound.

- In the Editor it goes on the sound track at the playhead, named for its words. No captions are made from it.
- In the Planner it goes under its shot, named for the shot, and Riff finds where the speech is in it, so the cut's captions follow the words.

### Voices

When a model's schema fixes its voice list, that list is what you see.
Otherwise the schema's names are examples: Riff shows the model family's published voices first, then those examples.
You can also type any other voice name the model knows.

MiniMax Speech 02 Turbo:

- 16 English system voices, each in its published voice list: CalmWoman, ConfidentWoman, PlayfulGirl, Graceful_Lady, Kind-heartedGirl, Wiselady (its default), Trustworth_Man, DecentYoungMan, ManWithDeepVoice, Jovialman, PatientMan, ReservedYoungMan, FriendlyPerson, CaptivatingStoryteller, Steadymentor and Deep-VoicedGentleman.
- Each is sent as `English_<name>`.
- Its page lists more than 30 languages; Riff does not set one.
- Its schema allows 10,000 characters and ten emotions: `auto`, `happy`, `sad`, `angry`, `fearful`, `disgusted`, `surprised`, `calm`, `fluent`, `neutral`. The Planner picks an emotion from how a line is said; the Editor leaves it to the model.

ElevenLabs Turbo v2.5 on fal:

- 21 voices: the 20 its schema gives as examples (Aria, Roger, Sarah, Laura, Charlie, George, Callum, River, Liam, Charlotte, Alice, Matilda, Will, Jessica, Eric, Chris, Brian, Daniel, Lily, Bill) and Rachel, its default.
- Its page names only Rachel and Aria.
- It has no emotion or instruction field, so in the Planner how the line is said does not change its reading.

Price: by the character of the words read.

- MiniMax on Replicate: $60 a million input tokens, one to a character, so 60 micro-dollars a character. A 58-character line is $0.0035.
- ElevenLabs on fal: $0.05 for 1,000 characters.

The price before Let it rip follows the words as you type them.
Each time you open the sheet, Words to say starts empty.

## Sound effects

Makes the sound of what happens in a clip: footsteps, doors, weather, a room.

In the Editor you give it:

- a clip on the timeline;
- what it sounds like, as many words as the model takes ([limits](#how-many-words-an-edit-takes)).

In the Planner it runs for each shot's clip, from the shot's own sounds.

What is sent:

- the clip, as a link;
- your words;
- a length equal to the clip's, inside the model's limits;
- one take, where the model lists a count (Mirelo's `num_samples: 1`; it bills per sample and makes two by default).

What comes back: one sound, as long as the clip.

- In the Editor it goes on the sound track at the playhead.
- In the Planner it goes under its shot.
- In both, a model that sends the clip back with the new sound on it is kept as its sound alone.

Limits:

- Mirelo SFX 1 and 1.5: 1 to 10 seconds, clamped to the clip.
- Mirelo SFX 2.0: 1 to 600 seconds, clamped to the clip; a clip under 1 second is refused.

Price:

- Mirelo SFX on Replicate: by the second of sound, per sample; Riff asks for one sample. $0.01 a second for 1.5, $0.007 for 1.
- Mirelo SFX 2.0: by the second of sound, per sample; Riff asks for one sample. Its page lists $0.015 a second, with a lower introductory price for a time.

## Music

Makes an instrumental bed for a cut, from the format, the genre and the mood of the shots.

It is made from the Planner's Sound step, then sits under the voices on the cut's sound track in the Editor.
The Planner is in the free app only and is still being built, so Riff Online's own screens do not offer Music.
A connected AI app can ask for it, online or on your computer: `edit_clip` with `op: music`.
See the README's Under development list.

What is sent:

- the words;
- a length equal to the cut, inside the model's limits and in its own unit;
- the model's switch that keeps it instrumental, where it has one (ElevenLabs Music's `force_instrumental`).

What comes back: one sound, named "Music".

Limits:

- Stable Audio 2.5: 1 to 190 seconds, instrumental only.
- ElevenLabs Music: 3 seconds to 10 minutes, sent in milliseconds. A shorter cut is asked for at 3 seconds and trimmed.

Price:

- Stable Audio 2.5: $0.20 a piece, whatever its length.
- ElevenLabs Music: by the minute; a piece under a minute is billed as a minute.

Replicate's ElevenLabs Music publishes no schema on its page.
Riff reads its fields from Replicate when it runs, so it is not in the recorded schemas.

## How a price is worked out

Every paid edit shows its price before Let it rip, from the model's listed price.
The price follows the model's own unit: a run, a second of clip or sound, or a character of words.

A model that costs money is never shown or recorded as free:

- When Riff can find no listed price, the free app says the model has no listed price before it runs. What it costs is still recorded when the provider reports it, and History shows "Not reported" until then.
- Riff Online refuses to run a model with no listed price, so nothing runs for 0 credits.

## How each request was checked

`packages/core/src/jobs/edit-sound-pins.test.ts` builds each tool's request for every pinned model, provider and quality.
It checks the request against that model's recorded schema: field names, required fields, choices, limits and one sample.
It also checks that each fal model's result, in the shape its schema gives, is read as the one file it made.

None of these checks calls a paid model.

| Tool | Model | How it was checked |
| --- | --- | --- |
| Lip sync | `sync/lipsync-2` | checked against the schema and run live |
| Lip sync | `fal-ai/sync-lipsync/v2` | checked against the schema, not run live |
| Voiceover | `minimax/speech-02-turbo` | checked against the schema and its published voice list, and run live |
| Voiceover | `fal-ai/elevenlabs/tts/turbo-v2.5` | checked against the schema, not run live |
| Sound effects | `mirelo/video-to-sfx-v1.5`, `mirelo/video-to-sfx-v1` | checked against the schema, not run live |
| Sound effects | `mirelo-ai/sfx2.0/video-to-audio` | checked against the schema, not run live |
| Music | `stability-ai/stable-audio-2.5` | checked against the schema |
| Music | `elevenlabs/music` | checked against the schema |
| Music | `fal-ai/stable-audio-25/text-to-audio` | checked against the schema, not run live |
| Music | `fal-ai/elevenlabs/music` | checked against the schema, not run live |

### Live runs on Replicate

Three tools were also run from the Editor on Replicate, with a real key, on one clip of about 5 seconds:

| Tool | What came back | Price |
| --- | --- | --- |
| Voiceover | One MP3 of 5.26 seconds for a 58-character line, and one of 4.73 seconds for a 60-character line. | By the character, from the listed rate: $0.0035 for the 58-character line. |
| Lip sync | A 1920x1080 clip of 5.04 seconds, speaking the line. | $0.25, as quoted before the run and recorded after it. |
| Sound effects | One take at the clip's length, 5.042 seconds. It came back as a clip with the sound on it, and is kept as its sound alone. | $0.0077 a run |

None of the fal models has been run live.
