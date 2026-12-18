import { useState } from "react";
import { fetchAnalytics } from "../api/analytics.js";
import { useAsync } from "./useAsync.js";

export function useAnalytics(apiKey: string) {
  const [lastRefreshed, setLastRefreshed] = useState<{ apiKey: string; at: number } | null>(null);
  const { data, status, error, errorObject, retry } = useAsync(
    async (signal) => {
      if (!apiKey) return null;
      const result = await fetchAnalytics(apiKey, signal);
      if (!signal.aborted) setLastRefreshed({ apiKey, at: Date.now() });
      return result;
    },
    [apiKey],
  );
  return {
    data: apiKey ? data : null,
    loading: Boolean(apiKey) && (status === "idle" || status === "loading"),
    error: apiKey ? error : null,
    errorObject: apiKey ? errorObject : null,
    lastRefreshedAt: lastRefreshed?.apiKey === apiKey ? lastRefreshed.at : null,
    retry,
  };
}
