# Issue #432 — Settle repeated requests to activate a PWA update

**GitHub:** https://github.com/SynapsVault/frontend/issues/432  
**Relevant source:** `src/lib/pwa.ts`

## Background

`registerAppServiceWorker` calls the caller-supplied `onUpdateAvailable` handler inside `onNeedRefresh`. Each time `onNeedRefresh` fires it passes a fresh `update` closure. If the browser fires `onNeedRefresh` more than once (e.g. a second service worker update arrives before the first is activated), or if multiple parts of the app independently call `registerAppServiceWorker` and both receive the callback, two separate callers can each hold a different `update` function and invoke it independently.

Each invocation of the `update` closure constructs its own `Promise` and schedules its own `requestIdleCallback` / `setTimeout`. Both fire `updateSW(true)` independently. The second call races against the first: the page may reload twice, the second `updateSW(true)` call may throw because the worker is already activating, or one promise resolves while the other rejects — leaving callers with inconsistent settled states.

## Acceptance criteria

Call the update callback twice and verify both callers settle with a single activation outcome.

Concretely:

- When two callers both invoke the same `update` function (or two successive `update` functions produced by repeated `onNeedRefresh` firings), only one `updateSW(true)` call is made.
- Both callers' promises resolve (or both reject) with the same outcome.
- The page reloads exactly once.

## Current behaviour

Inside `pwa.ts`, `onNeedRefresh` creates a new closure on every call with no shared state between invocations:

```ts
onNeedRefresh() {
  onUpdateAvailable(
    () =>
      new Promise<void>((resolve, reject) => {
        cancelScheduledActivation();
        const activate = () => {
          // ...
          Promise.resolve()
            .then(() => updateSW(true))
            .then(() => resolve())
            .catch((err) => reject(err));
        };
        // schedule activate via requestIdleCallback / setTimeout
      }),
  );
},
```

Each `update` call that reaches `activate()` calls `updateSW(true)` independently. `cancelScheduledActivation()` only cancels the *idle/timeout handle from the same closure* — it has no visibility into handles held by other closures.

## What needs changing

### Deduplication via a shared in-flight promise

Introduce a module-level (or closure-level) variable that holds the in-flight activation promise once the first caller triggers it. Subsequent callers attach to the same promise rather than starting a new one:

```ts
let activationPromise: Promise<void> | null = null;

const activate = (): Promise<void> => {
  if (activationPromise) return activationPromise;
  activationPromise = Promise.resolve()
    .then(() => updateSW(true))
    .finally(() => {
      activationPromise = null;
    });
  return activationPromise;
};
```

The `update` closure returned to the caller becomes:

```ts
() => new Promise<void>((resolve, reject) => {
  cancelScheduledActivation();
  const run = () => activate().then(resolve).catch(reject);
  if ("requestIdleCallback" in window) {
    idleHandle = window.requestIdleCallback(run, { timeout: 30_000 });
  } else {
    timeoutHandle = globalThis.setTimeout(run, 1_000);
  }
})
```

With this change, if `run` is called by two concurrent idle callbacks, the second call returns `activationPromise` (which is already in flight) and both original promises resolve together.

### Handling repeated `onNeedRefresh` firings

If `onNeedRefresh` fires a second time before the first activation completes, `cancelScheduledActivation` correctly cancels the first scheduled idle callback before the new one is set up. The shared `activationPromise` guard additionally ensures that if the first activation *has already started* (idle callback fired), the second `updateSW(true)` call is suppressed.

### `cancelScheduledActivation` scope

`cancelScheduledActivation` is currently defined inside `registerAppServiceWorker` and therefore scoped to one registration. If the app calls `registerAppServiceWorker` more than once, each call has its own cancel scope. The deduplication via `activationPromise` should live at the same scope as `updateSW` — inside `registerAppServiceWorker` but outside the `onNeedRefresh` closure — so it covers all `update` closures produced by that registration.

## Test approach

Add cases to `src/lib/pwa.test.ts` (or alongside the existing `ServiceWorkerUpdatePrompt.test.tsx` mock boundary):

1. **Two concurrent callers, one activation:** call the `update` function twice without awaiting the first; assert `updateSW` was called exactly once and both returned promises resolve.
2. **Second caller after activation starts:** call `update`, let the idle callback fire (advance fake timers), call `update` again before the promise settles; assert `updateSW` still called once.
3. **Sequential activations:** let the first activation settle, then trigger a second `onNeedRefresh`; assert `updateSW` is called a second time for the genuinely new update.

The existing `ServiceWorkerUpdatePrompt.test.tsx` test "prevents duplicate clicks" covers the UI layer (the button is disabled while `activating` is true) but does not test the `pwa.ts` deduplication directly. Both layers of protection are valid and complementary.

## Relationship to issue #431

Issue #431 adds a busy-state guard that may queue activation. Issue #432's shared `activationPromise` should be checked *after* the busy guard resolves — the activation path is: busy guard clears → idle callback fires → `activate()` → shared promise. Implement #431 first so the two changes compose cleanly.
