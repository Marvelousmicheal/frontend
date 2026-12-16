import type { CatalogFilters } from "../api/resources.js";
import { fetchCatalog } from "../api/resources.js";
import { ApiError } from "../api/http.js";

const CACHE_PREFIX = "synapsvault-catalog:";
/** Manifest key that stores the LRU index. Must not start with CACHE_PREFIX. */
const INDEX_KEY = "synapsvault-catalog";

/** Maximum number of distinct filter-key snapshots kept in sessionStorage. */
export const CACHE_MAX_ENTRIES = 20;

export interface CatalogFetchResult {
  data: unknown[];
  stale: boolean;
  syncedAt: Date | null;
}

/**
 * Returns the canonical query-string representation of `filters`, using the
 * same inclusion rules as `fetchCatalog`. Property insertion order and
 * explicit "all" / empty values are normalised away, so logically equivalent
 * filter objects always produce the same key.
 */
export function canonicalFilterKey(filters?: CatalogFilters): string {
  const params = new URLSearchParams();
  if (filters?.search) params.set("search", filters.search);
  if (filters?.minPrice) params.set("minPrice", filters.minPrice);
  if (filters?.maxPrice) params.set("maxPrice", filters.maxPrice);
  if (filters?.verificationStatus && filters.verificationStatus !== "all")
    params.set("verificationStatus", filters.verificationStatus);
  if (filters?.resourceType && filters.resourceType !== "all")
    params.set("resourceType", filters.resourceType);
  return params.toString();
}

function cacheKey(filters?: CatalogFilters): string {
  return `${CACHE_PREFIX}${canonicalFilterKey(filters)}`;
}

// ---------------------------------------------------------------------------
// LRU index helpers
// ---------------------------------------------------------------------------

/** Read the ordered list of canonical keys (most-recent first) from storage. */
function readIndex(): string[] {
  try {
    const raw = sessionStorage.getItem(INDEX_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (Array.isArray(parsed) && parsed.every((v) => typeof v === "string")) {
      return parsed as string[];
    }
  } catch { /* Corrupt — start fresh. */ }
  return [];
}

/** Persist the index, silently swallowing storage errors. */
function writeIndex(index: string[]): void {
  try {
    sessionStorage.setItem(INDEX_KEY, JSON.stringify(index));
  } catch { /* Best effort. */ }
}

/**
 * Promote `canonicalKey` to the front of the LRU index. If the index now
 * exceeds `CACHE_MAX_ENTRIES`, evict the oldest data entry and remove it from
 * the index.
 */
function touchIndex(canonicalKey: string): void {
  try {
    const index = readIndex().filter((k) => k !== canonicalKey);
    index.unshift(canonicalKey);
    if (index.length > CACHE_MAX_ENTRIES) {
      const evicted = index.pop()!;
      try { sessionStorage.removeItem(`${CACHE_PREFIX}${evicted}`); } catch { /* Best effort. */ }
    }
    writeIndex(index);
  } catch { /* Best effort — eviction must never fail the fetch. */ }
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * Fetches the public catalog, persisting the last successful response in
 * sessionStorage so offline / flaky-network views can show cached data with a
 * stale indicator. At most `CACHE_MAX_ENTRIES` distinct filter snapshots are
 * retained; the least-recently-used entry is evicted when the limit is reached.
 */
export async function fetchCatalogWithCache(
  filters?: CatalogFilters,
  signal?: AbortSignal,
): Promise<CatalogFetchResult> {
  const key = cacheKey(filters);
  const canonical = canonicalFilterKey(filters);
  const startedAt = Date.now();
  try {
    const data = await fetchCatalog(filters, signal);
    try {
      // Only overwrite the cache when this response is at least as recent as
      // what is already stored. A slow request that resolves after a faster one
      // must not replace the newer snapshot.
      let existingAt = 0;
      const existing = sessionStorage.getItem(key);
      if (existing) {
        try {
          const parsed: unknown = JSON.parse(existing);
          if (
            typeof parsed === "object" &&
            parsed !== null &&
            "at" in parsed &&
            typeof parsed.at === "number"
          ) {
            existingAt = parsed.at;
          }
        } catch { /* Corrupt — treat as missing. */ }
      }
      if (startedAt >= existingAt) {
        sessionStorage.setItem(key, JSON.stringify({ data, at: startedAt }));
        touchIndex(canonical);
      }
    } catch {
      // Caching is best-effort: a full or unavailable store must not fail the fetch.
    }
    return { data, stale: false, syncedAt: new Date() };
  } catch (err) {
    // Only network-level failures fall back to cache; HTTP errors, validation
    // failures and aborts are surfaced to the caller.
    if (!(err instanceof ApiError && err.kind === "unreachable")) throw err;
    let raw: string | null;
    try { raw = sessionStorage.getItem(key); } catch { throw err; }
    if (raw) {
      try {
        const parsed: unknown = JSON.parse(raw);
        if (
          typeof parsed === "object" &&
          parsed !== null &&
          "data" in parsed &&
          Array.isArray(parsed.data) &&
          "at" in parsed &&
          typeof parsed.at === "number" &&
          Number.isFinite(parsed.at)
        ) {
          return { data: parsed.data, stale: true, syncedAt: new Date(parsed.at) };
        }
      } catch {
        // Corrupt cache entries must never mask the original network error.
      }
      try { sessionStorage.removeItem(key); } catch { /* Best effort. */ }
    }
    throw err;
  }
}
