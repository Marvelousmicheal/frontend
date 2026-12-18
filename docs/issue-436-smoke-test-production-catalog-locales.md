# Issue #436 — Smoke-test the production catalog in both supported locales

**GitHub:** https://github.com/SynapsVault/frontend/issues/436  
**Relevant source:** `.github/workflows/ci.yml`, `src/App.tsx`, `src/i18n/config.ts`, `src/api/resources.ts`

## Background

The marketplace is a tabbed SPA. The catalog tab renders on first paint; the other screens — Leaderboard, Purchases, Agent, and the creator-gated Dashboard and Analytics — are lazy-loaded chunks rendered inside per-tab `<Suspense>` and section-level `ErrorBoundary` wrappers in `src/App.tsx`. The UI is localized in exactly two languages, `en` and `es` (`SUPPORTED_LANGUAGES` in `src/i18n/config.ts`):

- Initial language resolves from `localStorage["synapsvault-lang"]`, then `navigator.language`, then `"en"`.
- Switching happens through the sidebar's EN/ES button or the `L` keyboard shortcut, which calls `loadLocale` (adding the `es` bundle when needed) and `i18n.changeLanguage`, then updates `<html lang>` and persists the choice — the effects covered in `docs/testing-language-effects.md`.
- Catalog data comes from `GET /api/resources` in production (the nginx proxy exercised by issue #435), and rows are validated client-side by `isUsableCatalogRow` in `src/api/resources.ts`, which requires the `CATALOG_ROW_STRING_FIELDS` plus a boolean `listed`.

CI verifies none of this against the built app. The unit suite runs against source under jsdom; the `build` job checks bundle budgets; the `docker` job curls HTML. No job ever boots the production bundle in a browser, renders the catalog from fixture data, walks the lazy tabs, or checks that the localized controls actually change language. Regressions that only exist in the built artifact — a broken lazy chunk, a locale bundle the build dropped, a fixture-shaped catalog row the validator rejects — currently have no safety net.

## Acceptance criteria

Verify basic marketplace navigation and localized controls in a built app with fixture data.

Concretely:

- The production build (or the production Docker image) is served and loaded in a real browser as part of CI.
- With a fixture backend supplying catalog data, the catalog tab renders fixture resource cards (titles from the fixture), not skeletons or an error banner.
- Basic marketplace navigation works in the built app: switching between the catalog and the lazy marketplace tabs (Leaderboard, Purchases, Agent) loads and renders each screen without falling into the section error boundary.
- Localized controls are verified in **both** supported locales: switching `en → es → en` changes the visible labels (nav items, sort control, hero) and updates `<html lang>`; booting a fresh session with the stored-language key set to `es` renders the Spanish UI from the start.
- The smoke test uses fixture data only — no dependency on the live backend, Stellar network, or a wallet.

## Current behaviour

The `docker` job stops at HTML assertions:

```yaml
curl -fsS http://localhost:8080/ | grep -q '<div id="root">'
curl -fsS http://localhost:8080/some/deep/link | grep -q '<div id="root">'
```

The catalog itself only renders after JavaScript boots and `/api/resources` resolves, so these assertions cannot see it. On the fixture-data side, two constraints shape the design:

1. **Row shape.** A fixture `/resources` response only renders cards if every row passes `isUsableCatalogRow`: strings for `id`, `title`, `price`, `resourceType`, `walletAddress`, `verificationStatus`, `onchainStatus`, `accessUrl`, and boolean `listed`. A minimal fixture row is therefore:

   ```json
   [{
     "id": "fixture-1",
     "title": "Fixture resource",
     "price": "1.5",
     "resourceType": "link",
     "walletAddress": "GFIXTUREADDRESSFIXTUREADDRESSFIXTUREADDRESSFIXTU",
     "verificationStatus": "verified",
     "onchainStatus": "registered",
     "listed": true,
     "accessUrl": "https://example.com"
   }]
   ```

2. **Same-origin API.** In the image, `API_BASE` is `/api`, and the CSP in `nginx.conf` allows `connect-src 'self'` plus Stellar/Sentry hosts only. The fixture must therefore be reachable same-origin — through the nginx `/api` proxy wired to a fixture upstream, exactly as documented for issue #435 (`docs/issue-435-docker-ci-api-proxy-fixture-backend.md`). Serving the browser `/api/resources` from that fixture satisfies the CSP without modifying it.

The lazy tabs need their own fixture endpoints if the smoke test asserts rendered content rather than merely absence of crash: Leaderboard calls `GET /publishers/leaderboard` and the sidebar calls `GET /registry/status` (`{ "resourceCount": N }`). The Agent tab calls the agent status route. Minimal JSON fixtures for these endpoints keep the tabs meaningful; their absence merely exercises error paths, which issue #438's outage verification already covers.

## What needs changing

### Step 1 — Serve the built app with fixture data

Either build the Docker image as the `docker` job already does and configure the `/api` proxy to a fixture backend (see issue #435's steps for making the upstream configurable), or serve `dist/` directly with a tiny proxy that maps `/api/*` to the fixture. The browser-visible origin must expose:

- `/` — the built shell
- `/api/resources` — fixture catalog rows (shape above)
- `/api/registry/status` — `{ "resourceCount": 2 }`
- `/api/publishers/leaderboard` — fixture entries (optional, for the Leaderboard tab)

### Step 2 — Headless browser smoke test

Add a step to the `docker` job (or a sibling job that consumes the uploaded `dist` artifact) following the Playwright pattern already documented in `docs/issue-438-verify-production-shell-backend-outage.md`:

```ts
const { chromium } = require('playwright');

(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage();

  // ── Catalog renders fixture data ──────────────────────────────────────
  await page.goto('http://localhost:8080/', { waitUntil: 'networkidle' });
  await page.waitForSelector('text=Fixture resource');          // fixture row rendered
  const rootHtml = await page.$eval('#root', (el) => el.innerHTML);
  if (rootHtml.includes('synapse-resource-grid') === false) throw new Error('catalog grid missing');

  // ── Basic marketplace navigation incl. lazy chunks ────────────────────
  for (const label of ['Leaderboard', 'Purchases', 'Agent']) {
    await page.click(`aside button:has-text("${label}")`);
    await page.waitForSelector('main');                         // tab content swapped in
    // The section error boundary must not replace the tab
    if (await page.$('main [class*="error"], main text=/something went wrong/i'))
      throw new Error(`tab failed: ${label}`);
  }
  await page.click('aside button:has-text("Catalog")');

  // ── Localized controls: toggle en → es ─────────────────────────────────
  const enTitle = await page.textContent('.synapse-topbar__title');
  await page.keyboard.press('l');                                // language shortcut
  await page.waitForFunction(() => document.documentElement.lang === 'es');
  const esTitle = await page.textContent('.synapse-topbar__title');
  if (enTitle === esTitle) throw new Error('labels did not change after switching to Spanish');
  // The sort control and nav items localize too; assert at least one es.json string:
  // e.g. the sidebar brand or `catalog.sort_label` aria-label differs from English.

  // ── Localized controls: fresh boot in Spanish ─────────────────────────
  const page2 = await browser.newPage();
  await page2.addInitScript(() =>
    localStorage.setItem('synapsvault-lang', 'es'));
  await page2.goto('http://localhost:8080/', { waitUntil: 'networkidle' });
  if (await page2.$eval('html', (el) => el.lang) !== 'es')
    throw new Error('boot-time Spanish not applied');
  // Spanish labels and the fixture catalog must render identically from cold start.

  await browser.close();
})();
```

Adjust selectors to the shipped markup (`synapse-nav-item`, `synapse-topbar__title`, the EN/ES `synapse-icon-btn--text` button) — the assertion targets are: fixture card title visible, each lazy tab swaps content without an error boundary, page labels differ between locales, `<html lang>` tracks the active locale both when toggled (`l` shortcut or the EN/ES button) and when restored from storage at boot.

### Step 3 — Keep the test hermetic

- Do not connect a wallet or exercise Stellar endpoints; the CSP allows them but the smoke test's contract is navigation + localization only.
- Locale assertions should compare concrete localized strings (for instance the catalog sort options, whose keys live in `SORT_OPTIONS` → `catalog.sort_*`) rather than generic "text changed" checks, so a locale bundle that silently falls back to English (i18next `fallbackLng: "en"`) fails the test. This is also the runtime complement of the key-parity CI check from issue #434.
- Reuse the fixture backend and proxy wiring from issue #435 rather than standing up a second mechanism; one fixture upstream can serve both issues' assertions in the same job.

## Related documents

| Document | Covers |
|---|---|
| `docs/issue-435-docker-ci-api-proxy-fixture-backend.md` | Fixture-backend wiring for same-origin `/api` in Docker CI |
| `docs/issue-438-verify-production-shell-backend-outage.md` | Headless-browser verification pattern; outage-path behaviour |
| `docs/issue-433-verify-lazy-routes-pwa-update.md` | Lazy-route loading across a PWA update |
| `docs/testing-language-effects.md` | Unit-level tests for language side effects and storage |
