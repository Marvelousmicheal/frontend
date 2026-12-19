# Issue #428 — Keep inventory available when creator refresh fails

**GitHub:** https://github.com/SynapsVault/frontend/issues/428  
**Relevant source:** `src/components/CreatorDashboard.tsx`, `src/components/CreatorDashboard.test.tsx`, `src/hooks/useAsync.ts`, `src/App.tsx`, `src/hooks/useCatalog.ts`

## Background

The creator dashboard lists every resource published under the authenticated API key. It fetches them with `fetchMyResources(apiKey)` through the plain `useAsync` hook, keyed on `[apiKey]`, and renders summary stat cards, a pending-registration banner, and a table of rows carrying the creator's action entry points (Register, Edit price, Transfer — see issues #429 and #430 for those actions' presentation).

The fetch can fail at any point after a successful load: an expired session rotating `apiKey`, a transient gateway error, or the user pressing retry during a backend blip. `useAsync` deliberately keeps the last successful `data` when a later run rejects — `setData` only runs on success — so the previously loaded rows are still in memory. The dashboard's render branches throw that data away.

## Acceptance criteria

After initial success, fail refresh. Keep rows visible with stale feedback and retry.

A passing implementation satisfies:

- After at least one successful load, a failed refresh does **not** replace the dashboard: the summary cards and the resource table stay rendered from the last successful data.
- In that state the dashboard shows stale feedback — an inline error/warning banner stating the inventory could not be refreshed — plus a retry affordance, both visible and accessible (`role="alert"` or equivalent).
- Activating retry re-runs `fetchMyResources`; on recovery the banner disappears and the table reflects the fresh data. While the retry is in flight, the already-loaded rows remain visible rather than being swapped for skeletons.
- A failure on the very first load (no data yet) still shows the full-screen `ErrorBanner` with retry, exactly as today.

## Current behaviour

The component's render branches are ordered strictly by status:

```tsx
if (isLoading) return <ResourceGridSkeleton count={6} />;
if (status === "error") return <ErrorBanner message={error ?? t("creator.error")} … />;
```

with `isLoading = status === "idle" || status === "loading"`. Three gaps follow:

1. **Error replaces inventory.** After a successful load and a failed rerun, `data` still holds the previous rows, but the `status === "error"` branch returns early with `ErrorBanner`, unmounting the whole dashboard. The creator loses access to Register / Edit price / Transfer during a transient refresh failure — precisely the actions they came for.
2. **Retry swaps rows for skeletons.** Pressing the banner's retry sets status back to `loading`; the `isLoading` branch then shows `ResourceGridSkeleton` even though rows exist, so the inventory flickers away a second time.
3. **No stale feedback exists for this surface.** The empty-state branch (`resources.length === 0`) can also mask a failure consequence: with `data === null` after an error the component never reaches it, but once the error branch is softened, "no rows" and "rows we cannot verify are current" must stay distinguishable.

The test suite covers the empty state, a successful render, the Register gating, and action callbacks. It mocks `fetchMyResources` for one resolved response per test and never drives a success-then-failure sequence.

The catalog tab already solved the same problem and is the pattern to follow. In `App.tsx`:

```tsx
const refreshFailed = resourcesStatus === "error" && resources.length > 0 &&
  loadedFilters !== null && sameFilters(loadedFilters, debouncedFilters);
```

keeps the resource grid mounted, renders `ErrorBanner` (message `catalog.refresh_failed`, hint `catalog.refresh_failed_hint`) **above** it with `onRetry={retryResources}`, and restricts skeletons to the first load (`isFirstLoad`). `CatalogStaleBanner` covers the cache-served variant of the same idea for catalog data.

## What needs changing

### `CreatorDashboard.tsx`

- Introduce `const hasData = data != null;`.
- Show the skeleton only when loading **and** `!hasData` (first load). While refreshing with existing rows, keep the table mounted (optionally `aria-busy`).
- Replace the unconditional error branch with:
  - `status === "error" && !hasData` → full-screen `ErrorBanner` with `retryAfterMs` from `retryAfterMsFrom(errorObject)` and `onRetry={retry}` (unchanged behaviour for first-load failures);
  - `status === "error" && hasData` → keep rendering the dashboard, and above the summary row show an inline banner carrying stale feedback plus a retry button (reuse `ErrorBanner` with new `creator.refresh_failed` / `creator.refresh_failed_hint` copy, or a compact warning banner consistent with `CatalogStaleBanner` styling).
- The retry button calls the existing `retry` from `useAsync`; no new fetching logic is needed.

### `CreatorDashboard.test.tsx`

Add tests driving `fetchMyResources` through successive mock implementations:

- Resolve once, then reject on the next call (rerender with a changed `apiKey`, or trigger the retry path) → assert the previously rendered row is still on screen, the stale/refresh-failure banner is present, and the row's action buttons remain.
- Reject on the retry, resolve on a subsequent retry → assert the banner clears after recovery.
- Reject on the very first load → assert the dashboard shows the full-screen `ErrorBanner` and no table rows (today's behaviour, now pinned by a test).
- Assert rows stay visible while a refresh is in flight after data exists (no skeleton regression).

### i18n

Add the new `creator.refresh_failed` / `creator.refresh_failed_hint` keys to every locale file; `scripts/check-i18n-parity.mjs` fails CI if any locale misses them.

## How the state flows

```
fetchMyResources(apiKey)            useAsync status / data
  ├─ first run fails        → status "error", data null    → full-screen ErrorBanner + retry
  ├─ success                → status "success", data rows[] → dashboard (today)
  └─ later run fails        → status "error", data rows[]   → today: ErrorBanner replaces dashboard
                                 desired: dashboard stays + stale banner + retry,
                                          skeletons only while !hasData
```
