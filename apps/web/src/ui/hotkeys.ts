/** True when the event is a browser shortcut, not a studio hotkey. */
export function hasShortcutModifier(e: { metaKey?: boolean; ctrlKey?: boolean; altKey?: boolean }): boolean {
  return Boolean(e.metaKey || e.ctrlKey || e.altKey);
}

/** Letter or Space with no modifiers and not a held repeat. */
export function isPlainKey(
  e: { key: string; repeat?: boolean; metaKey?: boolean; ctrlKey?: boolean; altKey?: boolean },
  key: string,
): boolean {
  if (e.repeat || hasShortcutModifier(e)) return false;
  if (key === " ") return e.key === " ";
  return e.key === key || e.key === key.toUpperCase();
}
