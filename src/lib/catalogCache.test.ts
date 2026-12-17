import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  fetchCatalogWithCache,
  canonicalFilterKey,
  CACHE_MAX_ENTRIES,
  CACHE_TTL_MS,
  catalogCacheVersion,
  CATALOG_CACHE_ROW_SHAPE,
} from "./catalogCache.js";
import { fetchCatalog } from "../api/resources.js";
import { ApiError } from "../api/http.js";
import { API_BASE, STELLAR_NETWORK } from "./config.js";

vi.mock("../api/resources.js", async (importOriginal) => {
  // Keep the real row-shape exports the cache validates against; only the
  // network call is stubbed.
  const actual = await importOriginal<typeof import("../api/resources.js")>();
  return { ...actual, fetchCatalog: vi.fn() };
});

/** A catalog row that satisfies the usable-row contract the UI consumes. */
function row(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: "1",
    title: "A",
    price: "1",
    resourceType: "link",
    walletAddress: "GDUMMY",
    verificationStatus: "pending",
    onchainStatus: "pending",
    accessUrl: "https://example.com/r",
    listed: true,
    ...overrides,
  };
}

function currentCacheVersion(): string {
  return catalogCacheVersion({ apiBase: API_BASE, network: STELLAR_NETWORK });
}

describe("fetchCatalogWithCache", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    sessionStorage.clear();
  });

  it("returns fresh data when the network request succeeds", async () => {
    vi.mocked(fetchCatalog).mockResolvedValue([row()]);

    const result = await fetchCatalogWithCache({ search: "test" });

    expect(result.stale).toBe(false);
    expect(result.data).toEqual([row()]);
    expect(result.syncedAt).toBeInstanceOf(Date);
  });

  it("returns cached data with stale=true when the network fails", async () => {
    vi.mocked(fetchCatalog)
      .mockResolvedValueOnce([row()])
      .mockRejectedValueOnce(new ApiError("Network down", "unreachable"));

    await fetchCatalogWithCache();
    const result = await fetchCatalogWithCache();

    expect(result.stale).toBe(true);
    expect(result.data).toEqual([row()]);
    expect(result.syncedAt).toBeInstanceOf(Date);
  });

  it("only activates the offline fallback for transport failures, not caller cancellation", async () => {
    const cancellation = new Error("caller navigated away");
    vi.mocked(fetchCatalog)
      .mockResolvedValueOnce([row()]) // seed the cache
      .mockRejectedValueOnce(new ApiError("Network down", "unreachable"))
      .mockRejectedValueOnce(cancellation);

    // Seed the cache.
    await fetchCatalogWithCache();

    // A transport failure falls back to the cache and marks it stale.
    const stale = await fetchCatalogWithCache();
    expect(stale.stale).toBe(true);
    expect(stale.data).toEqual([row()]);

    // A caller cancellation is rethrown untouched — the cache must not mask it.
    await expect(fetchCatalogWithCache()).rejects.toBe(cancellation);
  });

  it("rethrows when there is no cache and the network fails", async () => {
    vi.mocked(fetchCatalog).mockRejectedValue(new ApiError("Network down", "unreachable"));

    await expect(fetchCatalogWithCache()).rejects.toThrow("Network down");
  });

  it("drops corrupt cached JSON and rethrows the network error", async () => {
    const networkError = new ApiError("Network down", "unreachable");
    vi.mocked(fetchCatalog).mockRejectedValue(networkError);
    // Key uses the canonical query-string format, not JSON.
    sessionStorage.setItem("synapsvault-catalog:search=corrupt", "not-json");

    await expect(fetchCatalogWithCache({ search: "corrupt" })).rejects.toBe(networkError);
    expect(sessionStorage.getItem("synapsvault-catalog:search=corrupt")).toBeNull();
  });

  it("forwards the abort signal to the catalog request", async () => {
    const signal = new AbortController().signal;
    vi.mocked(fetchCatalog).mockResolvedValue([]);

    await fetchCatalogWithCache({ search: "signal" }, signal);

    expect(fetchCatalog).toHaveBeenCalledWith({ search: "signal" }, signal);
  });

  it("does not overwrite a newer cached snapshot with a slower, superseded response", async () => {
    // Request A starts first (earlier startedAt) but resolves last.
    // Request B starts later (later startedAt) and resolves first.
    // After both settle, the cache must hold B's data, and a subsequent
    // offline read must return B's snapshot, not A's.

    let resolveA!: (v: unknown[]) => void;
    let resolveB!: (v: unknown[]) => void;
    const promiseA = new Promise<unknown[]>((res) => { resolveA = res; });
    const promiseB = new Promise<unknown[]>((res) => { resolveB = res; });

    vi.mocked(fetchCatalog)
      .mockReturnValueOnce(promiseA as Promise<never>)   // request A (slow)
      .mockReturnValueOnce(promiseB as Promise<never>)   // request B (fast)
      .mockRejectedValue(new ApiError("Network down", "unreachable")); // offline

    const filters = { search: "race" };

    // Advance time so A's startedAt < B's startedAt.
    vi.useFakeTimers();
    const fetchA = fetchCatalogWithCache(filters);
    vi.advanceTimersByTime(50);
    const fetchB = fetchCatalogWithCache(filters);

    // B resolves first with newer data.
    resolveB([row({ id: "B", title: "Newer" })]);
    await fetchB;

    // A resolves after with older data.
    resolveA([row({ id: "A", title: "Older" })]);
    await fetchA;

    vi.useRealTimers();

    // Now go offline — the fallback read must surface B's snapshot.
    const offline = await fetchCatalogWithCache(filters);

    expect(offline.stale).toBe(true);
    expect(offline.data).toEqual([row({ id: "B", title: "Newer" })]);
  });

  it("rethrows non-network errors even when cached data exists", async () => {
    vi.mocked(fetchCatalog)
      .mockResolvedValueOnce([row()])
      .mockRejectedValueOnce(new ApiError("Forbidden", "http", 403));

    await fetchCatalogWithCache();

    await expect(fetchCatalogWithCache()).rejects.toThrow("Forbidden");
  });
});

