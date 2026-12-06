import { afterEach, beforeEach, describe, it } from "vitest";
import { jobQueueContract, repositoryContract, storageContract, usageMeterContract } from "../contracts/index.js";
import { MemoryJobQueue, MemoryRepository, MemoryStorage, MemoryUsageMeter } from "./index.js";

const t = { describe, it, beforeEach, afterEach };

repositoryContract(t, async () => ({ impl: new MemoryRepository() }));
jobQueueContract(t, async ({ clock }) => ({ impl: new MemoryJobQueue(clock) }));
storageContract(t, async () => ({ impl: new MemoryStorage() }));
usageMeterContract(t, async ({ clock }) => ({ impl: new MemoryUsageMeter(clock) }));
