# Issue #426 — Give users a way to correct inverted price bounds

**GitHub:** https://github.com/SynapsVault/frontend/issues/426  
**Relevant source:** `src/components/CatalogSearch.tsx`, `src/components/CatalogSearch.test.tsx`, `src/App.tsx`, `src/api/resources.ts`, `src/lib/catalogCache.ts`

## Background

The catalog filter row offers a minimum and maximum price input (`catalog.min_price_label` / `catalog.max_price_label`, placeholders "Min"/"Max", unit USDC). Both values flow through the same pipeline as every other filter: `onChange` emits updated `CatalogFilters`, `App.tsx` debounces them by 250 ms, `fetchCatalog` forwards `minPrice`/`maxPrice` as query parameters on `GET /resources`, and `canonicalFilterKey` in `src/lib/catalogCache.ts` uses both bounds to key the sessionStorage snapshot.

Nothing anywhere in that pipeline compares the two bounds. A user who types a minimum of 9 and then a maximum of 5 — inverted bounds — produces a query the backend cannot satisfy. The observable symptom is an empty catalog with a "0 of N resources" count and no field-level explanation, because the failure is expressed as legitimate filter results rather than as invalid input.

## Acceptance criteria

Associate the message with both fields, suspend the invalid query, and resume filtering when corrected.

A passing implementation satisfies:

- When both bounds are present and the minimum exceeds the maximum, a validation message is rendered and programmatically associated with **both** price inputs (`aria-describedby` on each, plus `aria-invalid="true"`), so screen readers and tests can attribute the problem to the pair rather than to one field.
- While the bounds are inverted, no catalog request carrying the inverted pair is issued: the debounced query is suspended rather than executed (or equivalently gated) so `fetchCatalog` and `canonicalFilterKey` never see `minPrice > maxPrice`.
- The count/status row reflects the suspension instead of presenting an empty result set as fact.
- Once the user corrects either bound (or clears one side), filtering resumes for the corrected filters without extra interaction.
- "Clear filters" (`onReset`) remains available and resolves the invalid state.

## Current behaviour

- `normalizePriceFilter` only trims and converts a locale comma decimal to a dot. It performs no cross-field comparison.
- Each input immediately propagates every keystroke upward: `onChange({ ...filters, minPrice: normalizePriceFilter(e.target.value) })`. There is no validity gate between the component and the fetch pipeline.
- `App.tsx` has `hasActiveFilters`, which treats any non-empty bound as an active filter — including inverted ones — and schedules the debounced fetch.
- `fetchCatalog` builds `?search=…&minPrice=…&maxPrice=…` from whatever it receives; `canonicalFilterKey` caches under the same key. An inverted pair is therefore fetched, displayed as zero results, and cached.
- Neither price input carries `aria-invalid` or `aria-describedby`; the only error surface in the component tree is `ErrorBanner`, which is fetch-level and unrelated.
- Tests cover emission (`onChange` called with `{ minPrice: "5" }`), locale-decimal normalization, and maximum USDC precision. There is no test for an inverted pair.

## What needs changing

### Validation predicate

Add a shared helper (exported for tests) that parses both bounds with the same decimal semantics already used for normalization and returns whether the pair is valid-and-inverted. Empty or unparseable single bounds keep today's behaviour; only the both-present-and-inverted case is treated as invalid input.

### `CatalogSearch.tsx`

- Compute the invalid state from `filters.minPrice`/`filters.maxPrice`.
- Render a message element (id via `useId`) near the price pair, `role="alert"` or `aria-live="polite"`, stating that the maximum must not be lower than the minimum.
- Set `aria-invalid` and `aria-describedby={messageId}` on **both** inputs — this is the "associate the message with both fields" requirement.
- Keep emitting filter updates so the inputs stay controlled and each keystroke remains reversible; the suspension happens downstream (next bullet). This avoids the trap where a blocked `onChange` leaves the visible input and the filter state disagreeing.

### Query suspension

Gate the invalid pair out of the fetch path. The cleanest seam is the debounced query consumer in `App.tsx` (and, defensively, `useCatalog`/`fetchCatalogWithCache` callers): while the inverted-pair predicate holds, skip issuing the request and treat counts as pending rather than current. With that gate in place, `fetchCatalog` and `canonicalFilterKey` can never observe an inverted pair, so no cached snapshot of a nonsense query is ever written.

### Resumption and reset

When either bound is corrected or cleared, the predicate stops holding on the next debounced tick and the normal fetch/count flow resumes by itself — no extra action required. Ensure "Clear filters" is still rendered while the state is invalid (`hasActiveFilters` already yields true) and resets it.

### Tests and i18n

- `CatalogSearch.test.tsx`: assert the message appears and is referenced by both inputs' `aria-describedby` with `aria-invalid` set; assert a correction removes both; keep the existing emission tests green (filters are still emitted during the invalid window under the approach above).
- Add a test at the `App`/`useCatalog` seam (or a unit test of the gate) that an inverted pair never reaches `fetchCatalog`.
- New message key(s) under `catalog.*` must be added to every locale file; `scripts/check-i18n-parity.mjs` fails CI otherwise.

## How the state flows

```
min/max keystrokes
  └─> CatalogSearch.onChange(filters)      // always emitted, inputs stay controlled
        └─> App: debounced filters (250ms)
              ├─ inverted pair → query suspended; counts read as pending;
              │                  message bound to both inputs via aria-describedby
              └─ valid pair  → fetchCatalog → /resources?minPrice=&maxPrice=
                              → canonicalFilterKey snapshot (never sees an inverted pair)
```