describe("canonicalFilterKey", () => {
  it("produces the same key regardless of property insertion order", () => {
    expect(canonicalFilterKey({ search: "x", minPrice: "1" })).toBe(
      canonicalFilterKey({ minPrice: "1", search: "x" }),
    );
  });

  it('treats explicit "all" and absent verificationStatus as equivalent', () => {
    expect(canonicalFilterKey({ verificationStatus: "all" })).toBe(
      canonicalFilterKey({}),
    );
    expect(canonicalFilterKey(undefined)).toBe(
      canonicalFilterKey({ verificationStatus: "all" }),
    );
  });

  it('treats explicit "all" and absent resourceType as equivalent', () => {
    expect(canonicalFilterKey({ resourceType: "all" })).toBe(
      canonicalFilterKey({}),
    );
  });

  it("treats empty-string search and absent search as equivalent", () => {
    expect(canonicalFilterKey({ search: "" })).toBe(canonicalFilterKey({}));
  });

  it("treats empty-string price bounds and absent bounds as equivalent", () => {
    expect(canonicalFilterKey({ minPrice: "" })).toBe(canonicalFilterKey({}));
    expect(canonicalFilterKey({ maxPrice: "" })).toBe(canonicalFilterKey({}));
  });

  it("preserves non-default values", () => {
    expect(canonicalFilterKey({ verificationStatus: "verified" })).toBe(
      "verificationStatus=verified",
    );
    expect(canonicalFilterKey({ resourceType: "file" })).toBe("resourceType=file");
    expect(canonicalFilterKey({ search: "hello" })).toBe("search=hello");
  });
});

describe("fetchCatalogWithCache – filter equivalence", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    sessionStorage.clear();
  });

  it("shares the offline fallback between reordered filter objects", async () => {
    vi.mocked(fetchCatalog)
      .mockResolvedValueOnce([row()])
      .mockRejectedValue(new ApiError("Network down", "unreachable"));

    // Seed the cache with one property order.
    await fetchCatalogWithCache({ search: "q", minPrice: "5" });

    // A different property order should hit the same cache entry.
    const result = await fetchCatalogWithCache({ minPrice: "5", search: "q" });

    expect(result.stale).toBe(true);
    expect(result.data).toEqual([row()]);
  });

  it('shares the offline fallback between explicit "all" and absent enum defaults', async () => {
    vi.mocked(fetchCatalog)
      .mockResolvedValueOnce([row()])
      .mockRejectedValue(new ApiError("Network down", "unreachable"));

    // Seed with no enum filters.
    await fetchCatalogWithCache({});

    // Fetching with both enums set to "all" must hit the same cache bucket.
    const result = await fetchCatalogWithCache({
      verificationStatus: "all",
      resourceType: "all",
    });

    expect(result.stale).toBe(true);
    expect(result.data).toEqual([row()]);
  });
});

