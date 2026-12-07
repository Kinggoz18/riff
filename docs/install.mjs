/** Shared by the README and every website install block. */
export const repositoryUrl = "https://github.com/Kinggoz18/riff";
export const siteUrl = "https://riffstudioai.com";

/**
 * The one-command installers. The website serves this repository's install.sh and install.ps1 at these addresses; each
 * installs the latest release into a folder of its own and adds the `riff` command.
 */
export const installers = [
  { id: "unix", label: "macOS and Linux", shell: "Terminal", script: "install.sh", fence: "sh", command: `curl -fsSL ${siteUrl}/install.sh | sh` },
  { id: "windows", label: "Windows", shell: "PowerShell", script: "install.ps1", fence: "powershell", command: `irm ${siteUrl}/install.ps1 | iex` },
];

/** By hand, from a Git checkout: the route for changing Riff's code. */
export const installCommands = [
  `git clone ${repositoryUrl}.git riff`,
  "cd riff",
  "npm ci",
  "npm run dev",
];
export const installText = installCommands.join("\n");
