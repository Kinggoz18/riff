import { ManualClock } from "../clock.js";

/** Passed to every contract factory. Implementations under test must read time from `clock`. */
export interface ContractContext {
  clock: ManualClock;
}

export function newContext(): ContractContext {
  return { clock: new ManualClock() };
}
