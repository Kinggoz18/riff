/** In-memory implementations of the core interfaces. They pass the same contract suites; use them as test fakes. */
export { MemoryRepository } from "./memory-repository.js";
export { MemoryJobQueue } from "./memory-job-queue.js";
export { MemoryStorage } from "./memory-storage.js";
export { MemoryUsageMeter } from "./memory-usage-meter.js";
export { MemoryMcpAccess } from "./memory-mcp-access.js";

export { createFakeProvider, memoryFakeJobStore, setFakeJobStoreFactory } from "../provider/fake/adapter.js";
export type { FakeJobStore, FakeJobSnapshot } from "../provider/fake/adapter.js";
export {
  FAKE_SCENARIOS,
  scenarioFromInput,
  fakeTextOutput,
  FAKE_CLIP_URL,
  FAKE_HD_CLIP_URL,
  FAKE_QA_JSON,
  FAKE_TREATMENT,
  FAKE_BEATS,
  FAKE_REVIEW,
  FAKE_QA_FAIL_JSON,
  FAKE_TAGS_JSON,
  FAKE_SCENE_JSON,
  VALID_PLAN_JSON,
} from "../provider/fake/scenarios.js";
export { fakeClipBytes, fakeHdClipBytes } from "../provider/fake/clip.js";
export { FAKE_VOCALS_URL, fakeVocalsBytes } from "../provider/fake/vocals.js";
export { imageOnlyVisionSchema, klingO3Schema, mediaVisionSchema, schemaForRole } from "../provider/fake/schemas.js";
export { fakeStillBytes, FAKE_STILL_URL } from "../provider/fake/still.js";
export { fakeMaskBytes, fakeEmptyMaskBytes, FAKE_MASK_URL, FAKE_EMPTY_MASK_URL } from "../provider/fake/mask.js";
export { schemaForPin } from "../provider/fake/catalog.js";
export { SOAP_AFTER, SOAP_AFTER_PEOPLE, SOAP_BRIEF, SOAP_FIFTH, SOAP_FIFTH_PEOPLE, SOAP_SCENES, SOAP_FOURTH, SOAP_FOURTH_PEOPLE, SOAP_PLAN, SOAP_THIRD, SOAP_THIRD_PEOPLE } from "../planner/direct.fixture.js";
