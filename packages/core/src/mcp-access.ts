import type { Id, IsoTime, MicroUsd } from "./types.js";

/**
 * Riff's tools for AI apps over HTTP (`deployment.mcpHttp` "on"): who may call them, with what, and how much each caller may
 * start in a day. The free app has none of this: its AI apps start the stdio server on the person's own computer.
 */

/** What an AI app may do for the person: read their library, prices and jobs; and start or cancel paid work. */
export const MCP_SCOPES = ["riff.read", "riff.spend"] as const;
export type McpScope = (typeof MCP_SCOPES)[number];

/** Who a request to the MCP endpoint acts for, read from its bearer token. */
export type McpCaller = {
  userId: Id;
  /** The API key, or the app's sign-in (an OAuth grant), the token belongs to. Its own daily limit applies to it. */
  grantId: Id;
  kind: "key" | "app";
  scopes: readonly McpScope[];
  /** The most this key or app may start in a UTC day, by "up to" prices; null when only the account's own caps apply. */
  dailyCapMicroUsd: MicroUsd | null;
};

/** An API key as its owner sees it. The key itself is shown once, when it is made, and never again. */
export type McpKey = {
  id: Id;
  name: string;
  /** The key's first characters, so the person can tell keys apart. */
  prefix: string;
  scopes: McpScope[];
  dailyCapMicroUsd: MicroUsd | null;
  createdAt: IsoTime;
  lastUsedAt: IsoTime | null;
};

/** An AI app the person let use Riff by signing in (an OAuth grant). */
export type McpApp = {
  id: Id;
  name: string;
  /** The app's own site, when it gave one. */
  clientUri: string | null;
  scopes: McpScope[];
  dailyCapMicroUsd: MicroUsd | null;
  createdAt: IsoTime;
  lastUsedAt: IsoTime | null;
};

/** `again`: this claim was counted before, so the room it has is the first request's, not this one's to give back. */
export type McpSpendClaim = { ok: true; again?: true } | { ok: false; spentMicroUsd: MicroUsd };

export const MCP_KEY_NAME_MAX = 60;

/**
 * Keys, signed-in apps and their daily limits.
 *
 * Contract:
 * - createKey gives the key's secret once. listKeys never carries it, newest first, without revoked keys.
 * - authenticate(secret) gives the key's caller (`kind` "key", `grantId` the key's id) and notes when it was last used;
 *   a token that is unknown, revoked or expired, or an app's token for another `resource`, gives null. A key is for
 *   this service only, whatever `resource` says.
 * - claimSpend counts the claims of the caller's grant made in the same UTC day and not released. It refuses (with the
 *   sum so far) a claim that would take that sum past the caller's `dailyCapMicroUsd`; with no cap it always allows.
 *   A claim under a key already claimed is allowed as the first was, says so (`again`) and is not counted twice. Two
 *   claims at once never both pass a cap that only one fits under.
 * - releaseSpend drops a claim (its job did not start), so its room is free again.
 * - revokeKey and revokeApp act only on the owner's own; they answer false for anything else. A revoked app's tokens
 *   stop working at once.
 * - setDailyCap changes the limit of the owner's key or app, effective for the next claim.
 */
export interface McpAccess {
  authenticate(token: string, resource: string): Promise<McpCaller | null>;
  claimSpend(caller: McpCaller, key: string, upToMicroUsd: MicroUsd): Promise<McpSpendClaim>;
  releaseSpend(caller: McpCaller, key: string): Promise<void>;
  createKey(userId: Id, input: { name: string; scopes: readonly McpScope[]; dailyCapMicroUsd: MicroUsd | null }): Promise<{ key: McpKey; secret: string }>;
  listKeys(userId: Id): Promise<McpKey[]>;
  revokeKey(userId: Id, id: Id): Promise<boolean>;
  listApps(userId: Id): Promise<McpApp[]>;
  revokeApp(userId: Id, id: Id): Promise<boolean>;
  setDailyCap(userId: Id, grantId: Id, dailyCapMicroUsd: MicroUsd | null): Promise<boolean>;
}

/** An HTTP answer the route sends as it is: a status, a JSON body (or none), and any extra headers. */
export type OAuthAnswer = { status: number; body: unknown; headers?: Record<string, string> };

