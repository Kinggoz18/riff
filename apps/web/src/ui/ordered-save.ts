export type SaveState = "saved" | "dirty" | "saving" | "failed";
type Entry<P> = { patch: P; revision: number };

/** Coalesced entity writes; failures retain local intent until an explicit retry. */
export class OrderedSave<P extends object> {
  private pending = new Map<string, Entry<P>>();
  private active: { key: string; entry: Entry<P> } | null = null;
  private running: Promise<boolean> | null = null;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private listeners = new Set<() => void>();
  private state: SaveState = "saved";
  revision = 0;
  epoch = 0;
  acknowledged = 0;
  error: string | null = null;
  constructor(private write: (key: string, patch: P, revision: number) => Promise<void>, private delay = 200) {}
  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; };
  snapshot = () => this.state;
  private publish(state: SaveState) { this.state = state; this.listeners.forEach(listener => listener()); }
  invalidateReads() { this.epoch++; }
  get dirty() { return this.pending.size > 0 || this.active !== null; }
  enqueue(key: string, patch: P) {
    const revision = ++this.revision;
    this.epoch++;
    this.pending.set(key, { patch: { ...this.pending.get(key)?.patch, ...patch } as P, revision });
    if (this.state === "failed") { this.publish("failed"); return; }
    this.publish(this.active ? "saving" : "dirty");
    clearTimeout(this.timer);
    this.timer = setTimeout(() => { void this.flush(); }, this.delay);
  }
  overlay(key: string): Partial<P> {
    return { ...(this.active?.key === key ? this.active.entry.patch : {}), ...this.pending.get(key)?.patch };
  }
  async flush(retry = false): Promise<boolean> {
    clearTimeout(this.timer);
    if (this.running) {
      if (!await this.running) return false;
      return this.flush(retry);
    }
    if (this.state === "failed" && !retry) return false;
    this.error = null;
    this.running = this.drain();
    try { return await this.running; }
    finally { this.running = null; }
  }
  private async drain(): Promise<boolean> {
    while (this.pending.size) {
      const [key, entry] = this.pending.entries().next().value!;
      this.pending.delete(key);
      this.active = { key, entry };
      this.publish("saving");
      try { await this.write(key, entry.patch, entry.revision); }
      catch (error) {
        const newer = this.pending.get(key);
        this.pending.set(key, { patch: { ...entry.patch, ...newer?.patch }, revision: newer?.revision ?? entry.revision });
        this.active = null;
        this.error = error instanceof Error ? error.message : "The changes could not be saved.";
        this.publish("failed");
        return false;
      }
      this.acknowledged = entry.revision;
      this.epoch++;
      this.active = null;
    }
    this.publish("saved");
    return true;
  }
  discard(): boolean {
    if (this.running || this.active) return false;
    this.pending.clear(); this.error = null; this.epoch++; this.publish("saved");
    return true;
  }
  dispose() { clearTimeout(this.timer); this.listeners.clear(); }
}
