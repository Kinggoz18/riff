"use client";

import type { Work } from "@riff/core";
import { useRouter } from "next/navigation";
import { tryThisHref } from "@/ui/generate/handoff";

/** "Try this": the work's tool opens with the work's prompt and settings filled in. Nothing runs until the person starts it. */
export function useTryThis() {
  const router = useRouter();
  return (work: Work) => router.push(tryThisHref(work));
}
