"use client";

import Link from "next/link";
import { useState } from "react";
import { brand } from "@/brand";

export function UnsubscribeButton({ token }: { token: string | null }) {
  const [state, setState] = useState<"ask" | "working" | "done" | "error">(token ? "ask" : "error");
  const [category, setCategory] = useState<"product" | "marketing">("product");
  const { logo } = brand;
  const go = async () => {
    if (!token) return;
    setState("working");
    const res = await fetch(`/api/email/unsubscribe/${token}`, { method: "POST" }).catch(() => null);
    if (!res?.ok) { setState("error"); return; }
    const body = (await res.json().catch(() => null)) as { category?: "product" | "marketing" } | null;
    if (body?.category) setCategory(body.category);
    setState("done");
  };
  const what = category === "marketing" ? "news and offers" : "tips";
  return (
    <>
      <img src={logo.src} srcSet={`${logo.src} 1x, ${logo.src2x} 2x`} alt={logo.alt} width={112} height={38} />
      {state === "done" ? (
        <>
          <h1 className="setup-question">You&apos;re unsubscribed</h1>
          <p className="text-sm text-muted">You won&apos;t get {what} from Riff any more. Sign-in codes, receipts and account notices still arrive. You can change this in Settings.</p>
          <Link href="/settings/email" className="btn-outline cut label inline-flex min-h-11 w-fit items-center px-5">Email settings</Link>
        </>
      ) : state === "error" ? (
        <>
          <h1 className="setup-question">This link doesn&apos;t work</h1>
          <p className="text-sm text-muted">Change which emails you get in Settings.</p>
          <Link href="/settings/email" className="btn-outline cut label inline-flex min-h-11 w-fit items-center px-5">Email settings</Link>
        </>
      ) : (
        <>
          <h1 className="setup-question">Unsubscribe from these emails?</h1>
          <p className="text-sm text-muted">Sign-in codes, receipts and account notices still arrive.</p>
          <button type="button" className="btn-primary cut label inline-flex min-h-11 w-fit items-center px-5" disabled={state === "working"} onClick={() => void go()}>{state === "working" ? "Unsubscribing…" : "Unsubscribe"}</button>
        </>
      )}
    </>
  );
}
