"use client";

import { useState, type FormEvent } from "react";
import Link from "next/link";
import { CONTACT_TOPICS, MAX_CONTACT_LINK, MAX_CONTACT_MESSAGE, parseContactLink, type BotCheckWidget, type ContactTopic } from "@riff/core";
import { brand } from "@/brand";
import { sendJson, type Fail } from "@/settings/api";
import { useBotCheck } from "./bot-check";
import { ErrorLine, FieldLabel } from "./fields";
import { Select } from "./select";
import { WelcomeFrame } from "./welcome-frame";
import { Wordmark } from "./wordmark";

/**
 * The contact page: the sign-in card's layout, with what it's about, where to reply, the message and, folded away, the
 * job or link it is about. Someone signed in has their address filled in; a visitor passes the same bot check as sign-in.
 * Sending answers the ticket's number, which the confirmation email repeats.
 */
export function ContactForm({ email: signedInEmail, botCheck, signedIn }: { email: string | null; botCheck: BotCheckWidget | null; signedIn: boolean }) {
  const bot = useBotCheck(botCheck);
  const [topic, setTopic] = useState<ContactTopic>("help");
  const [email, setEmail] = useState(signedInEmail ?? "");
  const [message, setMessage] = useState("");
  const [link, setLink] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<Fail | null>(null);
  const [ref, setRef] = useState<string | null>(null);

  async function onSubmit(event: FormEvent): Promise<void> {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const check = botCheck ? await bot.token() : null;
      const res = await sendJson<{ ref: string }>("/api/support/contact", "POST", { topic, email, message, link, ...(check ? { check } : {}) });
      if (botCheck) bot.after(res.ok ? "passed" : res.status === 401 ? "refused" : "other");
      if (res.ok) setRef(res.data.ref);
      else setError({ message: res.message, hint: res.hint });
    } finally {
      setBusy(false);
    }
  }

  // The same check the server makes, said under the field once they leave it, so Send never fails on it.
  const [linkTouched, setLinkTouched] = useState(false);
  const linkCheck = parseContactLink(link);
  const linkProblem = linkCheck.ok ? null : linkCheck;
  const checking = botCheck !== null && bot.status !== "ready";
  const checkLine = botCheck && bot.status !== "ready" ? (
    bot.status === "waiting"
      ? <p className="sign-in-check text-xs text-muted" role="status">Checking you&apos;re human…</p>
      : <p className="sign-in-check text-xs text-muted" role="status">The human check didn&apos;t finish. <button type="button" className="text-link" onClick={bot.retry}>Try again</button></p>
  ) : null;
  // Answers may already be in the Guide: the app's own for someone signed in, the website's for a visitor (in a new tab, so
  // what they typed here stays).
  const guide = <div className="sign-in-alt">{signedIn
    ? <Link className="btn-quiet min-h-11 inline-flex w-fit items-center" href="/guide">Read the Guide</Link>
    : <a className="btn-quiet min-h-11 inline-flex w-fit items-center" href={brand.help.guide} target="_blank" rel="noopener noreferrer">Read the Guide</a>}</div>;

  if (ref) {
    return (
      <WelcomeFrame label="Contact us">
        <Wordmark width={112} height={38} />
        <h1 className="setup-question">Thanks. We&apos;ll reply by email.</h1>
        <p className="text-sm text-muted" role="status" data-ticket={ref}>Your ticket is {ref}. We sent a copy to {email}.</p>
        <div className="sign-in-alt"><Link className="btn-quiet min-h-11 inline-flex w-fit items-center" href="/">Back to Riff</Link></div>
      </WelcomeFrame>
    );
  }

  return (
    <WelcomeFrame label="Contact us">
      <Wordmark width={112} height={38} />
      <h1 className="setup-question">How can we help?</h1>
      <form className="setup-fields" aria-label="Contact us" onSubmit={(e) => void onSubmit(e)}>
        <div>
          <FieldLabel htmlFor="contact-topic">About</FieldLabel>
          <Select id="contact-topic" value={topic} disabled={busy} options={CONTACT_TOPICS.map(([value, label]) => ({ value, label }))} onChange={(value) => setTopic(value as ContactTopic)} />
        </div>
        <div>
          <FieldLabel htmlFor="contact-email">Email</FieldLabel>
          <input id="contact-email" name="email" type="email" className="field cut-sm w-full" value={email} required maxLength={254} autoComplete="email" disabled={busy} onChange={(e) => setEmail(e.target.value)} />
        </div>
        <div>
          <FieldLabel htmlFor="contact-message">Message</FieldLabel>
          <textarea id="contact-message" name="message" className="field-area cut-sm w-full" value={message} required maxLength={MAX_CONTACT_MESSAGE} rows={6} disabled={busy} onChange={(e) => setMessage(e.target.value)} />
        </div>
        <details className="disclosure">
          <summary className="label text-xs text-muted">Add a job or link</summary>
          <div className="disclosure-body">
            <FieldLabel htmlFor="contact-link">Job or link</FieldLabel>
            <input id="contact-link" name="link" className="field cut-sm w-full" value={link} maxLength={MAX_CONTACT_LINK} disabled={busy} placeholder="job_… or https://…" inputMode="url" autoComplete="off" spellCheck={false} aria-invalid={linkTouched && linkProblem ? true : undefined} aria-describedby={linkTouched && linkProblem ? "contact-link-error" : undefined} onBlur={() => setLinkTouched(true)} onChange={(e) => setLink(e.target.value)} />
            {linkTouched && linkProblem ? <p id="contact-link-error" className="text-xs text-muted" role="alert">{linkProblem.message} {linkProblem.hint}</p> : null}
          </div>
        </details>
        {botCheck ? <div ref={bot.box} className={bot.shown ? "contents" : "pointer-events-none absolute size-0 overflow-hidden"} /> : null}
        {checkLine}
        {error ? <ErrorLine message={error.message} hint={error.hint} /> : null}
        <button type="submit" className="btn-primary cut label min-h-11 w-full text-sm" disabled={busy || checking || !message.trim() || !email.trim() || Boolean(linkProblem)}>{busy ? "Sending…" : "Send"}</button>
      </form>
      {guide}
    </WelcomeFrame>
  );
}
