import type { User } from "./types.js";

/**
 * Who is acting.
 * Contract:
 * - currentUser always resolves to a user with a non-empty id and name; it never prompts or throws.
 * - Repeated calls return the same id for the life of the process and across restarts.
 * - Every record the app creates uses this id as its owner, and every list is scoped to it.
 */
export interface Identity {
  currentUser(): Promise<User>;
}
