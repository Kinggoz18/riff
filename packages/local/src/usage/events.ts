type Listener = () => void;

const listeners = new Set<Listener>();

/** Ledger settled. Listeners refetch the header total. */
export function subscribeSpent(fn: Listener): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

export function notifySpent(): void {
  for (const fn of listeners) fn();
}
