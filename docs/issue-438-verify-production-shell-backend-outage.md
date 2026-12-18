# Issue #438 — Verify the production shell during a backend outage

**GitHub:** https://github.com/SynapsVault/frontend/issues/438  
**Relevant source:** `.github/workflows/ci.yml`

## Background

The CI `docker` job builds the production nginx image and confirms that routing works — it checks `/health`, the index shell (`/`), and SPA deep-link fallback (`/some/deep/link`). All three checks run against the container alone, with no backend present, which is exactly the right model for verifying the app shell. However the job does not exercise the UI's own behaviour when it cannot reach the backend: it only confirms the HTML shell is served, not that the React application renders and communicates the outage to the user.

The frontend handles unreachable backends in `src/api/http.ts` via `ApiError` with `kind: "unreachable"`. Components that load backend data surface this through `ErrorBanner` with a retry button. The question the issue raises is whether that full path — from container boot through React mount through failed API call through rendered retry UI — works correctly when the backend fixture used in the smoke test returns errors or is simply absent.

## Acceptance criteria

Serve the app with an unavailable fixture backend and confirm that routing renders correctly and the application shows retry feedback rather than a blank screen or an unhandled crash.

Concretely:

- The containerized app shell loads (HTTP 200, `<div id="root">` present) even when no backend is reachable.
- After JavaScript boots, the UI renders a recognizable error state (retry message or `ErrorBanner`) rather than a white screen.
- SPA deep-link fallback continues to work: a request to any non-asset path still returns the app shell.
- No unhandled promise rejections or React `ErrorBoundary` triggers appear in the browser console from an `unreachable` API error alone.

## Current behaviour

The existing `docker` smoke test in `ci.yml` checks the app shell with `curl`:

```yaml
curl -fsS http://localhost:8080/health
curl -fsS http://localhost:8080/ | grep -q '<div id="root">'
curl -fsS http://localhost:8080/some/deep/link | grep -q '<div id="root">'
```

These assertions pass because nginx serves the static shell regardless of backend status. The test does not start a backend, does not instrument browser-level rendering, and does not assert that the UI's retry path is reachable.

The app's error handling pipeline is:

1. `networkFetch` in `src/api/http.ts` catches fetch failures (network down, CORS, gateway timeout) and throws `ApiError { kind: "unreachable" }`.
2. `useAsync` in `src/hooks/useAsync.ts` catches the rejection and sets `status: "error"`.
3. Each data-fetching component (`AgentStatusPage`, `CatalogSearch`, `CreatorDashboard`, etc.) renders `<ErrorBanner>` with a retry button when `status === "error"`.
4. `ErrorBoundary` in `src/components/ErrorBoundary.tsx` is the final safety net for unexpected synchronous throws.

The Docker job does not touch any of steps 2–4 — it only confirms step 1's upstream (nginx serving the shell).

## What needs changing

### Approach: fixture backend returning 503

Add a step to the `docker` job that launches a minimal fixture server on the container's upstream port (default: `3000`, or whichever the nginx proxy targets), then curls through the app shell to confirm the React app does not crash when the backend responds with HTTP 503 (or refuses connections entirely).

A one-liner netcat listener returning a plain 503 is sufficient as a fixture:

```yaml
- name: Start fixture backend (always 503)
  run: |
    while true; do
      echo -e "HTTP/1.1 503 Service Unavailable\r\nContent-Length: 0\r\nConnection: close\r\n\r\n" \
        | nc -l -p 3000 -q 1 || true
    done &
```

Then re-run the existing shell checks and add a check that the app shell still loads cleanly:

```yaml
- name: Verify shell loads under backend outage
  run: |
    curl -fsS http://localhost:8080/ | grep -q '<div id="root">'
    curl -fsS http://localhost:8080/some/deep/link | grep -q '<div id="root">'
```

These assertions already pass on the HTML level (nginx serves the static shell unconditionally). Their value here is confirming they still pass when the upstream is explicitly unhealthy.

### Deeper verification: headless browser

For asserting that the React app renders retry feedback rather than a white screen, a headless browser step is more appropriate than curl. The existing CI environment includes Node and npm, so a small Playwright or Puppeteer script can be added:

```yaml
- name: Verify UI renders retry feedback under backend outage
  run: |
    npx --yes playwright install chromium --with-deps
    node - <<'EOF'
    const { chromium } = require('playwright');
    (async () => {
      const browser = await chromium.launch();
      const page = await browser.newPage();
      await page.goto('http://localhost:8080/', { waitUntil: 'networkidle' });
      // The app must not show a blank #root — some rendered content is required.
      const root = await page.$('#root');
      const html = await root.innerHTML();
      if (!html.trim()) { console.error('Root is empty — white screen'); process.exit(1); }
      // A retry button or error banner must be present (catalog fetch will 503).
      const retryBtn = await page.$('[data-testid="error-retry"], button:has-text("Try again"), button:has-text("Retry")');
      if (!retryBtn) { console.error('No retry UI found under backend outage'); process.exit(1); }
      await browser.close();
    })();
    EOF
```

If adding Playwright as a CI dependency is undesirable, a lighter option is to run Vitest's browser mode (already in the stack via `@vitest/browser`) with a test that mounts the app against a mock service worker returning 503 responses.

### Annotation on the error path

The retry UI that must appear is `ErrorBanner` in `src/components/ErrorBanner.tsx`. The catalog tab is the first to load on mount (`useCatalog` → `fetchCatalog`). When the backend returns 503, `networkFetch` maps the status to `unreachable`, `useAsync` reaches `status: "error"`, and `CatalogSearch` renders `<ErrorBanner>`. This is the component the headless check should look for.

If the backend is fully unreachable (connection refused rather than 503), `networkFetch` catches the network-level error directly and throws the same `unreachable` ApiError. Both paths produce the same UI, so the fixture backend can use either approach.

### No application code changes expected

This issue is a testing and CI verification task. The error-handling path in the application code is already in place. No changes to `src/` are required unless the headless check reveals a real rendering failure, in which case the specific broken component should be fixed on its own.
