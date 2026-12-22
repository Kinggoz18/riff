/**
 * How a model's room for pictures is said to a person, in one place: a model that takes none (it works from a start picture and
 * words) reads as that, never as "accepts 0 references".
 */
export function referenceRoomLine(cap: number): string {
  return cap <= 0 ? "This model takes no references." : `This model accepts ${cap} ${cap === 1 ? "reference" : "references"}.`;
}

/** Why someone the words name cannot be sent to this model. */
export function noRoomLine(name: string, cap: number): string {
  return `${name} is named in the shot but this model takes ${cap <= 0 ? "no pictures of people" : `only ${cap} ${cap === 1 ? "picture" : "pictures"}`}.`;
}
