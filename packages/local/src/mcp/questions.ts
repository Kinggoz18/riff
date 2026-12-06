import type { McpAnswer, McpQuestion } from "./session.js";

type Pending = { question: McpQuestion; resolve: (answer: McpAnswer) => void };
const g = globalThis as typeof globalThis & { __riffExtensionQuestions?: Map<string, Pending> };
const pending = (): Map<string, Pending> => (g.__riffExtensionQuestions ??= new Map());
const WAIT_MS = 5 * 60_000;

/** A running tool asked something. Wait for the person to answer, up to five minutes; stopping the job declines it. */
export function askPerson(jobId: string, question: McpQuestion, signal?: AbortSignal): Promise<McpAnswer> {
  return new Promise<McpAnswer>((resolve) => {
    const finish = (answer: McpAnswer) => { clearTimeout(timer); signal?.removeEventListener("abort", onAbort); pending().delete(jobId); resolve(answer); };
    const timer = setTimeout(() => finish({ action: "decline" }), WAIT_MS);
    const onAbort = () => finish({ action: "cancel" });
    signal?.addEventListener("abort", onAbort, { once: true });
    pending().set(jobId, { question, resolve: finish });
  });
}

export function pendingQuestion(jobId: string): McpQuestion | null {
  return pending().get(jobId)?.question ?? null;
}

/** False when nothing was waiting for an answer. */
export function answerQuestion(jobId: string, answer: McpAnswer): boolean {
  const held = pending().get(jobId);
  if (!held) return false;
  held.resolve(answer);
  return true;
}
