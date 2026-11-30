"use client";

import { useLayoutEffect, useRef, useState } from "react";
import {
  readThemePreference, resolveTheme, saveThemePreference, THEME_STORAGE_KEY, type ThemePreference,
} from "@/lib/theme";

export default function ThemeControl() {
  const [preference, setPreference] = useState<ThemePreference>("system");
  const selected = useRef<ThemePreference>("system");

  function apply(next: ThemePreference) {
    selected.current = next;
    setPreference(next);
    const systemDark = window.matchMedia("(prefers-color-scheme: dark)").matches;
    document.documentElement.dataset.theme = resolveTheme(next, systemDark);
  }

  useLayoutEffect(() => {
    let saved: ThemePreference = "system";
    try { saved = readThemePreference(window.localStorage); } catch { /* Storage access itself can fail. */ }
    apply(saved);
    const system = window.matchMedia("(prefers-color-scheme: dark)");
    const onSystemChange = () => { if (selected.current === "system") apply("system"); };
    const onStorage = (event: StorageEvent) => {
      if (event.key === THEME_STORAGE_KEY || event.key === null) {
        let next: ThemePreference = "system";
        try { next = readThemePreference(window.localStorage); } catch { /* Use system when unavailable. */ }
        apply(next);
      }
    };
    system.addEventListener("change", onSystemChange);
    window.addEventListener("storage", onStorage);
    return () => {
      system.removeEventListener("change", onSystemChange);
      window.removeEventListener("storage", onStorage);
    };
  }, []);

  function choose(next: ThemePreference) {
    apply(next);
    try { saveThemePreference(next, window.localStorage); } catch { /* Retain the current in-memory selection. */ }
  }

  return <div className="themeControl" role="group" aria-label="Color theme">
    <button type="button" aria-label="Use system theme" aria-pressed={preference === "system"}
      title="Follow system theme" onClick={() => choose("system")}>Auto</button>
    <button type="button" aria-label="Use light theme" aria-pressed={preference === "light"}
      title="Light theme" onClick={() => choose("light")}>
      <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true">
        <circle cx="12" cy="12" r="4" /><path d="M12 1v3m0 16v3M1 12h3m16 0h3M4.2 4.2l2.1 2.1m11.4 11.4 2.1 2.1M4.2 19.8l2.1-2.1M17.7 6.3l2.1-2.1" />
      </svg>
    </button>
    <button type="button" aria-label="Use dark theme" aria-pressed={preference === "dark"}
      title="Dark theme" onClick={() => choose("dark")}>
      <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" aria-hidden="true">
        <path d="M20.5 14A8.7 8.7 0 0 1 10 3.5 8.8 8.8 0 1 0 20.5 14Z" />
      </svg>
    </button>
  </div>;
}
