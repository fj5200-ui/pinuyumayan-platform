import {parseSearchQuery} from "../../../packages/platform-contract/search.ts";

const key = "pinu-recent-searches-v1";
const changed = "pinu-recent-searches-change";
const identityKey = "pinu-recent-searches-identity-revision";
const maximumEntries = 8;

function readHistoryEntry(): {revision: string; serialized: string} | null {
  try {
    const stored = window.sessionStorage.getItem(key);
    const revision = window.localStorage.getItem(identityKey);
    if (!stored || !revision || !stored.startsWith(revision + "\n")) return null;
    return {revision, serialized: stored.slice(revision.length + 1)};
  } catch {
    return null;
  }
}

export function readSearchHistorySnapshot(): string | null {
  return readHistoryEntry()?.serialized ?? null;
}

export function subscribeSearchHistory(refresh: () => void) {
  const reconcile = () => {
    try {
      if (!readHistoryEntry()) window.sessionStorage.removeItem(key);
    } catch {
      // A browser storage restriction must not interrupt search.
    }
    refresh();
  };
  const onStorage = (event: StorageEvent) => {
    if (event.key === identityKey || event.key === null) reconcile();
  };
  window.addEventListener(changed, refresh);
  window.addEventListener("storage", onStorage);
  window.addEventListener("pageshow", reconcile);
  reconcile();
  return () => {
    window.removeEventListener(changed, refresh);
    window.removeEventListener("storage", onStorage);
    window.removeEventListener("pageshow", reconcile);
  };
}

function parseTerm(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const query = parseSearchQuery({q: value});
  return query?.terms.length ? query.q : null;
}

export function parseSearchHistory(raw: string | null): string[] | null {
  if (raw === null || raw.length > 5000) return null;
  try {
    const values: unknown = JSON.parse(raw);
    if (!Array.isArray(values) || values.length > maximumEntries) return null;
    const terms: string[] = [];
    const seen = new Set<string>();
    for (const value of values) {
      const term = parseTerm(value);
      if (term === null) return null;
      const identity = term.toLowerCase();
      if (seen.has(identity)) continue;
      terms.push(term);
      seen.add(identity);
    }
    return terms;
  } catch {
    return null;
  }
}

function writeSearchHistory(terms: string[], revision: string): boolean {
  try {
    window.sessionStorage.setItem(key, revision + "\n" + JSON.stringify(terms));
  } catch {
    return false;
  }
  window.dispatchEvent(new Event(changed));
  return true;
}

function replaceIdentityRevision(): string {
  const revision = window.crypto.getRandomValues(new Uint32Array(4)).join(".");
  window.localStorage.setItem(identityKey, revision);
  return revision;
}

export function setSearchHistoryEnabled(enabled: boolean): boolean {
  try {
    if (enabled) {
      const entry = readHistoryEntry();
      const revision = entry?.revision ?? window.localStorage.getItem(identityKey) ?? replaceIdentityRevision();
      return writeSearchHistory(parseSearchHistory(entry?.serialized ?? null) ?? [], revision);
    }
    window.sessionStorage.removeItem(key);
  } catch {
    return false;
  }
  window.dispatchEvent(new Event(changed));
  return true;
}

export function resetSearchHistoryForIdentityChange() {
  try {
    // The shared revision is random and contains neither a query nor an account identifier.
    if (window.localStorage.getItem(identityKey) !== null) replaceIdentityRevision();
  } catch {
    try {
      window.localStorage.removeItem(identityKey);
    } catch {
      // History requires both storage APIs and is disabled when either is unavailable.
    }
  }
  setSearchHistoryEnabled(false);
}

export function recordRecentSearch(value: string) {
  const entry = readHistoryEntry();
  const term = parseTerm(value);
  if (entry === null || term === null) return;
  const terms = parseSearchHistory(entry.serialized);
  if (terms === null) return;
  const identity = term.toLowerCase();
  const remaining = terms.filter(previous => previous.toLowerCase() !== identity);
  writeSearchHistory([term, ...remaining].slice(0, maximumEntries), entry.revision);
}

export function removeRecentSearch(term: string): boolean {
  const entry = readHistoryEntry();
  if (entry === null) return true;
  const terms = parseSearchHistory(entry.serialized);
  return terms === null || writeSearchHistory(terms.filter(previous => previous !== term), entry.revision);
}

export function clearRecentSearches(): boolean {
  const entry = readHistoryEntry();
  return entry === null || writeSearchHistory([], entry.revision);
}
