import { cpSync, writeFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "./test";
import { shotDir } from "./shot";

const SERVER = `let b="";process.stdin.on("data",c=>{b+=c;let i;while((i=b.indexOf("\\n"))>=0){const l=b.slice(0,i);b=b.slice(i+1);if(!l.trim())continue;const m=JSON.parse(l);if(m.id===undefined)continue;const r=x=>process.stdout.write(JSON.stringify({jsonrpc:"2.0",id:m.id,result:x})+"\\n");m.method==="initialize"?r({protocolVersion:"2025-06-18",capabilities:{tools:{}},serverInfo:{name:"fake"}}):r({content:[{type:"text",text:"noted: "+m.params.arguments.prompt}]})}});`;

test("an extension from extensions.json asks before an unpriced call, then runs as a job", async ({ page }) => {
  test.setTimeout(90_000);
  const dir = process.env.RIFF_DATA_DIR!;
  writeFileSync(join(dir, "ext-server.cjs"), SERVER);
  writeFileSync(join(dir, "extensions.json"), JSON.stringify({ extensions: [{ id: "notes", label: "Notes", tool: "note", produces: "text", inputs: { prompt: { type: "string", required: true } }, server: { command: process.execPath, args: [join(dir, "ext-server.cjs")] } }] }));
  try {
    await page.request.put("/api/settings", { data: { onboarded: true, storage: { kind: "local", localDir: "files" }, retentionDays: 14 } });
    const listed = (await (await page.request.get("/api/extensions")).json()) as { items: Array<{ id: string; cost: { kind: string }; server?: unknown }> };
    expect(listed.items.map(row => row.id)).toEqual(["notes"]);
    expect(listed.items[0]).not.toHaveProperty("server");
    const refused = await page.request.post("/api/extensions", { data: { extensionId: "notes", input: { prompt: "hi" } } });
    expect(refused.status()).toBe(400);
    expect((await refused.json()).message).toMatch(/No price listed/);
    const queued = await page.request.post("/api/extensions", { data: { extensionId: "notes", input: { prompt: "hi" }, confirmUnpriced: true, idempotencyKey: `e2e-${Date.now()}` } });
    expect(queued.ok()).toBe(true);
    const { id } = (await queued.json()) as { id: string };
    await expect.poll(async () => (await (await page.request.get(`/api/jobs/${id}`)).json()).status, { timeout: 30_000 }).toBe("succeeded");
    expect((await (await page.request.get(`/api/jobs/${id}`)).json()).result).toMatchObject({ text: "noted: hi", assetId: null });
  } finally {
    rmSync(join(dir, "extensions.json"), { force: true });
  }
});

test("Settings, Extensions shows how to connect and runs a tool from the page", async ({ page }) => {
  test.setTimeout(90_000);
  const dir = process.env.RIFF_DATA_DIR!;
  writeFileSync(join(dir, "ext-server.cjs"), SERVER);
  writeFileSync(join(dir, "extensions.json"), JSON.stringify({ extensions: [{ id: "notes", label: "Notes", tool: "note", produces: "text", inputs: { prompt: { type: "string", required: true } }, server: { command: process.execPath, args: [join(dir, "ext-server.cjs")] } }] }));
  try {
    await page.request.put("/api/settings", { data: { onboarded: true, storage: { kind: "local", localDir: "files" }, retentionDays: 14 } });
    await page.goto("/settings/extensions?section=connect");
    await expect(page.locator("[data-mcp-config]")).toContainText("scripts/mcp.mjs");
    await expect(page.locator("[data-connect]").getByRole("link", { name: "See how" })).toHaveAttribute("href", "/guide/connect#use-riff");
    expect((await page.request.get("/library/extensions", { maxRedirects: 0 })).status()).toBe(307);
    await page.getByRole("tab", { name: "Tools" }).click();
    const run = page.getByRole("button", { name: "Let it rip" });
    await expect(page.locator("[data-price-line]")).toHaveText("No price listed");
    await expect(run).toBeDisabled();
    await page.getByLabel("prompt").fill("from the page");
    await expect(run).toBeDisabled();
    await page.getByLabel("Run it without a price").check();
    await expect(run).toBeEnabled();
    await run.click();
    await expect(page.locator("[data-extension-status]")).toHaveText("Ready", { timeout: 30_000 });
    await expect(page.locator("[data-extension-text]")).toHaveText("noted: from the page");
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  } finally {
    rmSync(join(dir, "extensions.json"), { force: true });
  }
});

const ASKER = `let b="";let hold=null;const out=o=>process.stdout.write(JSON.stringify(o)+"\\n");process.stdin.on("data",c=>{b+=c;let i;while((i=b.indexOf("\\n"))>=0){const l=b.slice(0,i);b=b.slice(i+1);if(!l.trim())continue;const m=JSON.parse(l);
if(m.method==="initialize")out({jsonrpc:"2.0",id:m.id,result:{protocolVersion:"2025-06-18",capabilities:{tools:{}},serverInfo:{name:"asker"}}});
else if(m.method==="tools/call"){hold=m.id;out({jsonrpc:"2.0",method:"notifications/progress",params:{progressToken:m.params._meta.progressToken,progress:1,total:2,message:"Choosing a colour"}});out({jsonrpc:"2.0",id:700,method:"elicitation/create",params:{message:"Which colour?",requestedSchema:{type:"object",properties:{colour:{type:"string",enum:["red","blue"]}}}}});}
else if(m.id===700){out({jsonrpc:"2.0",id:hold,result:{content:[{type:"text",text:"picked "+(m.result.content?m.result.content.colour:"nothing")},{type:"resource",resource:{uri:"u",mimeType:"text/html",text:"<p>drawn page</p>"}}]}});}}});`;

test("a tool can report progress, ask a question mid-run and draw a page", async ({ page }) => {
  test.setTimeout(90_000);
  const dir = process.env.RIFF_DATA_DIR!;
  writeFileSync(join(dir, "ext-asker.cjs"), ASKER);
  writeFileSync(join(dir, "extensions.json"), JSON.stringify({ extensions: [{ id: "asker", label: "Asker", tool: "go", produces: "text", inputs: { items: { type: "list", description: "One per line" }, config: { type: "json" } }, server: { command: process.execPath, args: [join(dir, "ext-asker.cjs")] } }] }));
  try {
    await page.request.put("/api/settings", { data: { onboarded: true, storage: { kind: "local", localDir: "files" }, retentionDays: 14 } });
    await page.goto("/settings/extensions?section=tools");
    await page.getByLabel("config").fill("{ not json");
    await expect(page.getByRole("button", { name: "Let it rip" })).toBeDisabled();
    await page.getByLabel("config").fill('{"depth": 2}');
    await page.getByLabel("items").fill("a\nb");
    await page.getByLabel("Run it without a price").check();
    await page.getByRole("button", { name: "Let it rip" }).click();
    const form = page.locator("[data-extension-question]");
    await expect(form).toContainText("Which colour?", { timeout: 30_000 });
    await expect(page.locator("[data-extension-status]")).toContainText("Choosing a colour");
    await form.getByRole("combobox", { name: "colour" }).click();
    await page.getByRole("option", { name: "blue" }).click();
    await form.getByRole("button", { name: "Answer" }).click();
    await expect(page.locator("[data-extension-status]")).toHaveText("Ready", { timeout: 30_000 });
    await expect(page.locator("[data-extension-text]")).toHaveText("picked blue");
    await expect(page.frameLocator("[data-extension-html]").getByText("drawn page")).toBeVisible();
    await page.getByRole("tab", { name: "Connect apps" }).click();
    await page.getByRole("button", { name: "Copy", exact: true }).click();
  } finally {
    rmSync(join(dir, "extensions.json"), { force: true });
  }
});

test("a provider extension is installed, turned on, and gets its own key field", async ({ page }) => {
  test.setTimeout(90_000);
  const dir = process.env.RIFF_DATA_DIR!;
  cpSync(join(process.cwd(), "packages/local/src/extensions/fixtures/toy"), join(dir, "extensions/toy"), { recursive: true });
  try {
    await page.request.put("/api/settings", { data: { onboarded: true, storage: { kind: "local", localDir: "files" }, retentionDays: 14 } });
    await page.goto("/settings/extensions");
    const row = page.locator("[data-provider-extension=toy]");
    await expect(row).toContainText("files.toy.test");
    await expect(row).toContainText("cannot read other files or start other programs");
    await row.getByRole("checkbox").check();
    await expect(page.locator("[data-provider-note]")).toContainText("Toy provider is on");
    // It shows whether a key is saved, and links to where keys and models are managed.
    await expect(row.locator("[data-provider-status]")).toHaveAttribute("data-provider-status", "no-key");
    await expect(row.getByRole("link", { name: "Manage key" })).toHaveAttribute("href", "/settings/keys");
    await expect(row.getByRole("link", { name: "Manage models" })).toHaveAttribute("href", "/settings/models");
    await expect(page.locator("[data-provider-extension=replicate] [data-provider-status]")).toBeVisible();
    await expect(page.getByRole("link", { name: "provider fields" })).toHaveAttribute("href", "/guide/connect#provider-fields");
    await page.goto("/settings/keys");
    await page.getByText("Other providers").click();
    await page.getByLabel("Toy API key").fill("toy-key-1234");
    await page.getByRole("button", { name: "Test key" }).click();
    await expect(page.getByText(/Connected\. \d+ models? ready\./).last()).toBeVisible({ timeout: 30_000 });
    // Its models are in Settings, Models, in the role they were declared for, with the rest.
    const before = ((await (await page.request.get("/api/settings")).json()) as { modelRoles: { image: string } }).modelRoles.image;
    await page.goto("/settings/models");
    await page.getByRole("radio", { name: "Custom", exact: true }).check();
    if (!await page.getByLabel(/^image$/i).isVisible()) await page.getByText("Model roles", { exact: true }).click();
    await page.getByLabel(/^image$/i).fill("toy:toy/painter");
    await page.getByRole("button", { name: /^save$/i }).click();
    await expect.poll(async () => ((await (await page.request.get("/api/settings")).json()) as { modelRoles: { image: string } }).modelRoles.image, { timeout: 30_000 }).toBe("toy:toy/painter");
    await page.request.put("/api/settings", { data: { modelRoles: { image: before } } });
    await page.goto("/settings/extensions");
    await expect(page.locator("[data-provider-extension=toy] [data-provider-status]")).toHaveAttribute("data-provider-status", "connected");
    await page.locator("[data-provider-extension=toy]").getByRole("checkbox").uncheck();
    await expect(page.locator("[data-provider-note]")).toContainText("Toy provider is off");
  } finally {
    await page.request.put("/api/extensions/providers", { data: { id: "toy", enabled: false } });
    rmSync(join(dir, "extensions/toy"), { recursive: true, force: true });
  }
});

test("default providers and themes cannot be removed", async ({ page }) => {
  await page.request.put("/api/settings", { data: { onboarded: true, storage: { kind: "local", localDir: "files" } } });
  await page.goto("/settings/extensions");
  for (const id of ["replicate", "fal"]) {
    const row = page.locator(`[data-provider-extension=${id}]`);
    await expect(row).toBeVisible();
    await expect(row.getByRole("button", { name: "Remove", exact: true })).toHaveCount(0);
  }
  for (const id of ["replicate", "fal", "riff-dark", "riff-light"]) {
    const response = await page.request.delete("/api/extensions/providers", { data: { id } });
    expect(response.status()).toBe(400);
    expect((await response.json()).message).toBe("Default providers and themes cannot be removed.");
  }
  await page.getByRole("tab", { name: "Themes", exact: true }).click();
  for (const id of ["riff-dark", "riff-light"]) {
    await expect(page.locator(`[data-theme-option=${id}]`)).toBeVisible();
    await expect(page.locator(`[data-remove-extension=${id}]`)).toHaveCount(0);
  }
  await page.reload();
  await expect(page.locator("[data-theme-option=riff-dark]")).toBeVisible();
});

const VIEWER = `let b="";process.stdin.on("data",c=>{b+=c;let i;while((i=b.indexOf("\\n"))>=0){const l=b.slice(0,i);b=b.slice(i+1);if(!l.trim())continue;const m=JSON.parse(l);if(m.id===undefined)continue;const r=x=>process.stdout.write(JSON.stringify({jsonrpc:"2.0",id:m.id,result:x})+"\\n");m.method==="initialize"?r({protocolVersion:"2025-06-18",capabilities:{tools:{}},serverInfo:{name:"viewer"}}):r({content:[{type:"text",text:"got "+String(m.params.arguments.photo).slice(0,22)}]})}});`;
const PNG_1X1 = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");

test("a picture for a tool can be uploaded from its form and lands in the References library", async ({ page }) => {
  test.setTimeout(90_000);
  const dir = process.env.RIFF_DATA_DIR!;
  writeFileSync(join(dir, "ext-viewer.cjs"), VIEWER);
  writeFileSync(join(dir, "extensions.json"), JSON.stringify({ extensions: [{ id: "viewer", label: "Viewer", tool: "look", produces: "text", inputs: { photo: { type: "asset", accept: "image", required: true } }, server: { command: process.execPath, args: [join(dir, "ext-viewer.cjs")] } }] }));
  try {
    await page.request.put("/api/settings", { data: { onboarded: true, storage: { kind: "local", localDir: "files" }, retentionDays: 14 } });
    await page.goto("/settings/extensions?section=tools");
    const run = page.getByRole("button", { name: "Let it rip" });
    await page.getByLabel("Run it without a price").check();
    await expect(run).toBeDisabled();
    await page.locator("[data-extension-upload=photo]").setInputFiles({ name: "Hero shot.png", mimeType: "image/png", buffer: PNG_1X1 });
    await expect(run).toBeEnabled({ timeout: 30_000 });
    await run.click();
    await expect(page.locator("[data-extension-text]")).toHaveText("got data:image/png;base64,", { timeout: 30_000 });
    const refs = (await (await page.request.get("/api/library/references")).json()) as { items: Array<{ name: string }> };
    expect(refs.items.map((row) => row.name)).toContain("Hero shot");
  } finally {
    rmSync(join(dir, "extensions.json"), { force: true });
  }
});

test("local models are added from a server's own list, turned on, and offered for their roles", async ({ page }) => {
  test.setTimeout(90_000);
  const { createServer } = await import("node:http");
  const asked: string[] = [];
  const server = createServer((req, res) => {
    asked.push(`${req.method} ${req.url}`);
    res.writeHead(req.url === "/v1/models" ? 200 : 404, { "content-type": "application/json" });
    res.end(JSON.stringify(req.url === "/v1/models" ? { data: [{ id: "story-writer" }, { id: "scene-reader-vl" }, { id: "clip-maker-t2v" }] } : { error: { message: "no such path" } }));
  });
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = `http://127.0.0.1:${(server.address() as { port: number }).port}/v1`;
  const dir = process.env.RIFF_DATA_DIR!;
  try {
    await page.request.put("/api/settings", { data: { onboarded: true, storage: { kind: "local", localDir: "files" }, retentionDays: 14 } });
    await page.goto("/settings/extensions");
    await page.getByRole("button", { name: "Add local models", exact: true }).click();
    const form = page.getByRole("form", { name: "Add local models" });
    await form.getByLabel("Address of your model server").fill(address);
    await form.getByRole("button", { name: "Find models", exact: true }).click();
    await form.getByRole("checkbox", { name: "story-writer", exact: true }).check();
    await form.getByRole("checkbox", { name: "scene-reader-vl", exact: true }).check();
    await form.getByRole("checkbox", { name: "clip-maker-t2v", exact: true }).check();
    // What each does is guessed from its name and can be changed.
    await expect(form.getByRole("combobox", { name: "What story-writer does" })).toContainText("Writes text");
    await expect(form.getByRole("combobox", { name: "What scene-reader-vl does" })).toContainText("Reads pictures");
    await expect(form.getByRole("combobox", { name: "What clip-maker-t2v does" })).toContainText("Makes clips");
    await form.getByRole("button", { name: "Add and turn on", exact: true }).click();
    await expect(page.locator("[data-provider-note]")).toContainText("My computer is on with 3 models.");
    const card = page.locator('[data-provider-extension="my-computer"]');
    await expect(card.locator("[data-provider-status]")).toHaveText("On this computer");
    await expect(card.locator("[data-local-address]")).toContainText(address);
    expect(asked).toEqual(["GET /v1/models"]);

    // The models are in the role lists at once, with no key to type.
    const lists = (await (await page.request.get("/api/settings/models")).json()) as { lists: Record<string, Array<{ id: string; provider: string }>> };
    const mine = (role: string) => lists.lists[role]!.filter(row => row.provider === "my-computer").map(row => row.id).sort();
    expect(mine("planner")).toEqual(["scene-reader-vl", "story-writer"]);
    expect(mine("qaVision")).toEqual(["scene-reader-vl"]);
    expect(mine("videoPreview")).toEqual(["clip-maker-t2v"]);
    expect(mine("image")).toEqual([]);

    // Edit models reopens the list; taking one out is saved.
    await card.getByRole("button", { name: "Edit models", exact: true }).click();
    const edit = page.getByRole("form", { name: "Edit My computer" });
    await expect(edit.getByLabel("Address of your model server")).toHaveValue(address);
    await edit.getByRole("button", { name: "Remove clip-maker-t2v", exact: true }).click();
    await edit.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.locator("[data-provider-note]")).toContainText("My computer is on with 2 models.");

    // A server that is not there says so, in plain words.
    await page.getByRole("button", { name: "Add local models", exact: true }).click();
    const again = page.getByRole("form", { name: "Add local models" });
    await again.getByLabel("Address of your model server").fill("http://127.0.0.1:9/v1");
    await again.getByRole("button", { name: "Find models", exact: true }).click();
    await expect(again.getByRole("alert")).toContainText("Your local model server did not answer.");
    await again.getByRole("button", { name: "Cancel", exact: true }).click();

    await card.getByRole("button", { name: "Remove", exact: true }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Remove", exact: true }).click();
    await expect(card).toHaveCount(0);
  } finally {
    await page.request.delete("/api/extensions/providers", { data: { id: "my-computer" } });
    rmSync(join(dir, "extensions", "my-computer"), { recursive: true, force: true });
    await new Promise<void>(resolve => server.close(() => resolve()));
  }
});

const LISTER = `let b="";const tools=[{name:"make_caption",description:"Writes a caption.",inputSchema:{type:"object",required:["topic"],properties:{topic:{type:"string"},tone:{type:"string",enum:["plain","playful"],default:"plain"}}}},{name:"make_poster",description:"Makes a poster.",inputSchema:{type:"object",properties:{prompt:{type:"string"}}}}];process.stdin.on("data",c=>{b+=c;let i;while((i=b.indexOf("\\n"))>=0){const l=b.slice(0,i);b=b.slice(i+1);if(!l.trim())continue;const m=JSON.parse(l);if(m.id===undefined)continue;const r=x=>process.stdout.write(JSON.stringify({jsonrpc:"2.0",id:m.id,result:x})+"\\n");if(m.method==="initialize")r({protocolVersion:"2025-06-18",capabilities:{tools:{}},serverInfo:{name:"lister"}});else if(m.method==="tools/list")r({tools});else if(m.method==="tools/call")r({content:[{type:"text",text:"A "+(m.params.arguments.tone||"plain")+" caption about "+m.params.arguments.topic+"."}]});else r({});}});`;

test("a tool is added by pasting its server entry, runs from the page, and is removed", async ({ page }) => {
  test.setTimeout(120_000);
  const dir = process.env.RIFF_DATA_DIR!;
  writeFileSync(join(dir, "ext-lister.cjs"), LISTER);
  rmSync(join(dir, "extensions.json"), { force: true });
  try {
    await page.request.put("/api/settings", { data: { onboarded: true, storage: { kind: "local", localDir: "files" }, retentionDays: 14 } });
    await page.goto("/settings/extensions?section=tools");
    await expect(page.getByText("No tools yet.", { exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Add a tool", exact: true }).click();
    const form = page.getByRole("form", { name: "Add a tool" });
    // The block other apps use is pasted as it is.
    await form.getByLabel("Server entry").fill(JSON.stringify({ mcpServers: { captions: { command: process.execPath, args: [join(dir, "ext-lister.cjs")] } } }));
    await form.getByRole("button", { name: "Find tools", exact: true }).click();
    await form.getByRole("checkbox", { name: /^Make caption/ }).check();
    await expect(form.getByRole("combobox", { name: "What Make caption makes" })).toContainText("Text");
    await expect(form.getByRole("checkbox", { name: /^Make poster/ })).not.toBeChecked();
    await form.getByRole("button", { name: "Add tool", exact: true }).click();
    await expect(page.locator("[data-tool-note]")).toHaveText("1 tool added.");

    // The form is built from the inputs the tool publishes: a required field and a menu with its default.
    // The tool has a card that says what it makes, what it costs and what it asks for.
    const card = page.locator('[data-tool="make-caption"]');
    await expect(card).toContainText("Makes text · No price listed");
    await expect(card).toContainText("Asks for topic, tone.");
    await expect(card.getByRole("button", { name: "Chosen", exact: true })).toHaveAttribute("aria-pressed", "true");
    const run = page.getByRole("form", { name: "Run Make caption" });
    await run.getByLabel("topic", { exact: true }).fill("paper boats");
    await expect(run.getByRole("combobox", { name: "tone" })).toContainText("plain");
    await run.getByRole("checkbox", { name: "Run it without a price" }).check();
    await run.getByRole("button", { name: "Let it rip", exact: true }).click();
    await expect(page.locator("[data-extension-text]")).toHaveText("A plain caption about paper boats.", { timeout: 40_000 });

    await card.getByRole("button", { name: "Remove", exact: true }).click();
    await expect(page.locator("[data-tool-note]")).toHaveText("Make caption was removed.");
    await expect(page.getByText("No tools yet.", { exact: true })).toBeVisible();

    // An entry that cannot start says so and adds nothing.
    await page.getByRole("button", { name: "Add a tool", exact: true }).click();
    await page.getByRole("form", { name: "Add a tool" }).getByLabel("Server entry").fill("/no/such/program --serve");
    await page.getByRole("form", { name: "Add a tool" }).getByRole("button", { name: "Find tools", exact: true }).click();
    await expect(page.getByRole("form", { name: "Add a tool" }).getByRole("alert")).toContainText(/could not be started|stopped before it answered/);
  } finally {
    rmSync(join(dir, "extensions.json"), { force: true });
  }
});

test("Connect apps gives each AI app its own entry, with this install's paths", async ({ page }) => {
  await page.request.put("/api/settings", { data: { onboarded: true, storage: { kind: "local", localDir: "files" }, retentionDays: 14 } });
  await page.goto("/settings/extensions?section=connect");
  const entry = page.locator('[data-mcp-config][data-mcp-ready="true"]');
  await expect(entry).toHaveAttribute("data-mcp-client", "claude-code");
  const command = (await entry.textContent())!;
  expect(command).toMatch(/^claude mcp add --scope user/);
  expect(command).toContain(`RIFF_DATA_DIR=${process.env.RIFF_DATA_DIR}`);
  expect(command).toMatch(/\/scripts\/mcp\.mjs$/);
  expect(command).not.toContain("/path/to/");
  await expect(page.getByRole("button", { name: "Copy", exact: true })).toBeVisible();

  // Each app is a button with its mark and name, chosen in one click.
  const apps = page.getByRole("radiogroup", { name: "Your AI app" });
  await expect(apps.getByRole("radio", { name: "Claude Code", exact: true })).toHaveAttribute("aria-checked", "true");
  const pick = async (name: string) => {
    await apps.getByRole("radio", { name, exact: true }).click();
    await expect(apps.getByRole("radio", { name, exact: true })).toHaveAttribute("aria-checked", "true");
  };
  await pick("Claude Desktop");
  await expect(entry).toHaveAttribute("data-mcp-client", "claude-desktop");
  const config = JSON.parse((await entry.textContent())!) as { mcpServers: { riff: { command: string; args: string[]; env: { RIFF_DATA_DIR: string } } } };
  expect(config.mcpServers.riff.command).toMatch(/node(\.exe)?$/);
  expect(config.mcpServers.riff.command).not.toBe("node");
  expect(config.mcpServers.riff.args[0]).toMatch(/^\/.*\/scripts\/mcp\.mjs$/);
  expect(config.mcpServers.riff.env.RIFF_DATA_DIR).toBe(process.env.RIFF_DATA_DIR);

  await pick("Cursor");
  await expect(page.getByRole("link", { name: "Add to Cursor" })).toHaveAttribute("href", /^cursor:\/\/anysphere\.cursor-deeplink\/mcp\/install\?name=riff&config=/);
  for (const name of ["Codex", "VS Code", "Antigravity"]) {
    await pick(name);
    await expect(entry).toContainText("scripts/mcp.mjs");
  }
  await apps.screenshot({ path: join(shotDir("extensions"), `app-picker-${page.viewportSize()?.width ?? 0}.png`) });
});
