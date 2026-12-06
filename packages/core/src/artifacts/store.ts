import { RiffError, storageLocalOnly } from "../errors.js";
import { hashJson, type HashFactory } from "../hash.js";
import type { Json } from "../json.js";
import type { Id } from "../types.js";
import { DEFAULT_PRESIGN_TTL_SEC, type ByteStream, type Storage } from "../storage.js";

export type ArtifactKind = "video" | "image" | "audio" | "mask" | "depth" | "landmarks" | "mesh" | "composite" | "scene" | "prompt" | "plan";
export type ArtifactQuality = "draft" | "final" | null;

export type Artifact = {
  sha256: string;
  kind: ArtifactKind;
  storageKey: string;
  bytes: number;
  contentType: string;
  parents: string[];
  inputsHash: string;
  inputs: Json;
  jobId: Id | null;
  projectId: Id | null;
  quality: ArtifactQuality;
  createdAt: number;
};

export type ArtifactPut = {
  kind: ArtifactKind;
  contentType: string;
  parents?: string[];
  inputs: Json;
  jobId?: Id | null;
  projectId?: Id | null;
  quality?: ArtifactQuality;
};

export type ArtifactRows = {
  get(sha256: string): Promise<Artifact | null>;
  insert(row: Artifact): Promise<void>;
  insertTake(row: Artifact): Promise<void>;
  latestTake(sha256: string): Promise<Artifact | null>;
};

/** Everything the runtime does with artifact rows: what `ArtifactStore` needs, plus the clean-up of a job's intermediate takes. */
export type ArtifactRowStore = ArtifactRows & {
  /** The latest take of each blob any of these jobs produced. */
  takesForJobs(jobIds: string[]): Promise<Artifact[]>;
  /** True when a take of this blob came from a job outside the given set. */
  usedOutside(sha256: string, jobIds: string[]): Promise<boolean>;
  /** Forgets a blob and its takes. The caller deletes the stored bytes. */
  forget(sha256: string): Promise<void>;
};

export type ArtifactRef = { sha256: string };

function hexKey(sha256: string): string {
  return `artifacts/${sha256}`;
}

async function* teeHash(body: ByteStream | Uint8Array, hash: ReturnType<HashFactory>): ByteStream {
  if (body instanceof Uint8Array) {
    hash.update(body);
    yield body;
    return;
  }
  for await (const chunk of body) {
    hash.update(chunk);
    yield chunk;
  }
}

export class ArtifactStore {
  constructor(
    private readonly storage: Storage,
    private readonly rows: ArtifactRows,
    private readonly hash: HashFactory,
    private readonly now: () => number,
  ) {}

  requireRemote(): void {
    if (this.storage.kind !== "s3") throw storageLocalOnly();
  }

  async put(body: ByteStream | Uint8Array, opts: ArtifactPut): Promise<Artifact> {
    const hasher = this.hash();
    const tmpKey = hexKey(`tmp${this.now().toString(16)}${Math.floor(Math.random() * 0xffff).toString(16)}`);
    let info;
    if (body instanceof Uint8Array) {
      hasher.update(body);
      info = await this.storage.put(tmpKey, body, { contentType: opts.contentType, contentLength: body.byteLength });
    } else {
      info = await this.storage.put(tmpKey, teeHash(body, hasher), { contentType: opts.contentType });
    }
    const sha256 = hasher.digestHex();
    const existing = await this.rows.get(sha256);
    const dest = existing?.storageKey ?? hexKey(sha256);
    if (existing) {
      await this.storage.delete(tmpKey);
    } else {
      const got = await this.storage.get(tmpKey);
      if (!got) throw new RiffError("internal", "The temp file was lost.", "Try the job again.");
      await this.storage.put(dest, got.body, { contentType: opts.contentType, contentLength: info.bytes });
      await this.storage.delete(tmpKey);
    }
    const row: Artifact = {
      sha256,
      kind: opts.kind,
      storageKey: dest,
      bytes: existing?.bytes ?? info.bytes,
      contentType: opts.contentType,
      parents: opts.parents ?? [],
      inputsHash: hashJson(opts.inputs, this.hash()),
      inputs: opts.inputs,
      jobId: opts.jobId ?? null,
      projectId: opts.projectId ?? null,
      quality: opts.quality ?? null,
      createdAt: this.now(),
    };
    if (!existing) await this.rows.insert(row);
    await this.rows.insertTake(row);
    return row;
  }

  async get(sha256: string): Promise<Artifact | null> {
    const blob = await this.rows.get(sha256);
    if (!blob) return null;
    const take = await this.rows.latestTake(sha256);
    if (!take) return blob;
    return {
      ...blob,
      parents: take.parents,
      inputsHash: take.inputsHash,
      inputs: take.inputs,
      jobId: take.jobId,
      projectId: take.projectId,
      quality: take.quality,
      createdAt: take.createdAt,
    };
  }

  async link(sha256: string, ttlSec = DEFAULT_PRESIGN_TTL_SEC): Promise<string> {
    this.requireRemote();
    const row = await this.rows.get(sha256);
    if (!row) throw storageLocalOnly();
    const url = await this.storage.presignGet(row.storageKey, ttlSec);
    if (!url) throw storageLocalOnly();
    return url;
  }
}
