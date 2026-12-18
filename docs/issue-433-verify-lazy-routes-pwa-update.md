# Issue #433 — Verify lazy routes after a production PWA update

**GitHub:** https://github.com/SynapsVault/frontend/issues/433  
**Relevant source:** `src/lib/pwa.ts`, `src/components/ServiceWorkerUpdatePrompt.tsx`, `src/App.tsx`, `vite.config.ts`, `nginx.conf`

## Background

The app is an installable PWA whose deploy rollout is deliberately conservative:

- `vite-plugin-pwa` is configured with `registerType: "prompt"`, `skipWaiting: false` and `clientsClaim: false`, so a new service worker **waits** instead of taking over the live session (`vite.config.ts`, `workbox` block).
- `src/lib/pwa.ts` wraps `registerSW({ immediate: false })`. When the plugin reports `onNeedRefresh`, the handler stores an activation callback instead of reloading immediately; when the user accepts it, activation is deferred to `requestIdleCallback` (30 s timeout, 1 s `setTimeout` fallback) and only then calls `updateSW(true)`, which activates the waiting worker and reloads the page.
- `ServiceWorkerUpdatePrompt.tsx` renders the localized prompt (`pwa.ready` / `pwa.update`) that triggers that callback.
- `nginx.conf` sends `Cache-Control: no-cache` for `sw.js` and `index.html` but `public, immutable` for `/assets/`, so a deploy is discovered through the worker file while hashed chunks stay forever-cacheable.

What is not covered anywhere is the step after activation: proving that the **new shell plus every lazy route loads cleanly from the new build**. `src/App.tsx` lazy-loads most heavy screens — `Leaderboard`, `PurchasesDashboard`, `AgentStatusPage`, `CreatorDashboard`, `AnalyticsDashboard` — and every modal (`BuyModal`, `PublishModal`, `RegisterModal`, `EditPriceModal`, `TransferOwnershipModal`, `ResourcePreviewModal`). Each is a separate hashed chunk fetched on demand. A stale precache entry, a worker that keeps serving the old `index.html`, or an outdated runtime cache referencing removed chunk files would surface only when a user navigates to one of those tabs — long after the deploy looked healthy.

Workbox mitigations exist (`cleanupOutdatedCaches: true`; `navigateFallbackDenylist` keeps `/api`, `/resources`, etc. out of the shell fallback), but nothing verifies them against two real consecutive builds.

## Acceptance criteria

Serve two builds, accept the update, and verify the new shell and lazy routes load.

Concretely:

- A browser first loads build A and registers its service worker.
- After build B is deployed to the same origin, reloading the page surfaces the update prompt, and accepting it activates build B's worker and reloads into build B's shell.
- After the update, navigating through the lazy tabs (`Leaderboard`, `Purchases`, `Agent`, plus the gated creator tabs when authenticated) loads build B's chunks without a `Failed to fetch dynamically imported module` error or a stale-content tab.
- The workbox precache for build A is cleaned up, and the cached catalog runtime cache (`synapsvault-catalog`) does not serve build A's API responses after activation.

## Current behaviour

- Registration and prompt wiring work and are unit-tested (`src/lib/pwa.ts`), but no test or CI job loads two production builds in sequence in a real browser with a real service worker.
- The `docker` CI job (`ci.yml`) curls `/health`, `/` and a deep link — it never registers a service worker, never triggers `onNeedRefresh`, and never clicks through lazy routes.
- Nothing asserts that a browser holding build A's worker ends up executing build B's entry chunk and build B's lazy chunks after the user accepts the prompt.

The risky interplay is:

1. Build A's `index.html` references entry chunk `index-OLDHASH.js`.
2. Build B deploys; `sw.js` (no-cache) now describes build B's precache, including `index-NEWHASH.js`.
3. The waiting worker must activate and the reload must serve build B's HTML referencing `index-NEWHASH.js`.
4. Every `lazy(() => import("./components/..."))` must then resolve to build B's chunk URLs. If anything in that chain serves stale HTML or a stale precache, the tab crashes into the section-level `ErrorBoundary` (`src/App.tsx` wraps tab content in `<ErrorBoundary key={tab} variant="section">`).

## What needs changing

