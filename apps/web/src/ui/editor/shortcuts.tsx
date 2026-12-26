"use client";

import { Sheet } from "@/ui/dialog";

/** The keys the Editor already answers to, in the words of what they do. Nothing here adds a key; it only lists them. */
export const EDITOR_SHORTCUTS: ReadonlyArray<{ keys: string; does: string }> = [
  { keys: "Space", does: "Play or pause" },
  { keys: "S", does: "Split at the playhead" },
  { keys: "D", does: "Duplicate the clip" },
  { keys: "Delete", does: "Remove the clip, or the selected transition" },
  { keys: "Alt ← / Alt →", does: "Move the clip earlier or later" },
  { keys: "J", does: "Go to the next clip" },
  { keys: "V · C · T", does: "Select, Razor and Trim tools" },
  { keys: "← / →", does: "Nudge a trim edge (hold Shift for bigger steps)" },
  { keys: "G", does: "Generative edits" },
  { keys: "R", does: "Review and reshoot the clip" },
  { keys: "⌘Z / ⇧⌘Z", does: "Undo or redo" },
  { keys: "⌘Enter", does: "Export" },
  { keys: "[ / ]", does: "Show or hide the project pane or the inspector" },
  { keys: "Esc", does: "Stop marking up, stop comparing, or clear the selection" },
  { keys: "?", does: "Show these keys" },
];

export function EditorShortcuts({ onClose }: { onClose: () => void }) {
  return <Sheet title="Keyboard shortcuts" size="sm" dismiss="light" onClose={onClose}>
    <ul className="grid gap-3 text-sm" data-editor-shortcuts="">
      {EDITOR_SHORTCUTS.map(row => <li key={row.keys} className="menu-item-label"><span>{row.does}</span><kbd className="menu-item-key">{row.keys}</kbd></li>)}
    </ul>
  </Sheet>;
}
