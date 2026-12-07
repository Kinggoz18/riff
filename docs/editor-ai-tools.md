# The Editor's sound tools

Four tools in the Editor make or change sound with a model: Lip sync, Voiceover, Sound effects and Music. Each one makes a new asset and leaves what is already on the timeline as it is. This page says what each tool does, which model it uses, what that model accepts and how it is priced.

Every request is built from the model's own schema: Riff reads the field names, types, required fields, choices and limits from it and sends only the fields it lists. The schemas Riff pins are recorded in `packages/core/src/provider/replicate/schema-snapshot.json` and `packages/core/src/provider/fal/schema-snapshot.json`. `packages/core/src/jobs/edit-sound-pins.test.ts` builds each tool's request for every pinned model and checks it against that model's schema.

Pictures and clips reach a model as links from your storage bucket, so these tools need a bucket set up in Settings, Storage. Riff on local disk alone says so before anything is sent.

## Which model each tool uses

The free app takes its models from the quality you pick in Settings, from whichever provider your key is for; Riff Online uses fal's.

| Tool | Free app, low and medium quality | Free app, high quality | Riff Online (fal), every quality |
| --- | --- | --- | --- |
| Lip sync | Sync Lipsync 2 (`sync/lipsync-2`) | the same | Sync Lipsync 2 (`fal-ai/sync-lipsync/v2`) |
| Voiceover | MiniMax Speech 02 Turbo (`minimax/speech-02-turbo`) | the same | ElevenLabs Turbo v2.5 (`fal-ai/elevenlabs/tts/turbo-v2.5`) |
| Sound effects | MMAudio (`zsxkib/mmaudio`) | the same | Mirelo SFX 2.0 (`mirelo-ai/sfx2.0/video-to-audio`) |
| Music (free app only, see below) | Stable Audio 2.5 (`stability-ai/stable-audio-2.5`) | ElevenLabs Music (`elevenlabs/music`) | not offered; a key for fal in the free app uses Stable Audio 2.5 (`fal-ai/stable-audio-25/text-to-audio`) at low and medium and ElevenLabs Music (`fal-ai/elevenlabs/music`) at high |

Any other model that does the same job can be chosen in Settings, Models. Riff lists a model for a tool when its schema shows it can do that job: a clip and a sound in and a clip out for Lip sync, words in and a sound out for Voiceover, a clip in and a sound out for Sound effects, and words with a length in and a sound out for Music.

## Lip sync

Makes the people in a clip speak a sound: the mouth follows the voice.

- **You give it:** a clip on the timeline and a sound (a voiceover or an uploaded voice). It asks you to confirm the face and voice are yours or used with permission.
- **What is sent:** the clip and the sound as links, and the model's choice that fills a sound shorter than the clip with silence (`sync_mode: silence`), so the clip keeps its whole length.
- **What comes back:** a new clip with the same picture length, speaking the sound.
- **Limits:** the clip's own; Sync lists no length limit in its schema. The sound is sent as it is stored. Voices Riff makes are MP3; Sync's schema describes its input as a `.wav` file, and a voice placed by the Planner is sent as WAV.
- **Price:** by the second of clip. Sync Lipsync 2 on Replicate: $0.05 a second.

## Voiceover

Reads words aloud in a voice you pick.

- **You give it:** the words (up to 4,000 characters in the Editor), a voice, and how they are said. It asks you to confirm the voice is yours or used with permission.
- **What is sent:** the words; a pause mark where the words pause, when the model documents one (MiniMax's `<#0.4#>`); the voice; and how the line is said, mapped onto the fields the model lists (an emotion from its list, a speed or a pitch nudge, or an instruction). The words said just before go in the model's own field for them, where it has one (ElevenLabs' `previous_text`). Where a model takes a sample of a voice to match, a speaker's saved voice is sent instead of a named one.
- **What comes back:** one sound file, placed on the sound track. Riff finds where the speech is in it, so captions follow the words.
- **Voices:** the list comes from the model's schema when the schema fixes it. Otherwise the schema's names are examples: Riff offers the model family's own published voices first, then the schema's examples. You can also type another voice name the model knows.
  - MiniMax Speech 02 Turbo: 16 English system voices, from its published voice list: CalmWoman, ConfidentWoman, PlayfulGirl, Graceful_Lady, Kind-heartedGirl, Wiselady (its default), Trustworth_Man, DecentYoungMan, ManWithDeepVoice, Jovialman, PatientMan, ReservedYoungMan, FriendlyPerson, CaptivatingStoryteller, Steadymentor and Deep-VoicedGentleman, each sent as `English_<name>`. Its page lists more than 30 languages; its schema allows up to 10,000 characters and ten emotions (`auto`, `happy`, `sad`, `angry`, `fearful`, `disgusted`, `surprised`, `calm`, `fluent`, `neutral`).
  - ElevenLabs Turbo v2.5: the 21 voices its schema names (Aria, Roger, Sarah, Laura, Charlie, George, Callum, River, Liam, Charlotte, Alice, Matilda, Will, Jessica, Eric, Chris, Brian, Daniel, Lily, Bill, and Rachel, its default).
- **Price:** one run per voiceover. MiniMax on Replicate bills $60 a million input tokens (the words it reads); Riff shows an "up to" price for one call at its bound of 12,000 tokens in, and records what the provider reports.

## Sound effects

Makes the sound of what happens in a clip: footsteps, doors, weather, a room.

- **You give it:** a clip on the timeline, and words for sounds the picture does not show, if you like.
- **What is sent:** the clip as a link, the words, a length equal to the clip's (inside the model's own limits), and one take where the model lists a count (Mirelo's `num_samples: 1`; it bills per sample).
- **What comes back:** one sound as long as the clip, placed on the sound track. A model that sends the clip back with the new sound on it is kept as its sound alone.
- **Limits:** MMAudio takes at least 1 second. Mirelo SFX 2.0 makes 1 to 600 seconds, clamped to the clip's length, and refuses a clip under 1 second.
- **Price:** MMAudio on Replicate: $0.0077 a run. Mirelo SFX 2.0 is billed by the second of sound, per sample.

## Music

Makes an instrumental bed for a cut. It is made from the Planner's Sound step, from the format, the genre and the mood of the shots, and the bed then sits on the cut's sound track in the Editor. The Planner is in the free app only and is still being built (see the README's Under development list), so Riff Online does not offer Music.

- **What is sent:** the words, a length equal to the cut (inside the model's own limits, in its own unit), and the model's switch that keeps it instrumental where it has one (ElevenLabs Music's `force_instrumental`).
- **What comes back:** one sound file, named "Music", placed under the voices.
- **Limits:** Stable Audio 2.5 makes 1 to 190 seconds, instrumental only. ElevenLabs Music makes 3 seconds to 10 minutes, sent in milliseconds; a cut shorter than 3 seconds is asked for at 3 and trimmed.
- **Price:** Stable Audio 2.5: $0.20 a piece, whatever its length. ElevenLabs Music: by the minute of music, a piece under a minute billed as a minute.
- **Replicate's ElevenLabs Music** publishes no schema on its page, so Riff reads its fields from Replicate when it runs rather than from a recorded copy.

## What is not checked here

These checks read each model's schema and public page; none of them calls a paid model. Whether a provider accepts each request is confirmed only by running it with a real key.
