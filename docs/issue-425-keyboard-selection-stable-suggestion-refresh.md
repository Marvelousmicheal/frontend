# Issue #425 — Keep keyboard selection stable when catalog suggestions refresh

**GitHub:** https://github.com/SynapsVault/frontend/issues/425  
**Relevant source:** `src/components/CatalogSearch.tsx`, `src/components/CatalogSearch.test.tsx`, `src/App.tsx`, `src/hooks/useCatalog.ts`

## Background

`CatalogSearch` optionally renders a keyboard-navigable suggestion listbox below the search input (built for #311). The parent supplies a `results: SearchResult[]` prop plus an `onActivate` callback; arrow keys move an active option, Enter activates it, Escape closes the list.

Those suggestions are not static. In the app, the catalog query is debounced (`useDebouncedValue(filters, 250)` in `App.tsx`) and refetched through `useCatalog`, so the `results` array the parent passes can be replaced while the user is moving through the list — typically with different contents and ordering as the query narrows. The issue asks that this refresh never leave the keyboard selection in an ambiguous state: either a valid option stays active, or the selection is reset predictably before Enter can fire.

Scope note: at the revision this document was written against, `App.tsx` renders `<CatalogSearch>` without `results`/`onActivate`, so the listbox is exercised only through component tests. The acceptance criteria are about the component contract; whichever parent wires the suggestions in inherits them.

## Acceptance criteria

Refresh results while moving through suggestions. Keep a valid active option or reset it predictably before Enter.

A passing implementation satisfies:

- When the `results` array is replaced and the previously active result (by id) is still present, that result remains the active option, at whatever index it now occupies.
- When the refreshed list no longer contains the active result's id, the selection resets to "none" (`-1`) rather than pointing at an arbitrary index — and Enter in that state must not activate any option.
- The active index is always within the bounds of the current list; no refresh can leave `aria-activedescendant`, `aria-selected`, or the Enter handler disagreeing about which option is active.
- Selection resets remain observable: `aria-activedescendant` is dropped and no option carries `aria-selected="true"` after a reset.

## Current behaviour

Selection is tracked as `{ key, index }`, where `key` is a signature of the whole results list:

```ts
const resultsKey = results?.map((result) => result.id).join("\u0000");
const activeIndex = selection.key === resultsKey ? selection.index : -1;
```

`setActiveIndex` likewise treats the previous index as `-1` whenever the stored key no longer matches. Three consequences follow:

| Refresh outcome | `resultsKey` | Behaviour |
|---|---|---|
| Same ids, same order (identity-only rerender) | Unchanged | Active index survives — correct |
| Same ids, reordered, or ids added/removed | Changed | Active index silently becomes `-1`; the visible highlight and `aria-activedescendant` vanish while the list stays open |
| List shrinks below the previous index | Changed | Reset to `-1` avoids an out-of-range index, but again discards the selection |

So today the component resets on any content change — never activating a stale option (Enter is correctly gated on `activeIndex >= 0 && activeIndex < count`), but also never keeping the selection anchored to the result the user was on. Hover selection (`onMouseEnter` calls `setActiveIndex(index)`) is lost the same way.

The test suite covers navigation, wrapping, Enter activation, click activation, and Escape, always against a single static `sampleResults` array. There is no test that rerenders with a changed `results` array between keystrokes, which is exactly the scenario this issue describes.

## What needs changing

### `CatalogSearch.tsx`

Anchor the selection to the active result's **id** instead of a whole-list signature:

- Store `activeId: string | null` (or keep `{ key, index }` but resolve through ids).
- Derive `activeIndex = results.findIndex((r) => r.id === activeId)` each render; `-1` when absent.
- On `results` changes: if the id survives, the derived index follows it (covers reorder and shrink); if it is gone, clear `activeId` explicitly — that is the predictable reset.
- `setActiveIndex` becomes "select the option at this index", recording `results[index].id`; `setActiveIndex(-1)` clears.
- The existing `aria-activedescendant`, `aria-selected`, `tabIndex`, and `scrollIntoView` effect keep working off the derived `activeIndex`, and Enter keeps its bounds guard.

### `CatalogSearch.test.tsx`

Add tests that rerender with a fresh `results` array mid-navigation (`{ rerender }` from `render`):

- Active id persists across a refresh that reorders or moves it (assert `aria-selected` follows the same title/id).
- Active id missing from the refreshed list clears the selection: no `aria-activedescendant` on the input, no `aria-selected="true"` option, and Enter calls `onActivate` zero times.
- Shrinking refresh while the last option is active ends with either that option still active (if retained) or no active option — never an out-of-range activation.

## How the state flows

```
filters.search (keystrokes)
  └─> App: useDebouncedValue(filters, 250ms)
        └─> useCatalog → fetchCatalogWithCache → new rows
              └─> parent recomputes results[] passed to CatalogSearch
                    └─> resultsKey changes today → selection reset to -1 (silent loss)
                    └─> desired: selection re-anchored by active result id,
                        cleared only when that id disappears
```
