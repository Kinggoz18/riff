import { afterEach, beforeEach, describe, it } from "vitest";
import { jobQueueContract } from "@riff/core/contracts";
import { openDatabase } from "../db/database.js";
import { migrate } from "../db/migrate.js";
import { SqliteJobQueue } from "./sqlite-job-queue.js";

const t = { describe, it, beforeEach, afterEach };

jobQueueContract(t, async ({ clock }) => {
  const db = openDatabase(":memory:");
  migrate(db);
  return { impl: new SqliteJobQueue(db, clock), cleanup: () => { db.close(); } };
});
