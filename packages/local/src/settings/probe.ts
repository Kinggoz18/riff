import { join } from "node:path";
import type { StorageTestResult } from "@riff/core";
import { LocalStorage } from "../storage/local-storage.js";
import { defaultPathStyle, S3Storage } from "../storage/s3-storage.js";

export async function probeStorageInput(input: {
  kind: "local" | "s3";
  dataDir: string;
  localDir?: string;
  bucket?: string;
  region?: string;
  endpoint?: string;
  pathStyle?: boolean;
  accessKeyId?: string;
  secretAccessKey?: string;
}): Promise<StorageTestResult> {
  if (input.kind !== "s3") {
    return new LocalStorage(join(input.dataDir, input.localDir ?? "files")).test();
  }
  const endpoint = (input.endpoint ?? "").trim();
  const bucket = (input.bucket ?? "").trim();
  const region = (input.region ?? "").trim();
  const accessKeyId = (input.accessKeyId ?? "").trim();
  const secretAccessKey = input.secretAccessKey ?? "";
  if (!endpoint || !bucket || !region || !accessKeyId || !secretAccessKey.trim()) {
    return { ok: false, message: "Could not reach storage.", hint: "Check the endpoint, bucket, and keys." };
  }
  return new S3Storage({
    bucket,
    region,
    endpoint,
    pathStyle: input.pathStyle ?? defaultPathStyle(endpoint),
    accessKeyId,
    secretAccessKey,
  }).test();
}
