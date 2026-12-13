export const SESSION_TTL_MS = 8 * 60 * 60 * 1000;
const PREFIX = "rolesignal:session:";
type SessionStorage = Pick<Storage, "getItem" | "setItem" | "removeItem" | "key" | "length">;

function browserStorage(): SessionStorage | undefined {
  try { return typeof window === "undefined" ? undefined : window.localStorage; }
  catch { return undefined; }
}

export function forgetSession(key: string, storage = browserStorage()) {
  try { storage?.removeItem(PREFIX + key); } catch { /* Storage may be disabled. */ }
}

export function readSession<T>(key: string, storage = browserStorage(), now = Date.now()): T | null {
  try {
    const raw = storage?.getItem(PREFIX + key);
    if (!raw) return null;
    const record = JSON.parse(raw) as { expiresAt?: unknown; value?: T };
    if (typeof record.expiresAt !== "number" || record.expiresAt <= now || record.value === undefined) {
      forgetSession(key, storage);
      return null;
    }
    return record.value;
  } catch { forgetSession(key, storage); return null; }
}

export function saveSession<T>(key: string, value: T, storage = browserStorage(), now = Date.now()) {
  try { storage?.setItem(PREFIX + key, JSON.stringify({ value, expiresAt: now + SESSION_TTL_MS })); }
  catch { /* Keep the current in-memory workflow usable if persistence is unavailable. */ }
}

export function touchSessions(storage = browserStorage(), now = Date.now()) {
  if (!storage) return;
  try {
    const keys = Array.from({ length: storage.length }, (_, index) => storage.key(index))
      .filter((key): key is string => !!key?.startsWith(PREFIX));
    for (const key of keys) {
      const shortKey = key.slice(PREFIX.length);
      const value = readSession<unknown>(shortKey, storage, now);
      if (value !== null) saveSession(shortKey, value, storage, now);
    }
  } catch { /* Disabled storage must not interrupt an analysis. */ }
}

export function rememberRun<T extends { analysis: { analysis_id: string } }>(runs: T[], run: T) {
  return [run, ...runs.filter(item => item.analysis.analysis_id !== run.analysis.analysis_id)].slice(0, 10);
}

export function acceptFact(draft: string[], fact: string) {
  const value = fact.trim();
  if (!value || value.length > 500 || draft.length >= 100 ||
      draft.some(item => item.toLowerCase() === value.toLowerCase())) return draft;
  return [...draft, value];
}
