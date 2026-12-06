import { spawn, type ChildProcessByStdio } from "node:child_process";
import type { Readable, Writable } from "node:stream";
import { invalidInput } from "@riff/core";

export type McpServerCommand = { command: string; args?: string[]; env?: Record<string, string> };
/** MCP has image and audio blocks, none for video or pages: those come back as embedded resources and are read here by their mime type. */
export type McpBlock = { type: string; mimeType?: string; data?: string };
export type McpProgress = { progress: number; total?: number; message?: string };
export type McpQuestion = { message: string; schema: unknown };
export type McpAnswer = { action: "accept" | "decline" | "cancel"; content?: Record<string, unknown> };
export type McpCallOptions = {
  timeoutMs?: number;
  signal?: AbortSignal;
  onProgress?: (progress: McpProgress) => void;
  /** The tool asked the person a question mid-run. Without this, such a request is declined. */
  onQuestion?: (question: McpQuestion) => Promise<McpAnswer>;
};
export type McpResult = { text: string; blocks: McpBlock[] };

type Content = { type?: string; text?: string; mimeType?: string; data?: string; resource?: { mimeType?: string; blob?: string; text?: string } };
type Message = { id?: number | string; method?: string; params?: Record<string, unknown>; result?: { content?: Content[]; isError?: boolean }; error?: { message?: string } };

function block(c: Content): McpBlock {
  if (c.type === "resource" && c.resource?.mimeType) {
    const mime = c.resource.mimeType;
    const kind = mime.split("/")[0];
    if (c.resource.blob && (kind === "video" || kind === "image" || kind === "audio")) return { type: kind, mimeType: mime, data: c.resource.blob };
    if (typeof c.resource.text === "string" && mime === "text/html") return { type: "html", mimeType: mime, data: c.resource.text };
  }
  return { type: c.type ?? "", mimeType: c.mimeType, data: c.data };
}

/** One launched MCP server. It can serve several calls; `close` stops it. */
export class McpSession {
  private child: ChildProcessByStdio<Writable, Readable, null>;
  private nextId = 1;
  private buffer = "";
  private pending = new Map<number, { resolve: (m: Message) => void; reject: (e: Error) => void }>();
  private active = new Map<string, McpCallOptions>();
  private dead: Error | null = null;
  private questions: Promise<unknown> = Promise.resolve();

  private constructor(server: McpServerCommand) {
    this.child = spawn(server.command, server.args ?? [], { stdio: ["pipe", "pipe", "ignore"], env: { ...process.env, ...server.env } });
    this.child.on("error", () => this.fail(invalidInput("The extension could not be started.", "Check its command.")));
    this.child.on("close", () => this.fail(invalidInput("The extension stopped before it answered.", "Try again.")));
    this.child.stdin.on("error", () => undefined);
    this.child.stdout.on("data", (chunk: Buffer) => this.read(chunk.toString()));
  }

  static async open(server: McpServerCommand, timeoutMs = 30_000): Promise<McpSession> {
    const session = new McpSession(server);
    try {
      await session.request("initialize", { protocolVersion: "2025-06-18", capabilities: { elicitation: {} }, clientInfo: { name: "riff", version: "0.0.0" } }, timeoutMs);
      session.send({ jsonrpc: "2.0", method: "notifications/initialized" });
    } catch (e) {
      session.close();
      throw e;
    }
    return session;
  }

  get alive(): boolean { return this.dead === null; }

  private send(message: object): void {
    if (!this.dead) this.child.stdin.write(`${JSON.stringify(message)}\n`);
  }

  private fail(error: Error): void {
    if (this.dead) return;
    this.dead = error;
    for (const entry of this.pending.values()) entry.reject(error);
    this.pending.clear();
  }

  private read(text: string): void {
    this.buffer += text;
    for (let at = this.buffer.indexOf("\n"); at >= 0; at = this.buffer.indexOf("\n")) {
      const line = this.buffer.slice(0, at).trim();
      this.buffer = this.buffer.slice(at + 1);
      if (!line) continue;
      let msg: Message;
      try { msg = JSON.parse(line) as Message; } catch { continue; }
      this.dispatch(msg);
    }
  }

  private dispatch(msg: Message): void {
    if (msg.method === undefined) {
      const entry = typeof msg.id === "number" ? this.pending.get(msg.id) : undefined;
      if (entry && typeof msg.id === "number") { this.pending.delete(msg.id); entry.resolve(msg); }
      return;
    }
    if (msg.method === "notifications/progress") {
      const token = String(msg.params?.progressToken ?? "");
      const hooks = this.active.get(token);
      const progress = Number(msg.params?.progress);
      if (hooks?.onProgress && Number.isFinite(progress)) hooks.onProgress({ progress, ...(Number.isFinite(Number(msg.params?.total)) ? { total: Number(msg.params?.total) } : {}), ...(typeof msg.params?.message === "string" ? { message: msg.params.message } : {}) });
      return;
    }
    if (msg.id === undefined) return;
    if (msg.method === "ping") { this.send({ jsonrpc: "2.0", id: msg.id, result: {} }); return; }
    if (msg.method === "elicitation/create") { void this.ask(msg); return; }
    this.send({ jsonrpc: "2.0", id: msg.id, error: { code: -32601, message: `Method not found: ${msg.method}` } });
  }

