# Issue #431 — Defer service worker reload during wallet signing or uploads

**GitHub:** https://github.com/SynapsVault/frontend/issues/431  
**Relevant source:** `src/lib/pwa.ts`

## Background

When a PWA update is available, `registerAppServiceWorker` schedules a `skipWaiting` + page reload via `requestIdleCallback` (falling back to a 1-second `setTimeout`). The browser fires the idle callback opportunistically — including during moments when the user has an in-flight wallet-signing prompt open or is part-way through a file upload. Reloading in either of those states causes:

- A wallet signing request to be silently abandoned, requiring the user to restart the transaction.
- An upload to be interrupted mid-stream, potentially leaving orphaned or partial blobs on the server.

## Acceptance criteria

Request an update during a deferred signature or upload and activate only when the operation reaches a safe state.

Concretely:

- If the user triggers an update (clicks the banner) while a wallet signature or upload is in progress, the activation is queued rather than applied immediately.
- Once the in-flight operation completes (or fails), the queued activation runs automatically without requiring another user action.
- If no operation is in progress when the user triggers the update, activation proceeds as it does today (idle callback or 1-second fallback).

## Current behaviour

`pwa.ts` exposes a single function:

```ts
export function registerAppServiceWorker(onUpdateAvailable: ServiceWorkerUpdateHandler): () => void
```

The `onNeedRefresh` callback passes an `update` function to the caller. When invoked, that function schedules activation through `requestIdleCallback` / `setTimeout` with no awareness of application state. There is no mechanism to signal that a critical operation is running and activation should wait.

`ServiceWorkerUpdatePrompt.tsx` calls the update function directly when the user clicks the banner button. It has no way to defer that call.

## What needs changing

### Design: a busy-state registry in `pwa.ts`

Add an exported API that lets callers register and release "critical sections" — periods during which a reload must not fire:

```ts
// Increment before starting a wallet sign or upload; decrement when done.
export function markOperationStart(): void
export function markOperationEnd(): void
```

Internally, `pwa.ts` maintains a counter. When the update callback is invoked while the counter is non-zero, the activation is queued. When the counter returns to zero, any queued activation fires.

Alternatively a single `setReloadBlocked(blocked: boolean)` toggle is sufficient if only one critical section is ever active at a time, but a counter is safer for concurrent operations (simultaneous upload + sign).

### Integration points

Callers that perform wallet signing or file uploads need to bracket their operations:

```ts
markOperationStart();
try {
  await signTransaction(payload);
} finally {
  markOperationEnd();
}
```

The relevant hooks to update are those that call into the payments API or the resource publish flow — search for `useSignedMutation`, `useBuyResource`, and `PublishModal` for the upload path.

### `ServiceWorkerUpdatePrompt.tsx`

No changes required to the component itself. The deferral logic belongs entirely in `pwa.ts` so that the component's `applyUpdate` call transparently waits when needed.

### Test approach

The existing `ServiceWorkerUpdatePrompt.test.tsx` mocks `registerAppServiceWorker` entirely and will not cover the new logic. Tests for the deferral behaviour belong in a new `src/lib/pwa.test.ts` file:

1. Call `markOperationStart()`, invoke the update callback, assert activation has not fired.
2. Call `markOperationEnd()`, assert activation fires.
3. Call `markOperationStart()` twice, call `markOperationEnd()` once, assert activation has not fired; call `markOperationEnd()` again, assert it fires.
4. With no active operation, invoke the update callback, assert activation is scheduled normally.

## Relationship to issue #432

Issue #432 addresses concurrent callers both invoking the update callback and expecting a single shared activation outcome. The two issues both touch `pwa.ts` and should be coordinated — implement #431's deferral guard first, then layer #432's deduplication on top to avoid a merge conflict in the same file.
