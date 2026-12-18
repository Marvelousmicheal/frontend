# Issue #427 — Make catalog search scope discoverable

**GitHub:** https://github.com/SynapsVault/frontend/issues/427  
**Relevant source:** `src/components/CatalogSearch.tsx`, `src/api/resources.ts`, `src/i18n/locales/en.json`, `src/i18n/locales/es.json`, `docs/BACKEND_SETUP.md`

## Background

The catalog search input is labeled "Search resources" (`catalog.search_label`) and carries the placeholder "Search by title…" (`catalog.search_placeholder`) in both supported locales. That placeholder is a frontend-authored claim about **scope**: it promises that the query is matched against resource titles.

The actual matching semantics live in the backend. `fetchCatalog` in `src/api/resources.ts` forwards the query as a single `search` parameter on `GET /resources`, and the frontend does no matching of its own — the only client-side row processing is `isUsableCatalogRow` shape validation. Nothing in this repository documents which resource fields the backend compares `search` against. `docs/BACKEND_SETUP.md` describes provisioning but does not cover the `/resources` query contract. If the backend matches title only, description only, or a broader set of fields, users currently have no way to discover the scope, and the placeholder may be inaccurate in either direction.

## Acceptance criteria

Confirm supported matching fields with the backend and cover the agreed scope in the UI and tests.

A passing outcome satisfies:

- The set of fields the `/resources?search=` endpoint matches is confirmed against the backend and written down in this repository (an update to `docs/BACKEND_SETUP.md` or a dedicated note referenced from it), so the frontend copy has an auditable source.
- The search UI states the confirmed scope: the placeholder and/or an accessible help text tied to the input (`aria-describedby`) replace the current unverified "Search by title…" claim with wording matching the confirmed fields.
- Tests pin the scope in two layers:
  - `fetchCatalog` continues to send `search` (and the other filter parameters) exactly as the backend expects — parameter construction covered in `src/api/resources.test.tsx`.
  - The search component renders the agreed scope copy (placeholder and/or described-by help text), asserted in `CatalogSearch.test.tsx`.
- Any new message keys are added to every locale; `scripts/check-i18n-parity.mjs` enforces this in CI.

## Current behaviour

- `CatalogSearch` binds the input to `filters.search`, reopens the listbox state on edits, and emits updates through `onChange`. It renders placeholder `catalog.search_placeholder`, which reads "Search by title…" / "Buscar por título…". There is no help text describing matching scope, and no `aria-describedby` association for the input.
- The scope claim is therefore copy-only: no test, no type, and no documented contract ties it to backend behaviour.
- `fetchCatalog` builds the query string (`search`, `minPrice`, `maxPrice`, `verificationStatus`, `resourceType`) and validates only the row shape of the response. Matching semantics are entirely server-side.
- Existing tests cover filter emission and listbox keyboard behaviour (`CatalogSearch.test.tsx`) and response-shape validation (`resources.test.tsx`); neither asserts anything about search scope.

## What needs changing

### 1. Confirm the scope with the backend

Establish, with the backend owners or a live probe against a deployed `/resources?search=` endpoint, which fields participate in matching (for example: title only; title + description; title + description + publisher name). Record the answer in the repository — `docs/BACKEND_SETUP.md` is the natural home, alongside a short statement of each filter parameter's server-side meaning (`minPrice`, `maxPrice`, `verificationStatus`, `resourceType`) since they share the same undocumented-contract problem. This document should then be updated to reflect the confirmed scope.

### 2. Surface the scope in the UI

- Update `catalog.search_placeholder` in every locale to match the confirmed scope (e.g. keep "Search by title…" only if that is verified; otherwise use scope-neutral wording such as "Search resources…" plus explicit help text).
- Add a `catalog.search_scope_hint` key rendered as visually available (or visually hidden) help text next to the input, associated via `aria-describedby`, naming the matched fields — this is the discoverable part for screen-reader and sighted users alike.
- Keep the hint consistent with the suggestion listbox subtitles (`SearchResult.subtitle`) if/when the parent wires suggestions (see issue #425).

### 3. Cover the scope in tests

- `CatalogSearch.test.tsx`: assert the input exposes the scope hint through `aria-describedby` and that the rendered hint text matches the agreed scope; keep the existing placeholder/label assertions in sync with the updated copy.
- `resources.test.tsx`: extend the `fetchCatalog` coverage so the emitted query string for a search-only filter set is asserted parameter-by-parameter, locking the frontend side of the contract.
- Optional, if a fixture backend is available: an integration assertion that a term present only in a non-matching field behaves per the agreed scope — the fixture-backend machinery proposed for issue #435 is the right vehicle.

## How the query flows

```
filters.search ("Search by title…", scope unverified)
  └─> App: useDebouncedValue(filters, 250ms)
        └─> useCatalog → fetchCatalogWithCache → fetchCatalog
              └─> GET /resources?search=<query>&minPrice=…&maxPrice=…
                    └─> backend applies its own matching fields  ← confirm + document
```
