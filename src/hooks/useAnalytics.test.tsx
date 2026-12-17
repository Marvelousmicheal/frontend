import { act, renderHook } from "@testing-library/react";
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
});
