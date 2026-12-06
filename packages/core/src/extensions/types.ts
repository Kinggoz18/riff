import type { ProviderClient } from "../provider/types.js";
import type { ProviderKind } from "../provider/models.js";

/** What one call of an extension costs. `unknown` shows "No price listed" and needs an explicit yes before it runs. */
export type ExtensionCost =
  | { kind: "per-call"; usd: number }
  | { kind: "per-second"; usd: number }
  | { kind: "unknown" };

/** A provider that makes media through a model catalog (Replicate, Fal). */
export type ProviderExtension = {
  type: "provider";
  id: ProviderKind;
  label: string;
  builtIn: true;
  /** Builds a client from a saved key. Behavior is the same as `createProviderClient`. */
  client(key: string): ProviderClient;
};

/** One input a tool takes. `options` makes it a menu; `default` fills it in first. */
export type ExtensionInputType = "string" | "number" | "boolean" | "asset" | "list" | "json";
export type ExtensionInput = {
  type: ExtensionInputType;
  required?: boolean;
  description?: string;
  /** string and number only: shown as a menu. */
  options?: Array<string | number>;
  default?: string | number | boolean;
  /** asset only: which kind of library item it takes. */
  accept?: "image" | "video" | "audio";
  /** asset only: how the tool receives it. "dataUrl" (default) is the bytes inline; "url" is a short-lived HTTPS link, for tools that pass the media to a model that only takes links. "url" needs a bucket. */
  as?: "dataUrl" | "url";
};

/** One tool another app offers over MCP, mapped onto a role or a job kind. */
export type McpToolExtension = {
  type: "mcp-tool";
  id: string;
  label: string;
  builtIn: false;
  /** The tool's name on the MCP server. */
  tool: string;
  /** What Riff does with the output. */
  produces: "image" | "video" | "audio" | "text";
  /** JSON-schema-like description of the inputs the tool takes. */
  inputs: Record<string, ExtensionInput>;
  cost: ExtensionCost;
  /** Keep the server running between calls (closed after a minute idle). Default: start it fresh for each run. */
  keepAlive?: boolean;
};

export type Extension = ProviderExtension | McpToolExtension;
