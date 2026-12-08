# The Editor's sound tools

Four tools make or change sound with a model.
Each makes a new asset; nothing already on the timeline changes.

On this page:

- [Which model each tool uses](#which-model-each-tool-uses)
- [How a request is built](#how-a-request-is-built)
- [Lip sync](#lip-sync)
- [Voiceover](#voiceover)
- [Sound effects](#sound-effects)
- [Music](#music)
- [How each request was checked](#how-each-request-was-checked)

## Which model each tool uses

The free app picks a model by the quality you choose in Settings, from the provider your key is for.
Riff Online uses fal's models.

| Tool | Replicate (free app) | fal (Riff Online, or a fal key in the free app) |
| --- | --- | --- |
| [Lip sync](#lip-sync) | Sync Lipsync 2, `sync/lipsync-2` | Sync Lipsync 2, `fal-ai/sync-lipsync/v2` |
| [Voiceover](#voiceover) | MiniMax Speech 02 Turbo, `minimax/speech-02-turbo` | ElevenLabs Turbo v2.5, `fal-ai/elevenlabs/tts/turbo-v2.5` |
| [Sound effects](#sound-effects) | MMAudio, `zsxkib/mmaudio` | Mirelo SFX 2.0, `mirelo-ai/sfx2.0/video-to-audio` |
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

## Lip sync

Makes the people in a clip speak a sound, so the mouth follows the voice.

You give it:

- a clip on the timeline;
- a sound: a [voiceover](#voiceover) or an uploaded voice;
- your confirmation that the face and voice are yours or used with permission.

What is sent:

- the clip and the sound, as links;
- the model's mode that fills a short sound with silence (`sync_mode: silence`), so the clip keeps its length.

What comes back: a new clip, the same length, speaking the sound.

Limits and formats:

- Neither schema lists a length limit.
- The sound is sent as it is stored. Voiceovers are MP3; a voice placed by the Planner is sent as WAV.
- Sync's Replicate schema describes its sound input as a `.wav` file.

Price: by the second of clip. On Replicate, $0.05 a second.

## Voiceover

Reads words aloud in a voice you pick.

You give it:

- the words, up to 4,000 characters;
- a voice;
- how the line is said, if you like;
- your confirmation that the voice is yours or used with permission.

What is sent, where the model lists the field:

- the words, with the model's own pause mark where they pause (MiniMax's `<#0.4#>`);
- the voice;
- how the line is said, as an emotion from the model's list, or a speed or pitch nudge;
- the line said just before (ElevenLabs' `previous_text`);
- a speaker's saved voice, instead of a named one, to a model that takes a sample.

What comes back: one sound on the sound track.
Riff finds where the speech is in it, so captions follow the words.

### Voices

When a model's schema fixes its voice list, that list is what you see.
Otherwise the schema's names are examples: Riff shows the model family's published voices first, then those examples.
You can also type any other voice name the model knows.

MiniMax Speech 02 Turbo:

- 16 English system voices, each in its published voice list: CalmWoman, ConfidentWoman, PlayfulGirl, Graceful_Lady, Kind-heartedGirl, Wiselady (its default), Trustworth_Man, DecentYoungMan, ManWithDeepVoice, Jovialman, PatientMan, ReservedYoungMan, FriendlyPerson, CaptivatingStoryteller, Steadymentor and Deep-VoicedGentleman.
- Each is sent as `English_<name>`.
- Its page lists more than 30 languages; Riff does not set one.
- Its schema allows 10,000 characters and ten emotions: `auto`, `happy`, `sad`, `angry`, `fearful`, `disgusted`, `surprised`, `calm`, `fluent`, `neutral`.

ElevenLabs Turbo v2.5 on fal:

- 21 voices: the 20 its schema gives as examples (Aria, Roger, Sarah, Laura, Charlie, George, Callum, River, Liam, Charlotte, Alice, Matilda, Will, Jessica, Eric, Chris, Brian, Daniel, Lily, Bill) and Rachel, its default.
- Its page names only Rachel and Aria.
- It has no emotion or instruction field, so how the line is said does not change its reading.

Price: one run per voiceover.
MiniMax on Replicate bills $60 a million input tokens (the words it reads).
Riff shows an "up to" price for one call at its bound of 12,000 tokens in, and records what the provider reports.

## Sound effects

Makes the sound of what happens in a clip: footsteps, doors, weather, a room.

You give it:

- a clip on the timeline;
- words for sounds the picture does not show, if you like.

What is sent:

- the clip, as a link;
- your words;
- a length equal to the clip's, inside the model's limits;
- one take, where the model lists a count (Mirelo's `num_samples: 1`; it bills per sample and makes two by default).

What comes back: one sound, as long as the clip, on the sound track.
A model that sends the clip back with the new sound on it is kept as its sound alone.

Limits:

- MMAudio: at least 1 second.
- Mirelo SFX 2.0: 1 to 600 seconds, clamped to the clip; a clip under 1 second is refused.

Price:

- MMAudio on Replicate: $0.0077 a run.
- Mirelo SFX 2.0: by the second of sound, per sample.

## Music

Makes an instrumental bed for a cut, from the format, the genre and the mood of the shots.

It is made from the Planner's Sound step, then sits under the voices on the cut's sound track in the Editor.
The Planner is in the free app only and is still being built, so Riff Online does not offer Music.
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

## How each request was checked

`packages/core/src/jobs/edit-sound-pins.test.ts` builds each tool's request for every pinned model, provider and quality.
It checks the request against that model's recorded schema: field names, required fields, choices, limits and one sample.
It also checks that each fal model's result, in the shape its schema gives, is read as the one file it made.

None of these checks calls a paid model.

| Tool | Model | How it was checked |
| --- | --- | --- |
| Lip sync | `sync/lipsync-2` | checked against the schema |
| Lip sync | `fal-ai/sync-lipsync/v2` | checked against the schema, not run live |
| Voiceover | `minimax/speech-02-turbo` | checked against the schema and its published voice list |
| Voiceover | `fal-ai/elevenlabs/tts/turbo-v2.5` | checked against the schema, not run live |
| Sound effects | `zsxkib/mmaudio` | checked against the schema |
| Sound effects | `mirelo-ai/sfx2.0/video-to-audio` | checked against the schema, not run live |
| Music | `stability-ai/stable-audio-2.5` | checked against the schema |
| Music | `elevenlabs/music` | not checked: no published schema |
| Music | `fal-ai/stable-audio-25/text-to-audio` | checked against the schema, not run live |
| Music | `fal-ai/elevenlabs/music` | checked against the schema, not run live |
