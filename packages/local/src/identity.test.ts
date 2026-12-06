import { afterEach, beforeEach, describe, it } from "vitest";
import { identityContract } from "@riff/core/contracts";
import { LocalIdentity } from "./identity.js";

identityContract({ describe, it, beforeEach, afterEach }, async () => ({ impl: new LocalIdentity() }));
