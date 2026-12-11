"use client";

import { useSyncExternalStore } from "react";

/** The phone layout's media query: below 47.5rem the shell is one column (DESIGN.md, Layout). */
export const PHONE = "(max-width: 47.5rem)";

const onPhoneChange = (change: () => void): (() => void) => {
  const query = window.matchMedia(PHONE);
  query.addEventListener("change", change);
  return () => query.removeEventListener("change", change);
};

/**
 * Whether the page is at the phone layout (below 47.5rem), for a table that shows fewer columns there. False on the
 * server and in the first render in the browser, so the two agree; it follows the window after that.
 */
export const usePhone = (): boolean => useSyncExternalStore(onPhoneChange, () => window.matchMedia(PHONE).matches, () => false);
