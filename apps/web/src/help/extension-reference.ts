export type Row = [name: string, what: string];

export const PROVIDER_MANIFEST_ROWS: Row[] = [
  ["id", "The provider's name inside Riff: lowercase letters, numbers and dashes. Saved keys and model picks use it (a pick looks like toy:toy/painter). The folder under extensions must have the same name. s3, local, default, settings and fake are taken."],
  ["name", "What Settings shows for the provider: on its card, on Keys and next to its models."],
  ["version", "Shown on the card. Any text; Riff does not compare versions."],
  ["kind", "Always provider."],
  ["main", "The module that talks to the provider. builtin:<name> is a module that ships with Riff and runs inside it. Any other value is a file in the extension's folder, run in a process of its own."],
  ["contributes.local", "Only with main builtin:local: the address of a model server on this computer and the models to use from it. Such a provider has no code and no presets of its own; each listed model is offered in the roles it can fill."],
  ["permissions.net", "The hosts the extension says it reaches. They are shown to you before you turn it on, and Riff downloads a result only from these hosts. Node cannot block other traffic, so this is a declaration, not a wall."],
  ["contributes.key.label", "What the key field on Settings, Keys is called."],
  ["contributes.key.hint", "One line of help under the field, such as how the key starts."],
  ["contributes.key.url", "Where a person gets a key."],
  ["contributes.presets[]", "The models the provider offers, one row for each role and tier. They fill the model lists on Settings, Models, and each is loaded when you test the key."],
  ["  role", "What the model is used for: image, imageEdit, videoPreview, videoFinal, upscale, depth, segment, stemSplit, qaVision, describe or planner. Riff only offers a model in a role it can do, judged by its input schema."],
  ["  tier", "low, medium or high. Quality on Settings, Models picks one model per role by tier."],
  ["  id", "The model's id as the provider knows it. Riff sends it back on every call, and a role pick is provider:id."],
  ["  version", "The version or revision to pin. Riff calls getVersion with it to read the model's schema; a pin that cannot be loaded is reported as unavailable."],
  ["  name", "The label shown in the model list."],
];

export const MODEL_SCHEMA_ROWS: Row[] = [
  ["id, name, description", "How the model is listed. description is shown in the model details."],
  ["versionId", "The version the schema belongs to. Riff keeps it with each job so a re-run uses the same one."],
  ["rates", "The price, as tariff keys in dollars: usd_per_image, usd_per_run, usd_per_second, usd_per_second_480p, usd_per_second_720p, usd_per_second_1080p, usd_per_second_4k, usd_per_second_audio. A model with none shows No price listed."],
  ["schema.components.schemas.Input.properties", "The model's inputs, one entry for each field. Riff reads them to decide what the model can do and which options to offer. A model whose inputs do not fit a role is left out of that role."],
  ["  type, enum", "A text, number or choice field. enum becomes the list of choices (sizes, durations, aspect ratios); Riff only sends a value the enum lists."],
  ["  format: uri", "A field that takes a picture, clip or sound as a link. How many such fields there are, and whether the field is a list, sets how many references the model accepts."],
  ["  minimum, maximum, maxLength", "Limits Riff keeps to: a duration range, a prompt length."],
  ["  default", "Used when a job does not set the field."],
  ["  description", "Read for limits the schema cannot state, such as a 1 to 10 image range."],
  ["required", "Fields every call must fill. Riff will not start a job it cannot fill."],
  ["schema.components.schemas.Output", "What a call returns. A uri is a file Riff downloads; a list is several."],
];

export const CONTRACT_ROWS: Row[] = [
  ["initialize", "Called once when the process starts. Carries the saved key and the extension's id. The key is not sent again."],
  ["countModels, listModels, searchModels, getModel", "The model catalog. Each model carries the fields above."],
  ["listPrices", "Prices for a list of model ids, as tariff keys. Optional for a provider that puts rates on its models."],
  ["getVersion", "The input schema for one pinned model version."],
  ["submit", "Start a job: { version, model, input, idempotencyKey }. Answer with a prediction: id, status (starting, processing, succeeded, failed, canceled), output, error, costUsd and urls. The idempotency key lets Riff retry without paying twice."],
  ["getPrediction, cancelPrediction", "Poll and stop a job by its id."],
  ["storage.get, set, delete, list", "Requests the extension sends to Riff to keep what it needs between calls. Answered from Riff's database, only under the extension's own id: 5 MB, 10,000 items and 64 KB a value."],
];

export const THEME_TOKEN_ROWS: Row[] = [
  ["--bg, --surface, --surface-2, --surface-3", "The page, panels, raised panels, and panes, menus and dialogs. Text must read on all four."],
  ["--hairline, --line", "Quiet dividers and visible borders. Borders must be 3 to 1 against the page."],
  ["--text, --muted", "Main and quiet text, 4.5 to 1 on every surface."],
  ["--hot, --volt, --amber, --peach", "The pink, green and amber accents: links and active tabs, badges, and buttons."],
  ["--steel, --steel-text, --blood, --blood-text", "Blue and red for notices; the -text ones are the readable text colours."],
  ["--on-accent, --on-hot", "Text on amber, peach and green fills, and on pink fills."],
  ["--chrome", "The metallic gradient, as linear-gradient(180deg, #aaa 0%, #bbb 100%)."],
  ["--scrim, --shadow", "What dims the page behind a dialog, and the shadow under menus and dialogs. Riff uses both see-through."],
];

export const TOOL_ROWS: Row[] = [
  ["id, label", "The tool's name inside Riff and on the page."],
  ["tool", "The tool's name on the MCP server."],
  ["produces", "What it makes: text, image, audio or video. Riff checks the result is that."],
  ["inputs", "The form. Each input has a type: string, number, boolean, asset (a library item, with accept: image, video or audio), list (one item a line) or json."],
  ["  required, description, default, options", "Must be filled, help text, the value to start with, and a menu of choices (text and numbers)."],
  ["cost", "per-call or per-second, with usd. Leave it out and the tool shows No price listed and asks before each run."],
  ["server", "command, args and env that start the MCP server. Riff starts it for each run, or keeps it up a minute when keepAlive is true."],
];


/** One guide line for each field: "name: what it is for". */
export function referenceLines(rows: Row[]): string[] {
  return rows.map(([name, what]) => `${name.trim()}: ${what}`);
}