/** The app asking to sign in, as the consent page shows it. */
export type OAuthClientView = { clientId: string; name: string; clientUri: string | null; redirectHost: string };

/** An authorization request that passed its checks, carried through the consent page unchanged. */
export type OAuthPending = {
  client: OAuthClientView;
  scopes: McpScope[];
  /** The query string to send back with the person's answer. */
  query: string;
};

/**
 * The authorization server an AI app signs in through, as the MCP authorization spec and OAuth 2.1 describe: metadata
 * (RFC 8414 and OIDC discovery), registration by Client ID Metadata Document or by RFC 7591, the authorization code with
 * PKCE S256, refresh tokens that rotate, resource indicators (RFC 8707) that bind every token to the MCP endpoint, and
 * revocation (RFC 7009).
 *
 * Contract:
 * - Every refusal is a plain answer the route sends as it is; nothing here throws for a bad request.
 * - checkAuthorize refuses a request with an unknown client, a redirect address the client did not register, no S256
 *   challenge, a resource other than the MCP endpoint, or an unknown scope. Where the redirect address is trusted, the
 *   refusal is a redirect back to the app with `error`; otherwise it is a message for the page.
 * - decide makes a single-use code, good for a short time, only for the signed-in person who allowed it.
 * - token exchanges a code once, for the client and redirect address it was made for, when the verifier matches the
 *   challenge; a second use of a code revokes what the first gave. A refresh token is used once and replaced.
 */
export interface McpAuthServer {
  issuer: string;
  /** The MCP endpoint's address, which every token is bound to. */
  resource: string;
  authorizationServerMetadata(): unknown;
  protectedResourceMetadata(): unknown;
  register(body: unknown): Promise<OAuthAnswer>;
  checkAuthorize(query: URLSearchParams): Promise<{ ok: true; pending: OAuthPending } | { ok: false; redirect: string | null; message: string }>;
  decide(userId: Id, query: URLSearchParams, answer: { allow: boolean; scopes: readonly McpScope[]; dailyCapMicroUsd: MicroUsd | null }): Promise<{ redirect: string } | { redirect: null; message: string }>;
  token(form: URLSearchParams, clientAuth: { id: string; secret: string } | null): Promise<OAuthAnswer>;
  revoke(form: URLSearchParams, clientAuth: { id: string; secret: string } | null): Promise<OAuthAnswer>;
}

/**
 * What the web process needs to serve MCP over HTTP. `confirmSecret` signs the confirmations large clips wait for; it is
 * the service's own secret, never sent to an app.
 */
export type McpHttpServices = {
  access: McpAccess;
  auth: McpAuthServer;
  confirmSecret: Uint8Array;
  /** Origins a browser page may call the endpoint from: the app's own. */
  allowedOrigins: readonly string[];
  /** Request limits in front of app registration and the MCP endpoint. None where only this computer can reach them. */
  rateLimit?: McpRateLimit;
  /** Writes a change to a person's keys or connected apps to the service's security log. */
  audit?: (event: McpAuditEvent) => Promise<void>;
};

/**
 * What a request is counted against: app registrations from one address, calls to the endpoint from one address (before
 * the caller is known), and calls from one key or app.
 */
export type McpRateScope = "register" | "mcp_ip" | "mcp_caller";
export type McpRateAnswer = { ok: true } | { ok: false; retryAfterSec: number };

/**
 * Counts one request and refuses it when a limit is full. How many requests, over how long, is the service's own setting.
 * A refusal is logged where the service logs refused requests.
 */
export interface McpRateLimit {
  take(scope: McpRateScope, from: { ip: string; caller?: McpCaller | null }): Promise<McpRateAnswer>;
}

/**
 * A change a person made to their keys or connected apps. Only ids, kinds and limits: never a key, a token or a prompt.
 * `id` is the key's or app's id; for a newly connected app, its client id, since its grant is made when it signs in.
 */
export type McpAuditEvent = {
  kind: "key_created" | "key_revoked" | "app_connected" | "app_revoked" | "limit_changed";
  userId: Id;
  id: string;
  ip: string | null;
  scopes?: readonly McpScope[];
  dailyCapMicroUsd?: MicroUsd | null;
};