### Step 1 — Produce two distinguishable builds

Give the two builds an observable marker that survives minification, e.g. temporarily edit a translation value used by a lazy screen (`src/i18n/locales/en.json` → `app.tab_leaderboard`) or the hero eyebrow in `src/App.tsx`.

```sh
npm run build          # build A → dist/
cp -r dist dist-a
# apply the marker change
npm run build          # build B → dist/
cp -r dist dist-b
```

### Step 2 — Serve both builds on one origin

The origin must be able to serve build A's assets while the worker from build A is controlling the page, and then hand out build B's `sw.js` and `index.html`. Merge the two build outputs so all hashed chunks of both builds remain reachable, then flip the shell files:

```sh
mkdir serve
cp -r dist-a/assets serve/assets     # build A chunks stay fetchable
cp -r dist-b/assets serve/assets     # build B chunks (new hashes, no clash)
cp dist-b/index.html dist-b/sw.js dist-b/manifest.webmanifest serve/
# keep build A's icon/manifest reachable as well
cp dist-a/manifest.webmanifest serve/manifest-a.webmanifest 2>/dev/null || true
```

Serve the folder on HTTP (service workers require `localhost`, which is fine) — `npx serve -l 4173 serve` or a small static server. Ensure `sw.js` and `index.html` are served without long cache headers; the production `nginx.conf` semantics (`no-cache` for `sw.js`/`index.html`, immutable `/assets/`) are the model to imitate.

### Step 3 — Drive the update in a browser

1. Open `http://localhost:4173/`, wait for the catalog (or the error banner if no backend is present — the shell still registers the worker).
2. In DevTools → Application → Service Workers, confirm a worker is active and the prompt appears only after replacing `serve/` shell files with build B's and reloading the page.
3. Click the update button in the prompt (`ServiceWorkerUpdatePrompt`). The page reloads via `updateSW(true)`.
4. Confirm the running shell is build B: the marker string is visible, and the loaded entry script URL in the Network panel carries build B's hash.
5. Navigate every lazy tab via the sidebar or number-key shortcuts (`2`–`6`): Leaderboard, Purchases, Agent, and (after wallet sign-in on a configured environment) Dashboard and Analytics. Open at least one modal path (a resource preview from the catalog) to exercise the lazy modal chunks. Each tab must render build B's chunk URL with no console errors and no section error boundary content.
6. In DevTools → Application → Cache Storage, confirm the build A precache was removed (`cleanupOutdatedCaches`) and `synapsvault-catalog` entries, if any, are refreshed on next catalog fetch (NetworkFirst handler).

### Step 4 — Automate the check (optional but recommended)

The manual procedure above is the minimum for the issue's acceptance criteria. To keep it regression-proof, encode it as a Playwright script along the lines of the headless-browser approach documented in `docs/issue-438-verify-production-shell-backend-outage.md`: two build directories, a static server whose shell files can be swapped mid-test (`page.route` interception or swapping files on disk), then

```ts
await page.goto('http://localhost:4173/');
// wait for registration; swap shell files to build B; reload
await page.reload();
await page.click('text=Update');            // ServiceWorkerUpdatePrompt button
await page.waitForFunction(() => document.querySelector('#root')?.textContent.includes(BUILD_B_MARKER));
for (const tab of ['Leaderboard', 'Purchases', 'Agent']) { /* click tab, assert no error boundary */ }
```

The script fails on any `Failed to fetch dynamically imported module` console error, which is precisely the lazy-route regression this issue exists to catch.

### Notes on why activation is deferred

`src/lib/pwa.ts` schedules `updateSW(true)` during idle time so a waiting worker never reloads the app mid-purchase or mid-form. When automating, allow for the up-to-30 s idle timeout before asserting the reload happened — or assert on the `activating` prompt state (`pwa.updating`) first, then on the reloaded shell.

## Related documents

| Document | Covers |
|---|---|
| `docs/issue-438-verify-production-shell-backend-outage.md` | Headless-browser verification pattern for the production shell |
| `docs/issue-436-smoke-test-production-catalog-locales.md` | Built-app navigation smoke test with fixture data |
| `docs/tooling-bundle-analyzer.md` | Inspecting which components land in which lazy chunks |