  /** Questions are asked one at a time, through the call that is running. */
  private ask(msg: Message): Promise<void> {
    const run = async () => {
      const hooks = [...this.active.values()].find((row) => row.onQuestion);
      let answer: McpAnswer = { action: "decline" };
      if (hooks?.onQuestion) {
        try { answer = await hooks.onQuestion({ message: String(msg.params?.message ?? ""), schema: msg.params?.requestedSchema ?? null }); } catch { answer = { action: "cancel" }; }
      }
      this.send({ jsonrpc: "2.0", id: msg.id, result: answer.action === "accept" ? { action: "accept", content: answer.content ?? {} } : { action: answer.action } });
    };
    this.questions = this.questions.then(run, run);
    return this.questions as Promise<void>;
  }

  private request(method: string, params: Record<string, unknown>, timeoutMs: number, signal?: AbortSignal): Promise<Message> {
    if (this.dead) return Promise.reject(this.dead);
    const id = this.nextId++;
    return new Promise<Message>((resolve, reject) => {
      const done = (fn: () => void) => { clearTimeout(timer); signal?.removeEventListener("abort", onAbort); this.pending.delete(id); fn(); };
      const timer = setTimeout(() => done(() => { this.send({ jsonrpc: "2.0", method: "notifications/cancelled", params: { requestId: id, reason: "timeout" } }); reject(invalidInput("The extension did not answer in time.", "Try again.")); }), timeoutMs);
      const onAbort = () => done(() => { this.send({ jsonrpc: "2.0", method: "notifications/cancelled", params: { requestId: id, reason: "cancelled" } }); reject(invalidInput("The extension call was cancelled.", "")); });
      signal?.addEventListener("abort", onAbort, { once: true });
      this.pending.set(id, { resolve: (m) => done(() => resolve(m)), reject: (e) => done(() => reject(e)) });
      this.send({ jsonrpc: "2.0", id, method, params });
    });
  }

  async call(tool: string, input: Record<string, unknown>, opts: McpCallOptions = {}): Promise<McpResult> {
    const token = `p${this.nextId}`;
    this.active.set(token, opts);
    try {
      const reply = await this.request("tools/call", { name: tool, arguments: input, _meta: { progressToken: token } }, opts.timeoutMs ?? 60_000, opts.signal);
      if (reply.error) throw invalidInput(reply.error.message ?? "The extension refused the call.", "");
      const content = reply.result?.content ?? [];
      const text = content.filter((c) => c.type === "text").map((c) => c.text ?? "").join("\n");
      if (reply.result?.isError) throw invalidInput(text || "The extension reported an error.", "");
      return { text, blocks: content.filter((c) => c.type !== "text").map(block) };
    } finally {
      this.active.delete(token);
    }
  }

  /** The tools the server offers, with the inputs each one takes. */
  async listTools(timeoutMs = 15_000): Promise<Array<{ name: string; description: string; inputSchema: unknown }>> {
    const reply = await this.request("tools/list", {}, timeoutMs);
    if (reply.error) throw invalidInput(reply.error.message ?? "The server could not list its tools.", "");
    const tools = (reply.result as { tools?: unknown } | undefined)?.tools;
    return (Array.isArray(tools) ? tools : []).flatMap((row) => {
      const tool = row as { name?: unknown; description?: unknown; inputSchema?: unknown };
      return typeof tool.name === "string" && tool.name ? [{ name: tool.name, description: typeof tool.description === "string" ? tool.description : "", inputSchema: tool.inputSchema ?? null }] : [];
    });
  }

  close(): void {
    this.fail(invalidInput("The extension was stopped.", ""));
    this.child.kill("SIGTERM");
  }
}

const pool = new Map<string, { session: McpSession; timer: NodeJS.Timeout }>();
const IDLE_MS = 60_000;

/** A server that stays running between calls, closed after a minute without one. A dead one is started again. */
export async function pooledSession(key: string, server: McpServerCommand): Promise<McpSession> {
  const held = pool.get(key);
  if (held?.session.alive) { clearTimeout(held.timer); held.timer = setTimeout(() => closePooled(key), IDLE_MS); held.timer.unref(); return held.session; }
  if (held) closePooled(key);
  const session = await McpSession.open(server);
  const timer = setTimeout(() => closePooled(key), IDLE_MS);
  timer.unref();
  pool.set(key, { session, timer });
  return session;
}

export function closePooled(key: string): void {
  const held = pool.get(key);
  if (!held) return;
  clearTimeout(held.timer);
  held.session.close();
  pool.delete(key);
}
