import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { BUILT_IN_PROVIDER_IDS, iso, isProviderKind, systemClock, type Clock, type Secrets } from "@riff/core";
import type { AppDatabase } from "../db/database.js";

export const ALLOWED_SECRET_NAMES = ["replicate", "s3", "fal"] as const;

/** Keys for providers an extension adds are stored under `ext:<id>`, so the built-in names stay as they were. */
export const EXTENSION_SECRET_PREFIX = "ext:";

/**
 * A key that may read a provider's bill (for Fal, an admin key on the BILLING preset) is kept apart from the key that runs
 * models, under `billing:<provider id>`. With one saved, the usage rows of that provider's calls settle at their actual cost.
 */
export const BILLING_SECRET_PREFIX = "billing:";

export function billingSecretName(provider: string): string {
  return `${BILLING_SECRET_PREFIX}${provider}`;
}

/** The stored name for a secret: a provider extension's id becomes `ext:<id>`; everything else is unchanged. */
export function secretSlot(name: string): string {
  return isProviderKind(name) && !(BUILT_IN_PROVIDER_IDS as readonly string[]).includes(name) ? `${EXTENSION_SECRET_PREFIX}${name}` : name;
}

export function purgeUnknownSecrets(db: AppDatabase): void {
  const placeholders = ALLOWED_SECRET_NAMES.map(() => "?").join(", ");
  db.prepare(`DELETE FROM secret_blobs WHERE name NOT IN (${placeholders}) AND name NOT LIKE '${EXTENSION_SECRET_PREFIX}%' AND name NOT LIKE '${BILLING_SECRET_PREFIX}%'`).run(...ALLOWED_SECRET_NAMES);
}

export function encrypt(plain: Uint8Array, name: string, key: Buffer): { nonce: Buffer; ciphertext: Buffer } {
  const nonce = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, nonce, { authTagLength: 16 });
  cipher.setAAD(Buffer.from(name, "utf8"));
  const body = Buffer.concat([cipher.update(plain), cipher.final()]);
  const tag = cipher.getAuthTag();
  return { nonce, ciphertext: Buffer.concat([body, tag]) };
}

/** Last four characters shown in the UI. S3 uses the access key id, not the JSON blob. */
export function last4FromPlain(text: string, name: string): string {
  let src = text;
  if (name === "s3") {
    try {
      const parsed = JSON.parse(text) as { accessKeyId?: unknown };
      if (typeof parsed.accessKeyId === "string" && parsed.accessKeyId.length > 0) src = parsed.accessKeyId;
    } catch {
      // Use the raw secret string when it is not JSON.
    }
  }
  return src.length <= 4 ? src : src.slice(-4);
}

export function decrypt(row: { nonce: Buffer; ciphertext: Buffer }, name: string, key: Buffer): Uint8Array {
  const ciphertext = row.ciphertext.subarray(0, row.ciphertext.length - 16);
  const tag = row.ciphertext.subarray(row.ciphertext.length - 16);
  const decipher = createDecipheriv("aes-256-gcm", key, row.nonce, { authTagLength: 16 });
  decipher.setAAD(Buffer.from(name, "utf8"));
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]);
}

interface SecretRow {
  name: string;
  nonce: Buffer;
  ciphertext: Buffer;
  updated_at: string;
}

/** Provider keys and other secrets, wherever they come from. */
export type SecretBox = Secrets;

/** AES-256-GCM secret blobs in the local database. Decrypt only on the server. */
export class SqliteSecretBox implements Secrets {
  constructor(
    private readonly db: AppDatabase,
    private readonly key: Buffer,
    private readonly clock: Clock = systemClock,
  ) {}

  set(label: string, plain: Uint8Array): void {
    const name = secretSlot(label);
    const { nonce, ciphertext } = encrypt(plain, name, this.key);
    this.db
      .prepare(
        `INSERT INTO secret_blobs (name, nonce, ciphertext, updated_at) VALUES (?, ?, ?, ?)
         ON CONFLICT(name) DO UPDATE SET nonce = excluded.nonce, ciphertext = excluded.ciphertext, updated_at = excluded.updated_at`,
      )
      .run(name, nonce, ciphertext, iso(this.clock.now()));
  }

  get(label: string): Uint8Array | null {
    const name = secretSlot(label);
    const row = this.db.prepare("SELECT nonce, ciphertext FROM secret_blobs WHERE name = ?").get(name) as Omit<SecretRow, "name" | "updated_at"> | undefined;
    if (!row) return null;
    return decrypt({ nonce: Buffer.from(row.nonce), ciphertext: Buffer.from(row.ciphertext) }, name, this.key);
  }

  getText(name: string): string | null {
    const bytes = this.get(name);
    return bytes ? Buffer.from(bytes).toString("utf8") : null;
  }

  last4(name: string): string | null {
    const text = this.getText(name);
    if (!text) return null;
    return last4FromPlain(text, secretSlot(name));
  }

  delete(label: string): void {
    this.db.prepare("DELETE FROM secret_blobs WHERE name = ?").run(secretSlot(label));
  }
}
