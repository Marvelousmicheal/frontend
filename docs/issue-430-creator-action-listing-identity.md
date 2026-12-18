# Issue #430 — Identify which listing each creator action affects

**GitHub:** https://github.com/SynapsVault/frontend/issues/430  
**Relevant source:** `src/components/CreatorDashboard.tsx`

## Background

The creator dashboard table renders three action buttons per resource row — Edit price, Transfer, and (conditionally) Register. The button labels are static strings sourced from i18n keys (`creator.edit_price`, `creator.transfer`, `creator.register`). When a creator has multiple resources with identical titles, every row exposes buttons with the same accessible name.

This breaks accessibility (screen readers cannot distinguish "Edit price" in row 1 from "Edit price" in row 2) and creates ambiguity in automated tests, which must use `within(row)` scoping rather than a plain `getByRole` to avoid multiple-match errors.

## Acceptance criteria

Give edit, transfer, and registration buttons resource-specific names that distinguish identical titles.

A passing implementation must satisfy:

- Each action button's accessible name includes the resource title, e.g. `"Edit price of Atlas of Stellar Networks"` or `"Transfer Atlas of Stellar Networks"`.
- When two resources share the same title, the buttons in each row remain uniquely addressable by accessible name alone (no `within` scoping required).
- The visible button text may remain short (icon-only or abbreviated); the resource-specific name is delivered via `aria-label`.

## Current behaviour

In `CreatorDashboard.tsx` the action cell renders:

```tsx
<button onClick={() => onEditPrice(r)} className="synapse-btn synapse-btn--secondary synapse-btn--sm">
  {t("creator.edit_price")}
</button>
<button onClick={() => onTransferOwnership(r)} className="synapse-btn synapse-btn--ghost synapse-btn--sm">
  {t("creator.transfer")}
</button>
// conditionally:
<button onClick={() => onRegister(r)} className="synapse-btn synapse-btn--primary synapse-btn--sm">
  {t("creator.register")}
</button>
```

None of the buttons carry an `aria-label`. The existing test in `CreatorDashboard.test.tsx` works around this by relying on there being exactly one resource in the list:

```ts
await userEvent.click(await screen.findByRole("button", { name: "Edit price" }));
```

That query would throw if two resources were present.

## What needs changing

### `CreatorDashboard.tsx`

Add `aria-label` attributes that embed the resource title for each of the three action buttons. New i18n keys are needed to supply the full template:

| Button | Suggested i18n key | Example value |
|---|---|---|
| Edit price | `creator.edit_price_for` | `"Edit price of {{title}}"` |
| Transfer | `creator.transfer_for` | `"Transfer {{title}}"` |
| Register | `creator.register_for` | `"Register {{title}}"` |

The visible text can stay as `creator.edit_price`, `creator.transfer`, and `creator.register` respectively; only `aria-label` changes.

Example diff for the edit-price button:

```tsx
<button
  onClick={() => onEditPrice(r)}
  aria-label={t("creator.edit_price_for", { title: r.title })}
  className="synapse-btn synapse-btn--secondary synapse-btn--sm"
>
  {t("creator.edit_price")}
</button>
```

### `CreatorDashboard.test.tsx`

Update the existing button interaction test to query by the resource-specific label:

```ts
await userEvent.click(await screen.findByRole("button", { name: "Edit price of Atlas of Stellar Networks" }));
await userEvent.click(screen.getByRole("button", { name: "Transfer Atlas of Stellar Networks" }));
```

Add a new test with two resources sharing the same title to confirm both rows' buttons remain independently addressable without `within` scoping.

### i18n files

Add the three new keys to every locale file. See `scripts/check-i18n-parity.mjs` — the parity check will fail CI if any locale is missing a key added to the reference locale.

## Scope note

The pending-banner "Register next" button (`creator.register_next`) triggers `onRegister(pending[0])` and is intentionally resource-agnostic (it always targets the first pending item). It does not need a resource-specific label, but its copy should be reviewed for clarity as a follow-on to issue #429.
