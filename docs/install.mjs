/** Shared by the README and every website install block. */
export const repositoryUrl = "https://github.com/Kinggoz18/riff";
export const installCommands = [
  `git clone ${repositoryUrl}.git riff`,
  "cd riff",
  "npm ci",
  "npm run dev",
];
export const installText = installCommands.join("\n");
