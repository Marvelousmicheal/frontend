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

  it("hides the previous creator's figures immediately when the credential changes", async () => {
    const resolvers: Array<(response: Response) => void> = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(() => new Promise<Response>((resolve) => resolvers.push(resolve))),
    );

    const { result, rerender } = renderHook(
      ({ apiKey }: { apiKey: string }) => useAnalytics(apiKey),
      { initialProps: { apiKey: "api-key-1" } },
    );

    await act(async () => {
      resolvers[0](
        new Response(
          JSON.stringify({
            summary: {
              totalEarned: "42",
              currency: "USDC",
              totalSales: 3,
              totalResources: 2,
              listedResources: 2,
              verification: { verified: 2, rejected: 0, pending: 0 },
            },
            resources: [],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
      );
    });

    await waitFor(() => expect(result.current.summary?.totalEarned).toBe("42"));

    // Start a refresh that stays pending, then switch credentials.
    act(() => result.current.retry());
    rerender({ apiKey: "api-key-2" });

    expect(result.current.summary).toBeNull();
    expect(result.current.resources).toEqual([]);
    expect(result.current.lastRefreshedAt).toBeNull();
  });

  it("ignores stale responses from the previous credential after switching", async () => {
    const resolvers: Array<(response: Response) => void> = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(() => new Promise<Response>((resolve) => resolvers.push(resolve))),
    );

    const { result, rerender } = renderHook(
      ({ apiKey }: { apiKey: string }) => useAnalytics(apiKey),
      { initialProps: { apiKey: "api-key-1" } },
    );

    // Switch credentials while the first request is still pending.
    rerender({ apiKey: "api-key-2" });

    // Resolve the stale request from the old credential.
    await act(async () => {
      resolvers[0](
        new Response(
          JSON.stringify({
            summary: {
              totalEarned: "999",
              currency: "USDC",
              totalSales: 9,
              totalResources: 9,
              listedResources: 9,
              verification: { verified: 9, rejected: 0, pending: 0 },
            },
            resources: [],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
      );
    });

    expect(result.current.summary).toBeNull();
    expect(result.current.resources).toEqual([]);

    // Resolve the request for the new credential.
    await act(async () => {
      resolvers[1](
        new Response(
          JSON.stringify({
            summary: {
              totalEarned: "7",
              currency: "USDC",
              totalSales: 1,
              totalResources: 1,
              listedResources: 1,
              verification: { verified: 1, rejected: 0, pending: 0 },
            },
            resources: [],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
      );
    });

    await waitFor(() => expect(result.current.summary?.totalEarned).toBe("7"));
  });
});
