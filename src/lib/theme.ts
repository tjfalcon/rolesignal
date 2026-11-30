export const THEME_STORAGE_KEY = "rolesignal:theme";
export type Theme = "light" | "dark";
export type ThemePreference = Theme | "system";

type ThemeStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

export function themePreference(value: unknown): ThemePreference {
  return value === "light" || value === "dark" ? value : "system";
}

export function resolveTheme(preference: ThemePreference, systemDark: boolean): Theme {
  return preference === "system" ? (systemDark ? "dark" : "light") : preference;
}

export function readThemePreference(storage: ThemeStorage): ThemePreference {
  try { return themePreference(storage.getItem(THEME_STORAGE_KEY)); }
  catch { return "system"; }
}

export function saveThemePreference(preference: ThemePreference, storage: ThemeStorage) {
  try {
    if (preference === "system") storage.removeItem(THEME_STORAGE_KEY);
    else storage.setItem(THEME_STORAGE_KEY, preference);
  } catch { /* The selected theme remains usable when browser storage is blocked. */ }
}

// Runs synchronously in <head>, before body paint. Only fixed, validated theme names reach the DOM.
export const THEME_BOOTSTRAP_SCRIPT = `(function(){var p="system";try{var s=localStorage.getItem("${THEME_STORAGE_KEY}");if(s==="light"||s==="dark")p=s}catch(e){}var d=false;try{d=matchMedia("(prefers-color-scheme: dark)").matches}catch(e){}document.documentElement.setAttribute("data-theme",p==="system"?(d?"dark":"light"):p)})()`;
