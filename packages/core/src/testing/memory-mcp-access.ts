import type { Clock } from "../clock.js";
import { invalidInput } from "../errors.js";
import { MCP_KEY_NAME_MAX, MCP_SCOPES, type McpAccess, type McpApp, type McpCaller, type McpKey, type McpScope, type McpSpendClaim } from "../mcp-access.js";
import type { Id, MicroUsd } from "../types.js";

type KeyRow = McpKey & { userId: Id; secret: string; revoked: boolean };
type Claim = { grantId: Id; key: string; day: string; upTo: MicroUsd; released: boolean };

const day = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/** API keys and daily limits in memory, for tests. It keeps secrets as they are; a real store keeps only their hashes. */
export class MemoryMcpAccess implements McpAccess {
  private keys: KeyRow[] = [];
  private claims: Claim[] = [];
  private n = 0;
  constructor(private readonly clock: Clock) {}

  async authenticate(token: string, _resource: string): Promise<McpCaller | null> {
    const row = this.keys.find((k) => k.secret === token && !k.revoked);
    if (!row) return null;
    row.lastUsedAt = new Date(this.clock.now()).toISOString();
    return { userId: row.userId, grantId: row.id, kind: "key", scopes: [...row.scopes], dailyCapMicroUsd: row.dailyCapMicroUsd };
  }

  async claimSpend(caller: McpCaller, key: string, upToMicroUsd: MicroUsd): Promise<McpSpendClaim> {
    const today = day(this.clock.now());
    const mine = this.claims.filter((c) => c.grantId === caller.grantId && c.day === today && !c.released);
    if (mine.some((c) => c.key === key)) return { ok: true, again: true };
    const spent = mine.reduce((sum, c) => sum + c.upTo, 0);
    const cap = this.capOf(caller);
    if (cap !== null && spent + upToMicroUsd > cap) return { ok: false, spentMicroUsd: spent };
    this.claims.push({ grantId: caller.grantId, key, day: today, upTo: upToMicroUsd, released: false });
    return { ok: true };
  }

  async releaseSpend(caller: McpCaller, key: string): Promise<void> {
    for (const c of this.claims) if (c.grantId === caller.grantId && c.key === key) c.released = true;
  }

  async createKey(userId: Id, input: { name: string; scopes: readonly McpScope[]; dailyCapMicroUsd: MicroUsd | null }): Promise<{ key: McpKey; secret: string }> {
    const name = input.name.trim();
    if (!name || name.length > MCP_KEY_NAME_MAX) throw invalidInput("Give the key a name.", `Use up to ${MCP_KEY_NAME_MAX} characters.`);
    if (!input.scopes.length || input.scopes.some((s) => !(MCP_SCOPES as readonly string[]).includes(s))) throw invalidInput("Choose what the key may do.", "Read, or read and start jobs.");
    const secret = `riff_${globalThis.crypto.randomUUID().replace(/-/g, "")}${globalThis.crypto.randomUUID().replace(/-/g, "")}`;
    const key: McpKey = { id: `mk_${++this.n}`, name, prefix: secret.slice(0, 9), scopes: [...new Set(input.scopes)], dailyCapMicroUsd: input.dailyCapMicroUsd, createdAt: new Date(this.clock.now()).toISOString(), lastUsedAt: null };
    this.keys.push({ ...key, userId, secret, revoked: false });
    return { key, secret };
  }

  async listKeys(userId: Id): Promise<McpKey[]> {
    return this.keys.filter((k) => k.userId === userId && !k.revoked).reverse().map(({ userId: _u, secret: _s, revoked: _r, ...key }) => ({ ...key, scopes: [...key.scopes] }));
  }

  async revokeKey(userId: Id, id: Id): Promise<boolean> {
    const row = this.keys.find((k) => k.id === id && k.userId === userId && !k.revoked);
    if (!row) return false;
    row.revoked = true;
    return true;
  }

  async listApps(_userId: Id): Promise<McpApp[]> {
    return [];
  }

  async revokeApp(_userId: Id, _id: Id): Promise<boolean> {
    return false;
  }

  async setDailyCap(userId: Id, grantId: Id, dailyCapMicroUsd: MicroUsd | null): Promise<boolean> {
    const row = this.keys.find((k) => k.id === grantId && k.userId === userId && !k.revoked);
    if (!row) return false;
    row.dailyCapMicroUsd = dailyCapMicroUsd;
    return true;
  }

  private capOf(caller: McpCaller): MicroUsd | null {
    return this.keys.find((k) => k.id === caller.grantId)?.dailyCapMicroUsd ?? caller.dailyCapMicroUsd;
  }
}
