# Issue #429 — Show verification and registration as separate milestones

**GitHub:** https://github.com/SynapsVault/frontend/issues/429  
**Relevant source:** `src/components/CreatorDashboard.tsx`

## Background

The creator dashboard presents two sequential on-boarding gates for every resource:

1. **Verification** — a platform-side review of the resource content, tracked in `verificationStatus`.
2. **On-chain registration** — a Stellar transaction that anchors the resource in the smart contract, tracked in `onchainStatus`.

A resource can only be registered once it has been verified. The dashboard therefore needs to communicate to the creator which gate is currently blocking them, and what action they should take next, without conflating the two distinct states into a single generic status.

## Acceptance criteria

Cover combinations of verification and on-chain states and display the applicable next action.

The concrete state matrix that must be handled:

| `verificationStatus` | `onchainStatus` | Expected next action shown |
|---|---|---|
| `pending` / `unverified` | any | Awaiting verification (no action button) |
| `verified` | `none` / anything other than `registered` | Register button active |
| `verified` | `registered` | No action required; show on-chain link |

## Current behaviour

`CreatorDashboard.tsx` already renders separate `StatusTag` elements for verification and on-chain state side-by-side in the table. The `needsRegistration` helper correctly gates the register button on `verificationStatus === "verified" && onchainStatus !== "registered"`.

However the **pending callout banner** at the top of the page always fires `onRegister(pending[0])` via a single "Register next" button, without making clear to the creator that the resources waiting to register are in that queue *because* they are verified — not simply because they are unregistered. Resources still awaiting verification look identical from the banner's perspective.

The test coverage in `CreatorDashboard.test.tsx` currently only asserts that a `Register` button appears when `onchainStatus === "none"` with `verificationStatus === "verified"`. It does not assert the **absence** of the register button (and banner) when `verificationStatus` is pending or unverified.

## What needs changing

The fix lives in `CreatorDashboard.tsx`. The `needsRegistration` predicate is correct — the gap is in test coverage and potentially in the banner copy that currently does not differentiate the two milestones for the creator.

Specifically:

- Add test cases for a resource that is **unverified** (`verificationStatus: "pending"` or `"unverified"`) to assert no register button appears and that the pending banner is absent.
- Add a test case for a resource that is **verified and registered** to assert neither banner nor register button appears.
- Optionally surface a distinct "Awaiting verification" indicator in the banner when resources exist in the `pending` state but have not yet crossed the verification gate, so creators understand the two-step sequence.

## How the state flows

```
fetchMyResources()
  └─> resources[]
        └─> needsRegistration(r)   // r.verificationStatus === "verified" && r.onchainStatus !== "registered"
              true  → row gets Register button; resource counted in summary.pending[]
              false → row shows only Edit price / Transfer buttons
```

The `summary.pending` array feeds the top banner. Only resources passing `needsRegistration` appear there, so the banner already implies verification has passed — the copy should make this explicit.
