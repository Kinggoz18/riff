import { isRiffError } from "../errors.js";
import type { ErrorCode } from "../types.js";

/**
 * Minimal test-runner adapter so contract suites run under any runner with describe/it/beforeEach/afterEach.
 * Vitest: `jobQueueContract({ describe, it, beforeEach, afterEach }, make)`.
 */
export interface Runner {
  describe(name: string, fn: () => void): void;
  it(name: string, fn: () => Promise<void> | void): void;
  beforeEach(fn: () => Promise<void> | void): void;
  afterEach(fn: () => Promise<void> | void): void;
}

/** What a contract factory returns: the implementation plus a cleanup that removes temp files, closes handles, etc. */
export interface Subject<T> {
  impl: T;
  cleanup?: () => Promise<void> | void;
}

export function assert(cond: unknown, message: string): asserts cond {
  if (!cond) throw new Error(`Contract violated: ${message}`);
}

export function assertEqual<T>(actual: T, expected: T, message: string): void {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a !== e) throw new Error(`Contract violated: ${message}\n  expected: ${e}\n  actual:   ${a}`);
}

/** Asserts the promise rejects with a RiffError of the given code. */
export async function assertRejects(p: Promise<unknown>, code: ErrorCode, message: string): Promise<void> {
  try {
    await p;
  } catch (e) {
    if (isRiffError(e, code)) return;
    throw new Error(`Contract violated: ${message} (expected RiffError "${code}", got ${String(e)})`);
  }
  throw new Error(`Contract violated: ${message} (expected rejection "${code}", but it resolved)`);
}

/** Collects every item by walking all pages. */
export async function allPages<T>(fetch: (cursor: string | undefined) => Promise<{ items: T[]; nextCursor: string | null }>): Promise<T[]> {
  const out: T[] = [];
  let cursor: string | undefined;
  for (let guard = 0; guard < 10_000; guard++) {
    const page = await fetch(cursor);
    out.push(...page.items);
    if (page.nextCursor === null) return out;
    cursor = page.nextCursor;
  }
  throw new Error("Contract violated: pagination never ended");
}

/** Lets a contract wrap the runner so each test gets a fresh subject and its cleanup always runs. */
export function withSubject<T>(t: Runner, make: () => Promise<Subject<T>>): () => T {
  let current: Subject<T> | null = null;
  t.beforeEach(async () => {
    current = await make();
  });
  t.afterEach(async () => {
    await current?.cleanup?.();
    current = null;
  });
  return () => {
    assert(current, "subject is created before each test");
    return current.impl;
  };
}
