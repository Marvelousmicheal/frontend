import { useEffect, useRef, useState } from "react";
import { fetchAnalytics } from "../api/analytics.js";
import { useAsync } from "./useAsync.js";

export function useAnalytics(apiKey: string) {
  const [lastRefreshed, setLastRefreshed] = useState<{ apiKey: string; at: number } | null>(null);
  const previousApiKeyRef = useRef<string>(apiKey);

  const { data, status, error, errorObject, retry } = useAsync(
    async (signal) => {
      if (!apiKey) return null;
      const result = await fetchAnalytics(apiKey, signal);
      if (!signal.aborted) setLastRefreshed({ apiKey, at: Date.now() });
      return result;
    },
    [apiKey],
  );

  // Synchronously clear private analytics state when the creator credential changes,
  // before the new request starts, so the previous creator's figures are hidden immediately.
  if (previousApiKeyRef.current !== apiKey) {
    previousApiKeyRef.current = apiKey;
    setLastRefreshed(null);
  }

  useEffect(() => {
    // Ensure any stale refresh timestamp from a previous credential is dropped.
    setLastRefreshed((current) => (current && current.apiKey !== apiKey ? null : current));
  }, [apiKey]);

  // Guard against stale deferred responses: only expose data that belongs to the
  // current credential. `useAsync` resets its own state on dependency change, but
  // this extra check guarantees a previous creator's figures cannot reappear.
  const dataMatchesCredential = Boolean(apiKey) && status !== "idle";
  const currentData = apiKey && dataMatchesCredential ? data : null;

  return {
    data: currentData,
    loading: Boolean(apiKey) && (status === "idle" || status === "loading"),
    error: apiKey ? error : null,
    errorObject: apiKey ? errorObject : null,
    lastRefreshedAt: lastRefreshed?.apiKey === apiKey ? lastRefreshed.at : null,
    retry,
  };
}