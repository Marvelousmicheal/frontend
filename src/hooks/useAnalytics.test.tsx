import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useAnalytics } from "./useAnalytics.js";

afterEach(() => vi.unstubAllGlobals());

describe("useAnalytics", () => {
  it("aborts the active analytics request when leaving during refresh", () => {
    const signals: AbortSignal[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn((_input: RequestInfo | URL, init?: RequestInit) => {
        const signal = init?.signal;
        if (signal) signals.push(signal);
        return new Promise<Response>((_resolve, reject) => {
          signal?.addEventListener("abort", () => reject(signal.reason), { once: true });
        });
      }),
    );

    const { result, unmount } = renderHook(() => useAnalytics("api-key"));
    act(() => result.current.retry());
    expect(signals[0].aborted).toBe(true);
    const activeSignal = signals[1];

    unmount();

    expect(activeSignal.aborted).toBe(true);
  });

  it("preserves the last successful refresh time after a failed retry", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn()
        .mockResolvedValueOnce(
          new Response(
            JSON.stringify({
              summary: {
                totalEarned: "0",
                currency: "USDC",
                totalSales: 0,
                totalResources: 0,
                listedResources: 0,
                verification: { verified: 0, rejected: 0, pending: 0 },
              },
              resources: [],
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          ),
        )
        .mockRejectedValueOnce(new Error("Refresh failed")),
    );

    const { result } = renderHook(() => useAnalytics("api-key"));

    await waitFor(() => expect(result.current.lastRefreshedAt).not.toBeNull());
    const lastRefreshedAt = result.current.lastRefreshedAt;

    act(() => result.current.retry());

    await waitFor(() => expect(result.current.error).not.toBeNull());
    expect(result.current.lastRefreshedAt).toBe(lastRefreshedAt);
  });
});
