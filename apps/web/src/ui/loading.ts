/**
 * Code-level loading chrome. Flip `animated` to false to disable the top bar
 * and local busy pulses without changing any screen UI.
 */
export const LOADING = {
  animated: true,
} as const;

type Listener = () => void;

let local = 0;
const listeners = new Set<Listener>();

function notify() {
  for (const fn of listeners) fn();
}

export function loadingActive(): boolean {
  return LOADING.animated && local > 0;
}

export function subscribeLoading(fn: Listener): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

export function beginLocalLoading(): void {
  if (!LOADING.animated) return;
  local += 1;
  notify();
}

export function endLocalLoading(): void {
  if (!LOADING.animated) return;
  local = Math.max(0, local - 1);
  notify();
}

/** Run work under the local loading counter (page fetches, etc.). */
export async function withLocalLoading<T>(work: () => Promise<T>): Promise<T> {
  beginLocalLoading();
  try {
    return await work();
  } finally {
    endLocalLoading();
  }
}
