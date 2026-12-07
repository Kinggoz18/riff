// Create's preview of what a take sends: the compiled words, their checks and the picture rules. The server compiles what it sends
// itself, so these only draw the line under the words and the Sent tab, and Create loads them once there are words (`promptParts`).
export { compileShot, freezeCompile, parseShotSpec, takeRuleLines } from "@riff/core";
