# Schema

Numbered files in `migrations/` apply in order. `user_version` matches the file prefix.

| File | Adds |
| --- | --- |
| `0001_init.sql` | users, projects, shots, assets, refs, jobs, usage_entries, settings, secret_blobs |
| `0002_pipeline.sql` | artifacts, reservations, agent_log, gates |
| `0003_call_caps.sql` | reservation units/kind/provider; usage provider columns |
| `0004_generations.sql` | generations; shots.latest_generation_id |
| `0005_avatars.sql` | avatars, avatar_views |
| `0006_project_world.sql` | projects.world_json; shot mood, lighting, cut; recipes |
| `0007_qa.sql` | qa_scores, index qa_shot; tags |
| `0008_editor.sql` | shots.trim_in_ms, shots.trim_out_ms |
| `0009_estimate.sql` | usage_entries.estimate_micro_usd |
| `0010_recast.sql` | generations.source_asset_id, recast_mode, motion_guide, draft_sha256 |
| `0012_artifact_takes.sql` | artifact_takes |
| `0013_media_names.sql` | assets.name; backfill uploaded pictures used as references |
| `0014_avatar_sheet.sql` | avatars.style_pack_id, traits_json, source_asset_id |
| `0015_sequence_instances.sql` | project_sequences: revision, reset epoch, durable clip instances and undo/redo snapshots |
| `0016_shot_framing.sql` | shots.framing (shot type, `FRAMING_OPTIONS`) |
| `0024_usage_settle.sql` | usage_entries.settle_at, billing_json; index usage_settle_due |
| `0025_asset_trash.sql` | trashed_assets: deleted files kept a while where the deployment has a Trash |
| `0026_asset_place.sql` | assets and trashed_assets: project_id, shot_id, part (where in a film a file belongs); filled once from the jobs and shots of files made before |

## qa_scores

One row per scored take. `shot_id` is null for a Generate clip with no shot. No overall column; pass is `min(identity, style)`. `motion` is stored and shown, not gated.

## tags

One row per tag on an asset. Tag text is lowercase. Search uses this table.

`assets.name` is an optional display name (1–80 characters), independent of generation prompts.

## project_sequences

One owned project head stores an ordered non-destructive sequence and its undo/redo snapshots. Each clip has a stable instance id, authored-shot and take lineage, source duration and In/Out milliseconds. Atomic revision comparison rejects stale writes. Reset epochs invalidate cached heads across connections. Legacy shots map once on first Editor read; source bytes, generations and authored rows remain intact. Job application ids survive undo so replay cannot reapply a finished instance reshoot.

## cast_voices

One row per saved voice. `key` is the Library person the voice belongs to (a reference, avatar or asset id), or `cast:<project>:<cast>` for someone who is in one project only. `voice_json` holds the sample's audio asset, its length, the fixed words that describe the voice, who chose it, and any voice ids a provider made from the sample (by the endpoint that made them). Deleting the sample asset leaves the words.

## usage_entries

One row per charged model call. `cost_source` is `reported` (the provider said what it charged), `settling` (its bill is looked up at `settle_at`, on the schedule in `nextSettleCheck`, for up to a day) or `not_reported` (the listed estimate in `estimate_micro_usd` stands). `cost_micro_usd` is the reported cost, zero before that. `billing_json` holds the provider's bill behind a cost reported after the call: its source and each line's unit, quantity, unit price, subtotal, discount and total. Every total counts `settledAmount`: the reported cost, else the estimate.