describe("fetchCatalogWithCache – LRU eviction", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    sessionStorage.clear();
  });

  it("retains at most CACHE_MAX_ENTRIES snapshots after many unique searches", async () => {
    // Each call gets a unique response so every filter key is distinct.
    vi.mocked(fetchCatalog).mockImplementation((filters) =>
      Promise.resolve([row({ id: filters?.search ?? "none", title: "T" })]),
    );

    // Fill the cache beyond the limit.
    for (let i = 0; i < CACHE_MAX_ENTRIES + 5; i++) {
      await fetchCatalogWithCache({ search: `term-${i}` });
    }

    // Count how many synapsvault-catalog: data keys remain.
    const dataKeys = Object.keys(sessionStorage).filter((k) =>
      k.startsWith("synapsvault-catalog:"),
    );
    expect(dataKeys.length).toBeLessThanOrEqual(CACHE_MAX_ENTRIES);
  });

  it("evicts the least-recently-used entry when the limit is reached", async () => {
    vi.mocked(fetchCatalog).mockImplementation((filters) =>
      Promise.resolve([row({ id: filters?.search ?? "none", title: "T" })]),
    );

    // Fill exactly to the limit.
    for (let i = 0; i < CACHE_MAX_ENTRIES; i++) {
      await fetchCatalogWithCache({ search: `fill-${i}` });
    }

    // `fill-0` is the oldest (LRU). Re-access it so it becomes the most recent.
    await fetchCatalogWithCache({ search: "fill-0" });

    // Add one more entry to push something out. `fill-1` is now the LRU.
    await fetchCatalogWithCache({ search: "new-entry" });

    // fill-0 was recently used — its data must still be in storage.
    expect(sessionStorage.getItem("synapsvault-catalog:search=fill-0")).not.toBeNull();

    // fill-1 is the oldest untouched entry — it must have been evicted.
    expect(sessionStorage.getItem("synapsvault-catalog:search=fill-1")).toBeNull();
  });

  it("retains the most-recent entry after eviction and serves it offline", async () => {
    vi.mocked(fetchCatalog).mockImplementation((filters) =>
      Promise.resolve([row({ id: filters?.search ?? "none", title: "T" })]),
    );

    // Overflow the cache.
    for (let i = 0; i < CACHE_MAX_ENTRIES + 3; i++) {
      await fetchCatalogWithCache({ search: `seq-${i}` });
    }

    // The last-written key must still be readable offline.
    const lastSearch = `seq-${CACHE_MAX_ENTRIES + 2}`;
    vi.mocked(fetchCatalog).mockRejectedValue(new ApiError("Network down", "unreachable"));

    const offline = await fetchCatalogWithCache({ search: lastSearch });

    expect(offline.stale).toBe(true);
    expect(offline.data).toEqual([row({ id: lastSearch, title: "T" })]);
  });
});

describe("fetchCatalogWithCache – snapshot versioning", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    sessionStorage.clear();
  });

  /** sessionStorage key for the unfiltered catalog bucket. */
  const unfilteredKey = "synapsvault-catalog:";

  it("stamps written snapshots with the current deployment's cache version", async () => {
    vi.mocked(fetchCatalog).mockResolvedValue([row()]);

    await fetchCatalogWithCache();

    const raw = sessionStorage.getItem(unfilteredKey);
    expect(raw).not.toBeNull();
    const stored = JSON.parse(raw!) as { v?: string; data?: unknown[]; at?: number };
    expect(stored.v).toBe(currentCacheVersion());
    expect(stored.data).toEqual([row()]);
    expect(typeof stored.at).toBe("number");
  });

  it("ignores stored snapshots written before snapshots carried a version", async () => {
    const networkError = new ApiError("Network down", "unreachable");
    vi.mocked(fetchCatalog).mockRejectedValue(networkError);
    // Legacy envelope from an older build: data and timestamp, but no version.
    sessionStorage.setItem(
      unfilteredKey,
      JSON.stringify({ data: [row()], at: Date.now() }),
    );

    await expect(fetchCatalogWithCache()).rejects.toBe(networkError);
    expect(sessionStorage.getItem(unfilteredKey)).toBeNull();
  });

  it("ignores snapshots written against a different deployment target", async () => {
    const networkError = new ApiError("Network down", "unreachable");
    vi.mocked(fetchCatalog).mockRejectedValue(networkError);
    const foreignVersion = catalogCacheVersion({
      apiBase: "https://old-backend.example",
      network: "mainnet",
    });
    sessionStorage.setItem(
      unfilteredKey,
      JSON.stringify({ v: foreignVersion, data: [row()], at: Date.now() }),
    );

    await expect(fetchCatalogWithCache()).rejects.toBe(networkError);
    expect(sessionStorage.getItem(unfilteredKey)).toBeNull();
  });

  it("ignores snapshots whose rows no longer satisfy the consumed row shape", async () => {
    const networkError = new ApiError("Network down", "unreachable");
    vi.mocked(fetchCatalog).mockRejectedValue(networkError);
    // Versioned envelope, but rows that predate the current required fields.
    sessionStorage.setItem(
      unfilteredKey,
      JSON.stringify({
        v: currentCacheVersion(),
        data: [{ id: "1", title: "A" }],
        at: Date.now(),
      }),
    );

    await expect(fetchCatalogWithCache()).rejects.toBe(networkError);
    expect(sessionStorage.getItem(unfilteredKey)).toBeNull();
  });

  it("overwrites foreign-version snapshots instead of treating them as newer", async () => {
    // A snapshot from another deployment claims a far-future timestamp; it must
    // not block the current build from storing its own successful response.
    const foreignVersion = catalogCacheVersion({
      apiBase: "https://old-backend.example",
      network: "mainnet",
    });
    sessionStorage.setItem(
      unfilteredKey,
      JSON.stringify({ v: foreignVersion, data: [row()], at: Date.now() + 1_000_000 }),
    );
    vi.mocked(fetchCatalog).mockResolvedValue([row({ id: "fresh" })]);

    await fetchCatalogWithCache();

    const stored = JSON.parse(sessionStorage.getItem(unfilteredKey)!) as {
      v?: string;
      data?: unknown[];
    };
    expect(stored.v).toBe(currentCacheVersion());
    expect(stored.data).toEqual([row({ id: "fresh" })]);
  });

  it("still serves offline a snapshot it wrote itself", async () => {
    vi.mocked(fetchCatalog)
      .mockResolvedValueOnce([row()])
      .mockRejectedValueOnce(new ApiError("Network down", "unreachable"));

    await fetchCatalogWithCache();

    const offline = await fetchCatalogWithCache();
    expect(offline.stale).toBe(true);
    expect(offline.data).toEqual([row()]);
  });
});

