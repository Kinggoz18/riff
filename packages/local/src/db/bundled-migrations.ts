import sql0 from "./migrations/0001_init.sql?raw";
import sql1 from "./migrations/0002_pipeline.sql?raw";
import sql2 from "./migrations/0003_call_caps.sql?raw";
import sql3 from "./migrations/0004_generations.sql?raw";
import sql4 from "./migrations/0005_avatars.sql?raw";
import sql5 from "./migrations/0006_project_world.sql?raw";
import sql6 from "./migrations/0007_qa.sql?raw";
import sql7 from "./migrations/0008_editor.sql?raw";
import sql8 from "./migrations/0009_estimate.sql?raw";
import sql9 from "./migrations/0010_recast.sql?raw";
import sql10 from "./migrations/0011_call_checkpoint.sql?raw";
import sql11 from "./migrations/0012_artifact_takes.sql?raw";
import sql12 from "./migrations/0013_media_names.sql?raw";
import sql14 from "./migrations/0015_sequence_instances.sql?raw";
import sql15 from "./migrations/0016_shot_framing.sql?raw";
import sql16 from "./migrations/0017_project_aspect_source.sql?raw";
import sql13 from "./migrations/0014_avatar_sheet.sql?raw";
import sql17 from "./migrations/0018_extension_data.sql?raw";
import sql18 from "./migrations/0019_shot_preview.sql?raw";
import sql19 from "./migrations/0020_harness.sql?raw";
import sql20 from "./migrations/0021_shot_end_picture.sql?raw";

import sql21 from "./migrations/0022_shot_spec.sql?raw";
import sql22 from "./migrations/0023_cast_voices.sql?raw";
import sql23 from "./migrations/0024_usage_settle.sql?raw";
import sql24 from "./migrations/0025_asset_trash.sql?raw";
import sql25 from "./migrations/0026_asset_place.sql?raw";

/** SQL travels with the server bundle; startup never depends on a source checkout. */
export const bundledMigrations = [
  { name: "0001_init.sql", sql: sql0 },
  { name: "0002_pipeline.sql", sql: sql1 },
  { name: "0003_call_caps.sql", sql: sql2 },
  { name: "0004_generations.sql", sql: sql3 },
  { name: "0005_avatars.sql", sql: sql4 },
  { name: "0006_project_world.sql", sql: sql5 },
  { name: "0007_qa.sql", sql: sql6 },
  { name: "0008_editor.sql", sql: sql7 },
  { name: "0009_estimate.sql", sql: sql8 },
  { name: "0010_recast.sql", sql: sql9 },
  { name: "0011_call_checkpoint.sql", sql: sql10 },
  { name: "0012_artifact_takes.sql", sql: sql11 },
  { name: "0013_media_names.sql", sql: sql12 },
  { name: "0014_avatar_sheet.sql", sql: sql13 },
  { name: "0015_sequence_instances.sql", sql: sql14 },
  { name: "0016_shot_framing.sql", sql: sql15 },
  { name: "0017_project_aspect_source.sql", sql: sql16 },
  { name: "0018_extension_data.sql", sql: sql17 },
  { name: "0019_shot_preview.sql", sql: sql18 },
  { name: "0020_harness.sql", sql: sql19 },
  { name: "0021_shot_end_picture.sql", sql: sql20 },
  { name: "0022_shot_spec.sql", sql: sql21 },
  { name: "0023_cast_voices.sql", sql: sql22 },
  { name: "0024_usage_settle.sql", sql: sql23 },
  { name: "0025_asset_trash.sql", sql: sql24 },
  { name: "0026_asset_place.sql", sql: sql25 },
] as const;
