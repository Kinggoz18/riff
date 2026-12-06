import { afterEach, beforeEach, describe, it } from "vitest";
import { agentLogContract, assetTagsContract, callLedgerContract, extensionDataContract, gatesContract, preferencesContract, qaScoresContract, recipesContract, savedVoicesContract } from "@riff/core/contracts";
import { openDatabase } from "./db/database.js";
import { migrate } from "./db/migrate.js";
import { SqliteExtensionStore } from "./extensions/store.js";
import { SqliteRecipeStore } from "./jobs/recipes.js";
import { SqliteAgentLog } from "./ledger/agent-log.js";
import { SqliteGateStore } from "./ledger/gates.js";
import { SqliteLedger } from "./ledger/reservations.js";
import { SqliteQaStore } from "./qa/store.js";
import { SqliteTagStore } from "./qa/tags.js";
import { SqliteRepository } from "./repository/sqlite-repository.js";
import { SettingsPreferences } from "./settings/preferences.js";
import { SqliteSettingsBackend } from "./settings/settings-store.js";
import { SqliteVoiceStore } from "./voice/voice-store.js";

const t = { describe, it, beforeEach, afterEach };

function db() {
  const d = openDatabase(":memory:");
  migrate(d);
  return d;
}

callLedgerContract(t, async ({ clock }) => {
  const d = db();
  return { impl: { ledger: new SqliteLedger(d, clock), repository: new SqliteRepository(d) }, cleanup: () => { d.close(); } };
});
agentLogContract(t, async ({ clock }) => {
  const d = db();
  return { impl: new SqliteAgentLog(d, clock), cleanup: () => { d.close(); } };
});
gatesContract(t, async () => {
  const d = db();
  return { impl: new SqliteGateStore(d), cleanup: () => { d.close(); } };
});
qaScoresContract(t, async ({ clock }) => {
  const d = db();
  return { impl: new SqliteQaStore(d, clock), cleanup: () => { d.close(); } };
});
assetTagsContract(t, async () => {
  const d = db();
  return { impl: { tags: new SqliteTagStore(d), repository: new SqliteRepository(d) }, cleanup: () => { d.close(); } };
});
savedVoicesContract(t, async ({ clock }) => {
  const d = db();
  return { impl: new SqliteVoiceStore(d, clock), cleanup: () => { d.close(); } };
});
recipesContract(t, async () => {
  const d = db();
  return { impl: new SqliteRecipeStore(d), cleanup: () => { d.close(); } };
});
extensionDataContract(t, async () => {
  const d = db();
  return { impl: new SqliteExtensionStore(d), cleanup: () => { d.close(); } };
});
preferencesContract(t, async () => {
  const d = db();
  return { impl: new SettingsPreferences(new SqliteSettingsBackend(d)), cleanup: () => { d.close(); } };
});
