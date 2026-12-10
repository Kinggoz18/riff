type Listener = () => void;

/**
 * The listeners live on the process, not in this module. The app's build can load this module more than once in one
 * process (the worker starts from the server's start-up hook, which is bundled apart from the pages), and a cost the worker
 * records or settles must still reach every open usage stream.
 */
const LISTENERS = Symbol.for("riff.usageListeners");
type GlobalListeners = typeof globalThis & { [LISTENERS]?: Set<Listener> };

function listeners(): Set<Listener> {
  const g = globalThis as GlobalListeners;
  return (g[LISTENERS] ??= new Set());
}

/** Ledger settled. Listeners refetch the header total. */
export function subscribeSpent(fn: Listener): () => void {
  const all = listeners();
  all.add(fn);
  return () => {
    all.delete(fn);
  };
}

export function notifySpent(): void {
  for (const fn of listeners()) fn();
}
