"use client";

import { startCardFor, type StartThen } from "@riff/core";
import { useEffect, useRef, useState } from "react";
import { Sheet } from "./dialog";
import { useGuest } from "./guest";

/** Sent to the screen when a start card's upload has files: the Editor imports them, then does `then` if asked. */
export const START_FILES_EVENT = "riff:start-files";
export type StartFiles = { files: File[]; then?: StartThen };

const ACCEPT = { "upload-video": "video/mp4,video/webm,video/quicktime,image/png,image/jpeg,image/webp", "upload-photo": "image/png,image/jpeg,image/webp" } as const;

/**
 * The first step for someone who arrives from one of the site's tool pages (`?start=<page>`): what the job is, the one thing
 * to do first, and a button that does it. It shows once, on arrival; Not now leaves the screen as it is. Leaving it takes
 * `start` out of the address, so a reload or a shared link does not bring it back. Someone not signed in is asked to sign
 * in before an upload (a file cannot be kept across it), and comes back to this card, `start` and all, to upload in one tap.
 */
export function StartCard() {
  const { visitor, ask } = useGuest();
  const [key, setKey] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => { setKey(new URLSearchParams(window.location.search).get("start")); }, []);
  const card = startCardFor(key);
  if (!card || !key) return null;
  const close = () => {
    const url = new URL(window.location.href);
    url.searchParams.delete("start");
    window.history.replaceState(window.history.state, "", `${url.pathname}${url.search}${url.hash}`);
    setKey(null);
  };
  const upload = card.step === "upload-video" || card.step === "upload-photo";
  const primary = card.step === "upload-photo" ? "Upload a photo" : card.step === "upload-video" ? "Upload a clip" : "Start";
  // A visitor signs in first and returns here, to this address with `start` in it, so the card is waiting for the upload.
  const signInFirst = upload && visitor;
  const begin = () => {
    if (signInFirst) { ask({ next: `${window.location.pathname}${window.location.search}` }); return; }
    if (upload) input.current?.click(); else close();
  };
  return <Sheet title={card.title} size="sm" dismiss="light" onClose={close}
    footer={<>
      <button type="button" className="btn-quiet min-h-11" onClick={close}>Not now</button>
      <button type="button" className="btn-primary cut label min-h-11 px-4" data-dialog-initial="" onClick={begin}>{signInFirst ? "Sign in to start" : primary}</button>
    </>}>
    <p className="text-sm" data-start-card={key}>{card.says}</p>
    {signInFirst ? <p className="mt-2 text-xs text-muted" data-start-sign-in="">Sign in first, free, so what you upload is kept with your account. You come straight back here.</p> : null}
    {upload ? <input ref={input} type="file" hidden multiple={card.step === "upload-video"} accept={ACCEPT[card.step as keyof typeof ACCEPT]} aria-label={primary}
      onChange={event => {
        const files = Array.from(event.target.files ?? []);
        if (!files.length) return;
        window.dispatchEvent(new CustomEvent<StartFiles>(START_FILES_EVENT, { detail: { files, ...(card.then ? { then: card.then } : {}) } }));
        close();
      }} /> : null}
  </Sheet>;
}
