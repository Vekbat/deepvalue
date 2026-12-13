"use client";

import { Moon, Sun } from "lucide-react";

function switchTheme() {
  const root = document.documentElement;
  const next = root.dataset.theme === "dark" ? "light" : "dark";
  delete root.dataset.autoTheme;
  root.dataset.theme = next;
  try {
    localStorage.setItem("theme", next);
  } catch {
    // With storage blocked the current document still keeps the choice.
  }

  // An explicit choice supersedes an initial theme preview, including after a reload.
  const url = new URL(location.href);
  if (url.searchParams.has("theme")) {
    url.searchParams.delete("theme");
    history.replaceState(history.state, "", url);
  }
}

/** CSS exposes only the action for the current theme, including before hydration. */
export function ThemeToggle() {
  return (
    <button type="button" className="theme-toggle" onClick={switchTheme} title="Switch light or dark theme">
      <span className="when-light">
        <Moon aria-hidden size={19} strokeWidth={1.75} />
        <span className="sr-only">Dark theme</span>
      </span>
      <span className="when-dark">
        <Sun aria-hidden size={19} strokeWidth={1.75} />
        <span className="sr-only">Light theme</span>
      </span>
    </button>
  );
}
