export type ViewAngle = {
  id: string;
  label: string;
  phrase: string;
};

export const VIEW_ANGLES: readonly ViewAngle[] = [
  { id: "front", label: "Front", phrase: "front view, eye level, plain background" },
  { id: "three-quarter", label: "Three-quarter", phrase: "three-quarter view, eye level, plain background" },
  { id: "side", label: "Side", phrase: "side view, eye level, plain background" },
  { id: "back", label: "Back", phrase: "back view, eye level, plain background" },
];

export function viewAngle(id: string | null | undefined): ViewAngle | null {
  if (!id) return null;
  return VIEW_ANGLES.find((row) => row.id === id) ?? null;
}

export function applyView(prompt: string, id: string | null | undefined): string {
  const angle = viewAngle(id);
  const body = prompt.trim();
  if (!angle) return body;
  if (!body) return angle.phrase;
  return `${body}. ${angle.phrase}`;
}
