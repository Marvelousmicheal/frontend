import type { CatalogFilters } from "../api/resources.js";
import { fetchCatalog, CATALOG_ROW_STRING_FIELDS, isUsableCatalogRow } from "../api/resources.js";
import { ApiError } from "../api/http.js";
import { API_BASE, STELLAR_NETWORK } from "./config.js";

const CACHE_PREFIX = "synapsvault-catalog:";
/** Manifest key that stores the LRU index. Must not start with CACHE_PREFIX. */
const INDEX_KEY = "synapsvault-catalog";

/** Envelope format revision; bump when the stored snapshot layout changes. */
const CACHE_ENVELOPE_REVISION = 2;

/**
 * Descriptor of the row shape cached snapshots must still satisfy when they are
 * read back. Derived from the fields the catalog UI consumes, so adding a
 * required field automatically invalidates snapshots written by older builds.
 */
export const CATALOG_CACHE_ROW_SHAPE = `${CATALOG_ROW_STRING_FIELDS.join("+")}+listed:boolean`;

/**
 * Cache snapshot version for the current deployment. Snapshots written by a
 * build with a different backend target, Stellar network or row-shape contract
 * are treated as incompatible and never served.
 */
export function catalogCacheVersion(
  deployment: { apiBase: string; network: string },
  rowShape: string = CATALOG_CACHE_ROW_SHAPE,
): string {
  return [CACHE_ENVELOPE_REVISION, deployment.apiBase, deployment.network, rowShape].join("|");
}

function currentCacheVersion(): string {
  return catalogCacheVersion({ apiBase: API_BASE, network: STELLAR_NETWORK });
}

interface StoredSnapshot {
  data: unknown[];
  at: number;
}

/**
 * Parse and validate a stored snapshot for the given version. Returns null for
 * corrupt JSON, foreign versions (other deployments, older envelope or row
 * shapes), rows that no longer satisfy the usable-row contract, and snapshots
 * older than the cache TTL.
 */
function parseStoredSnapshot(
  raw: string,
  version: string,
  now: number = Date.now(),
): StoredSnapshot | null {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null || !("v" in parsed)) return null;
    if ((parsed as { v?: unknown }).v !== version) return null;
    if (!("at" in parsed) || typeof (parsed as { at?: unknown }).at !== "number") return null;
    const at = (parsed as { at: number }).at;
    if (!Number.isFinite(at)) return null;
    if (now - at > CACHE_TTL_MS) return null;
    if (!("data" in parsed) || !Array.isArray((parsed as { data?: unknown }).data)) return null;
    if (!(parsed as { data: unknown[] }).data.every(isUsableCatalogRow)) return null;
    return { data: (parsed as { data: unknown[] }).data, at };
  } catch {
    return null;
  }
}

/**
 * Drop every catalog snapshot that can no longer be served: corrupt, written by
 * another deployment or row shape, or older than the TTL. Called after a
 * successful fetch so stale entries do not linger in storage.
 */
function pruneUnusableEntries(now: number = Date.now()): void {
  try {
    const unusable: string[] = [];
    const version = currentCacheVersion();
    for (let i = 0; i < sessionStorage.length; i++) {
      const key = sessionStorage.key(i);
      if (!key || !key.startsWith(CACHE_PREFIX)) continue;
      const raw = sessionStorage.getItem(key);
      if (raw && parseStoredSnapshot(raw, version, now)) continue;
      unusable.push(key);
    }
    for (const key of unusable) {
      try { sessionStorage.removeItem(key); } catch { /* Best effort. */ }
    }
  } catch { /* Best effort — pruning must never fail the fetch. */ }
}

/** Maximum number of distinct filter-key snapshots kept in sessionStorage. */
export const CACHE_MAX_ENTRIES = 20;

/**
 * How long an offline snapshot stays servable. Older listings are withheld
 * because their prices and availability can no longer be trusted for a
 * purchase; the snapshot is dropped instead of served.
 */
export const CACHE_TTL_MS = 24 * 60 * 60 * 1000;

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
  const version = currentCacheVersion();
  const startedAt = Date.now();
  try {
    const data = await fetchCatalog(filters, signal);
    try {
      // Only overwrite the cache when this response is at least as recent as
      // what is already stored. A slow request that resolves after a faster one
      // must not replace the newer snapshot. Snapshots from another deployment
      // or row shape are incompatible and never count as existing data.
      let existingAt = 0;
      const existing = sessionStorage.getItem(key);
      if (existing) {
        const stored = parseStoredSnapshot(existing, version);
        if (stored) existingAt = stored.at;
      }
      if (startedAt >= existingAt && data.every(isUsableCatalogRow)) {
        sessionStorage.setItem(key, JSON.stringify({ v: version, data, at: startedAt }));
        touchIndex(canonical);
        pruneUnusableEntries(startedAt);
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
      const stored = parseStoredSnapshot(raw, version);
      if (stored) {
        return { data: stored.data, stale: true, syncedAt: new Date(stored.at) };
      }
      // Corrupt or incompatible cache entries must never mask the original
      // network error, and are dropped so they cannot resurface later.
      try { sessionStorage.removeItem(key); } catch { /* Best effort. */ }
    }
    throw err;
  }
}
