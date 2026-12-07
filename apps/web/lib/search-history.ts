import {parseSearchQuery} from "../../../packages/platform-contract/search.ts";

const key = "pinu-recent-searches-v1";
const changed = "pinu-recent-searches-change";
const maximumEntries = 8;

export function readSearchHistorySnapshot(): string | null {
  try {
    return window.sessionStorage.getItem(key);
  } catch {
    return null;
  }
}

export function subscribeSearchHistory(refresh: () => void) {
  window.addEventListener(changed, refresh);
  return () => window.removeEventListener(changed, refresh);
}

function parseTerm(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const query = parseSearchQuery({q: value});
  return query?.terms.length ? query.q : null;
}

export function parseSearchHistory(raw: string | null): string[] | null {
  if (raw === null || raw.length > 2048) return null;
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

function writeSearchHistory(terms: string[] | null): boolean {
  try {
    if (terms === null) window.sessionStorage.removeItem(key);
    else window.sessionStorage.setItem(key, JSON.stringify(terms));
  } catch {
    return false;
  }
  window.dispatchEvent(new Event(changed));
  return true;
}

export function setSearchHistoryEnabled(enabled: boolean): boolean {
  if (!enabled) return writeSearchHistory(null);
  return writeSearchHistory(parseSearchHistory(readSearchHistorySnapshot()) ?? []);
}

export function recordRecentSearch(value: string) {
  const terms = parseSearchHistory(readSearchHistorySnapshot());
  const term = parseTerm(value);
  if (terms === null || term === null) return;
  const identity = term.toLowerCase();
  const remaining = terms.filter(previous => previous.toLowerCase() !== identity);
  writeSearchHistory([term, ...remaining].slice(0, maximumEntries));
}

export function removeRecentSearch(term: string): boolean {
  const terms = parseSearchHistory(readSearchHistorySnapshot());
  return terms === null || writeSearchHistory(terms.filter(previous => previous !== term));
}

export function clearRecentSearches(): boolean {
  const terms = parseSearchHistory(readSearchHistorySnapshot());
  return terms === null || writeSearchHistory([]);
}
