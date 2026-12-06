import { afterEach, beforeEach, describe, it } from "vitest";
import { usageMeterContract } from "@riff/core/contracts";
import { openDatabase } from "../db/database.js";
import { migrate } from "../db/migrate.js";
import { SqliteUsageMeter } from "./sqlite-usage-meter.js";

const t = { describe, it, beforeEach, afterEach };

usageMeterContract(t, async ({ clock }) => {
  const db = openDatabase(":memory:");
  migrate(db);
  return { impl: new SqliteUsageMeter(db, clock), cleanup: () => { db.close(); } };
});
