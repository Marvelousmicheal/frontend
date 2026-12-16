import { describe, it, expect, vi, beforeEach } from "vitest";
import { fetchCatalogWithCache, canonicalFilterKey, CACHE_MAX_ENTRIES } from "./catalogCache.js";
import { fetchCatalog } from "../api/resources.js";
import { ApiError } from "../api/http.js";

vi.mock("../api/resources.js", () => ({
  fetchCatalog: vi.fn(),
}));

describe("fetchCatalogWithCache", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    sessionStorage.clear();
  });

  it("returns fresh data when the network request succeeds", async () => {
    vi.mocked(fetchCatalog).mockResolvedValue([{ id: "1", title: "A" }]);

    const result = await fetchCatalogWithCache({ search: "test" });

    expect(result.stale).toBe(false);
    expect(result.data).toEqual([{ id: "1", title: "A" }]);
    expect(result.syncedAt).toBeInstanceOf(Date);
  });

  it("returns cached data with stale=true when the network fails", async () => {
    vi.mocked(fetchCatalog)
      .mockResolvedValueOnce([{ id: "1", title: "A" }])
      .mockRejectedValueOnce(new ApiError("Network down", "unreachable"));

    await fetchCatalogWithCache();
    const result = await fetchCatalogWithCache();

    expect(result.stale).toBe(true);
    expect(result.data).toEqual([{ id: "1", title: "A" }]);
    expect(result.syncedAt).toBeInstanceOf(Date);
  });

  it("only activates the offline fallback for transport failures, not caller cancellation", async () => {
    const cancellation = new Error("caller navigated away");
    vi.mocked(fetchCatalog)
      .mockResolvedValueOnce([{ id: "1", title: "A" }]) // seed the cache
      .mockRejectedValueOnce(new ApiError("Network down", "unreachable"))
      .mockRejectedValueOnce(cancellation);

    // Seed the cache.
    await fetchCatalogWithCache();

    // A transport failure falls back to the cache and marks it stale.
    const stale = await fetchCatalogWithCache();
    expect(stale.stale).toBe(true);
    expect(stale.data).toEqual([{ id: "1", title: "A" }]);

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
    resolveB([{ id: "B", title: "Newer" }]);
    await fetchB;

    // A resolves after with older data.
    resolveA([{ id: "A", title: "Older" }]);
    await fetchA;

    vi.useRealTimers();

    // Now go offline — the fallback read must surface B's snapshot.
    const offline = await fetchCatalogWithCache(filters);

    expect(offline.stale).toBe(true);
    expect(offline.data).toEqual([{ id: "B", title: "Newer" }]);
  });

  it("rethrows non-network errors even when cached data exists", async () => {
    vi.mocked(fetchCatalog)
      .mockResolvedValueOnce([{ id: "1", title: "A" }])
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
      .mockResolvedValueOnce([{ id: "1", title: "A" }])
      .mockRejectedValue(new ApiError("Network down", "unreachable"));

    // Seed the cache with one property order.
    await fetchCatalogWithCache({ search: "q", minPrice: "5" });

    // A different property order should hit the same cache entry.
    const result = await fetchCatalogWithCache({ minPrice: "5", search: "q" });

    expect(result.stale).toBe(true);
    expect(result.data).toEqual([{ id: "1", title: "A" }]);
  });

  it('shares the offline fallback between explicit "all" and absent enum defaults', async () => {
    vi.mocked(fetchCatalog)
      .mockResolvedValueOnce([{ id: "1", title: "A" }])
      .mockRejectedValue(new ApiError("Network down", "unreachable"));

    // Seed with no enum filters.
    await fetchCatalogWithCache({});

    // Fetching with both enums set to "all" must hit the same cache bucket.
    const result = await fetchCatalogWithCache({
      verificationStatus: "all",
      resourceType: "all",
    });

    expect(result.stale).toBe(true);
    expect(result.data).toEqual([{ id: "1", title: "A" }]);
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
      Promise.resolve([{ id: filters?.search ?? "none", title: "T" }]),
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
      Promise.resolve([{ id: filters?.search ?? "none", title: "T" }]),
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
    vi.mocked(fetchCatalog)
      .mockImplementation((filters) =>
        Promise.resolve([{ id: filters?.search ?? "none", title: "T" }]),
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
    expect(offline.data).toEqual([{ id: lastSearch, title: "T" }]);
  });
});

