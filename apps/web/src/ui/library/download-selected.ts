import { sendJson } from "@/settings/api";

/** One file for a "Download selected" zip: its asset id and the name it shows under in Assets. */
export type DownloadItem = { id: string; name: string };
type Outcome = { ok: true } | { ok: false; message: string; hint?: string };

const FRAME = "riff-download-frame";
const ROUTE = "/api/assets/download";

function token(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(18));
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

/** A hidden frame the zip is posted into, so the browser saves it to disk itself and the page stays as it is. */
function frame(onAnswer: (text: string) => void): HTMLIFrameElement {
  document.getElementById(FRAME)?.remove();
  const el = document.createElement("iframe");
  el.id = FRAME;
  el.name = FRAME;
  el.hidden = true;
  el.title = "Download";
  // A download never loads the frame; an answer that is not a zip (a refusal) does, and is read from it.
  el.addEventListener("load", () => {
    const text = el.contentDocument?.body?.textContent?.trim();
    if (text) onAnswer(text);
  });
  document.body.append(el);
  return el;
}

/**
 * Checks the files fit in one zip, then has the browser save it, and follows it until it finishes. `onState` hears
 * "checking", "saving" and then null when it is done or cancelled; a refusal or a download that stopped resolves with
 * the sentence to show.
 */
export async function downloadSelected(items: DownloadItem[], onState: (state: "checking" | "saving" | null) => void): Promise<Outcome> {
  onState("checking");
  const fit = await sendJson<{ files: number; bytes: number }>(ROUTE, "POST", { items, check: true }).catch(() => null);
  if (!fit || !fit.ok) {
    onState(null);
    return fit ? { ok: false, message: fit.message, hint: fit.hint } : { ok: false, message: "The download could not start. Try again." };
  }
  const id = token();
  return new Promise<Outcome>((resolve) => {
    let finished = false;
    const finish = (outcome: Outcome) => {
      if (finished) return;
      finished = true;
      onState(null);
      resolve(outcome);
    };
    const target = frame((text) => {
      let answer: { message?: string; hint?: string } = {};
      try { answer = JSON.parse(text) as typeof answer; } catch { /* not JSON: the plain line below */ }
      finish({ ok: false, message: answer.message ?? "The download stopped. Try again.", ...(answer.hint ? { hint: answer.hint } : {}) });
    });
    const form = document.createElement("form");
    form.method = "POST";
    form.action = ROUTE;
    form.target = target.name;
    form.hidden = true;
    for (const [name, value] of [["items", JSON.stringify(items)], ["token", id]] as const) {
      const input = document.createElement("input");
      input.type = "hidden";
      input.name = name;
      input.value = value;
      form.append(input);
    }
    document.body.append(form);
    form.submit();
    form.remove();
    onState("saving");
    let unknown = 0;
    const poll = async () => {
      if (finished) return;
      const res = await fetch(`${ROUTE}?token=${id}`, { cache: "no-store" }).catch(() => null);
      const state = res?.ok ? ((await res.json()) as { state: string }).state : "unknown";
      if (state === "failed") return finish({ ok: false, message: "The download stopped. Try again." });
      if (state === "done" || state === "cancelled") return finish({ ok: true });
      // Not started yet, or this server no longer knows it: give up quietly after a while; the browser shows the download.
      if (state === "unknown" && ++unknown > 20) return finish({ ok: true });
      setTimeout(() => void poll(), 1500);
    };
    setTimeout(() => void poll(), 1000);
  });
}
