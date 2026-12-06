export function personModelRoot(dataDir: string): string;
export function personModelsReady(dataDir: string): Promise<boolean>;
export function ensurePersonModels(dataDir: string, fetchFn?: typeof fetch): Promise<void>;
