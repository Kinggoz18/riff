"use client";

import { useEffect, useState } from "react";

/** The value once it has stopped changing for `ms`: work that reads typed words runs when the typing pauses, not per keystroke. */
export function useSettled<T>(value: T, ms = 400): T {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), ms);
    return () => clearTimeout(timer);
  }, [value, ms]);
  return settled;
}