describe("fetchCatalogWithCache – snapshot expiry", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    sessionStorage.clear();
  });

  const unfilteredKey = "synapsvault-catalog:";

  function seedSnapshot(key: string, at: number): void {
    sessionStorage.setItem(
      key,
      JSON.stringify({ v: currentCacheVersion(), data: [row()], at }),
    );
  }

  it("serves a snapshot that is still within the TTL", async () => {
    vi.mocked(fetchCatalog).mockRejectedValue(new ApiError("Network down", "unreachable"));
    seedSnapshot(unfilteredKey, Date.now() - CACHE_TTL_MS + 60_000);

    const offline = await fetchCatalogWithCache();

    expect(offline.stale).toBe(true);
    expect(offline.data).toEqual([row()]);
    expect(sessionStorage.getItem(unfilteredKey)).not.toBeNull();
  });

  it("ignores and removes a snapshot older than the TTL", async () => {
    const networkError = new ApiError("Network down", "unreachable");
    vi.mocked(fetchCatalog).mockRejectedValue(networkError);
    seedSnapshot(unfilteredKey, Date.now() - CACHE_TTL_MS - 60_000);

    await expect(fetchCatalogWithCache()).rejects.toBe(networkError);
    expect(sessionStorage.getItem(unfilteredKey)).toBeNull();
  });

  it("does not let an expired snapshot block storing a fresh response", async () => {
    seedSnapshot(unfilteredKey, Date.now() - CACHE_TTL_MS - 60_000);
    vi.mocked(fetchCatalog).mockResolvedValue([row({ id: "fresh" })]);

    await fetchCatalogWithCache();

    const stored = JSON.parse(sessionStorage.getItem(unfilteredKey)!) as {
      v?: string;
      data?: unknown[];
    };
    expect(stored.v).toBe(currentCacheVersion());
    expect(stored.data).toEqual([row({ id: "fresh" })]);
  });

  it("prunes expired snapshots in other filter buckets on a successful fetch", async () => {
    seedSnapshot("synapsvault-catalog:search=expired", Date.now() - CACHE_TTL_MS - 60_000);
    seedSnapshot("synapsvault-catalog:search=recent", Date.now());
    vi.mocked(fetchCatalog).mockResolvedValue([row()]);

    await fetchCatalogWithCache();

    expect(sessionStorage.getItem("synapsvault-catalog:search=expired")).toBeNull();
    expect(sessionStorage.getItem("synapsvault-catalog:search=recent")).not.toBeNull();
  });
});

describe("catalogCacheVersion", () => {
  const deployment = { apiBase: "https://api.example", network: "testnet" };

  it("is stable for the same deployment and row shape", () => {
    expect(catalogCacheVersion(deployment)).toBe(catalogCacheVersion(deployment));
    expect(catalogCacheVersion(deployment)).toContain(CATALOG_CACHE_ROW_SHAPE);
  });

  it("differs across deployment targets", () => {
    expect(catalogCacheVersion(deployment)).not.toBe(
      catalogCacheVersion({ apiBase: "https://other.example", network: deployment.network }),
    );
    expect(catalogCacheVersion(deployment)).not.toBe(
      catalogCacheVersion({ apiBase: deployment.apiBase, network: "mainnet" }),
    );
  });

  it("differs across row shapes, so schema changes invalidate stored snapshots", () => {
    expect(catalogCacheVersion(deployment, "catalog-row:old")).not.toBe(
      catalogCacheVersion(deployment, CATALOG_CACHE_ROW_SHAPE),
    );
  });
});

