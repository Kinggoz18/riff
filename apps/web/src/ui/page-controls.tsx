"use client";

import { useCallback, useEffect, useState } from "react";

/** Cursor-stack pager: Previous / Page N / Next over opaque API cursors. */
export function useCursorPages(resetKey = "") {
  const [pageIndex, setPageIndex] = useState(0);
  const [starts, setStarts] = useState<(string | undefined)[]>([undefined]);
  const [hasNext, setHasNext] = useState(false);

  useEffect(() => {
    setPageIndex(0);
    setStarts([undefined]);
    setHasNext(false);
  }, [resetKey]);

  const accept = useCallback(
    (nextCursor: string | null) => {
      setHasNext(nextCursor !== null);
      if (!nextCursor) return;
      setStarts((prev) => {
        const next = prev.slice(0, pageIndex + 1);
        next[pageIndex + 1] = nextCursor;
        return next;
      });
    },
    [pageIndex],
  );

  const goPrev = useCallback(() => setPageIndex((p) => Math.max(0, p - 1)), []);
  const goNext = useCallback(() => setPageIndex((p) => p + 1), []);

  return {
    page: pageIndex + 1,
    cursor: starts[pageIndex],
    hasPrev: pageIndex > 0,
    hasNext,
    goPrev,
    goNext,
    accept,
  };
}

export function PageControls({
  page,
  hasPrev,
  hasNext,
  busy = false,
  onPrev,
  onNext,
}: {
  page: number;
  hasPrev: boolean;
  hasNext: boolean;
  busy?: boolean;
  onPrev: () => void;
  onNext: () => void;
}) {
  if (!hasPrev && !hasNext) return null;
  return (
    <nav className="mt-4 flex flex-wrap items-center gap-3" aria-label="Pagination">
      <button
        type="button"
        className="btn-outline cut label inline-flex min-h-11 items-center px-4 text-xs"
        disabled={!hasPrev || busy}
        onClick={onPrev}
      >
        Previous
      </button>
      <span className="font-mono text-xs text-muted" aria-live="polite">
        Page {page}
      </span>
      <button
        type="button"
        className="btn-outline cut label inline-flex min-h-11 items-center px-4 text-xs"
        disabled={!hasNext || busy}
        onClick={onNext}
      >
        Next
      </button>
    </nav>
  );
}
