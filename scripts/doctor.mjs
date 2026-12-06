#!/usr/bin/env node
import { checkDataFolder, checkDisk, checkEncryptionKey, checkMediaTools, checkNode } from "./lib.mjs";
import { checkFaceLandmark, checkOutsideFetch, checkPinnedModels } from "./doctor-pipeline.mjs";

checkNode();
await checkDisk();
checkDataFolder();
await checkMediaTools();
checkEncryptionKey();
await checkFaceLandmark();
await checkPinnedModels();
await checkOutsideFetch();
console.log("OK");
