import { afterEach, beforeEach, describe, it } from "vitest";
import { jobQueueContract, mcpAccessContract, repositoryContract, storageContract, usageMeterContract } from "../contracts/index.js";
import { MemoryJobQueue, MemoryMcpAccess, MemoryRepository, MemoryStorage, MemoryUsageMeter } from "./index.js";

const t = { describe, it, beforeEach, afterEach };

repositoryContract(t, async () => ({ impl: new MemoryRepository() }));
jobQueueContract(t, async ({ clock }) => ({ impl: new MemoryJobQueue(clock) }));
storageContract(t, async () => ({ impl: new MemoryStorage() }));
usageMeterContract(t, async ({ clock }) => ({ impl: new MemoryUsageMeter(clock) }));
mcpAccessContract(t, async ({ clock }) => ({ impl: new MemoryMcpAccess(clock) }));
