/**
 * The same words with every run of spaces made one, and rows still rows. A pattern that looks past the spaces before or after a word
 * is tried from each of them in turn, so a long run of them, pasted by accident or on purpose, held everybody else up for minutes.
 */
export const oneSpaced = (text: string): string => text.replace(/[^\S\n]+/g, " ").replace(/ ?\n[ \n]*/g, "\n");
