# Issue #435 — Exercise the production API proxy in Docker CI

**GitHub:** https://github.com/SynapsVault/frontend/issues/435  
**Relevant source:** `.github/workflows/ci.yml`, `nginx.conf`, `Dockerfile`, `src/lib/config.ts`

## Background

In the production image, API traffic and SPA routing are two different nginx behaviours that must not be conflated:

- `src/lib/config.ts` resolves `API_BASE` to `/api` in production builds (when `VITE_API_URL` is unset), so the browser calls same-origin paths such as `/api/resources`.
- `nginx.conf` handles those under `location /api/`: it strips the prefix with `rewrite ^/api/(.*)$ /$1 break;` and proxies to `$synaps_backend` (currently `https://backend-1bhj.vercel.app`, with `proxy_set_header Host backend-1bhj.vercel.app`). The upstream host is resolved per-request through `resolver 1.1.1.1 8.8.8.8 valid=60s`, deliberately, so static hosting can start even while the backend hostname is unresolvable.
- Everything else falls through `location / { try_files $uri $uri/ /index.html; }` — the SPA fallback.

The CI `docker` job builds the production image and smoke-tests exactly the second behaviour: `/health`, the shell at `/`, and a deep link (`/some/deep/link`) that must return the HTML shell. It never exercises the first behaviour. The `/api/` proxy path — prefix rewrite, upstream resolution, `Host` header, JSON pass-through — has no CI coverage at all, and a regression there (a stray `try_files` catch-all, a broken rewrite, a mistyped upstream) would only surface as a production outage where the SPA loads but every catalog request returns HTML.

The job also intentionally avoids the live Vercel backend: CI must not depend on external network state. The fix is a fixture backend reachable from the container, proving `/api` returns backend JSON separately from the SPA fallback.

## Acceptance criteria

Use a fixture backend to confirm `/api` returns backend JSON separately from SPA fallback.

Concretely:

- With a fixture backend wired as the image's upstream, a request through the app origin like `/api/resources` returns the fixture backend's JSON body (and `Content-Type: application/json`), proving the proxy path works end to end.
- The fixture backend observes that the `/api` prefix was stripped — it must be asked for `/resources`, not `/api/resources` — proving the rewrite.
- A deep-link request (`/some/deep/link`) still returns the HTML shell containing `<div id="root">`, proving the SPA fallback remains distinct from the proxied path.
- The checks run inside the Docker CI job without any dependency on the real backend or any external network egress.

## Current behaviour

```yaml
      - name: Serve and health-check
        run: |
          docker run -d --name web -p 8080:8080 synapsvault-frontend:ci
          ...
          curl -fsS http://localhost:8080/health
          curl -fsS http://localhost:8080/ | grep -q '<div id="root">'
          curl -fsS http://localhost:8080/some/deep/link | grep -q '<div id="root">'
```

No step touches `/api/…`. Two properties of `nginx.conf` also block a fixture backend from being used today:

1. **The upstream is hard-coded.** `set $synaps_backend https://backend-1bhj.vercel.app;` and `proxy_set_header Host backend-1bhj.vercel.app;` are baked into the file copied into the image, so a run cannot redirect `/api` at anything else.
2. **Name resolution uses public DNS.** `resolver 1.1.1.1 8.8.8.8` cannot resolve Docker-internal hostnames such as a fixture container's network alias, because variable `proxy_pass` targets are resolved through the configured resolver, not `/etc/hosts` or Docker's embedded DNS.

## What needs changing

### Step 1 — Make the upstream configurable without changing default behaviour

The `nginxinc/nginx-unprivileged` image runs `/docker-entrypoint.d/` scripts, including `envsubst` processing of templates in `/etc/nginx/templates/`. Convert the copied configuration into a template:

```dockerfile
# Dockerfile (production stage) — replace:
#   COPY nginx.conf /etc/nginx/conf.d/default.conf
# with:
COPY nginx.conf /etc/nginx/templates/default.conf.template
```

and make the three backend-specific values derive from an environment variable that defaults to today's upstream:

```nginx
resolver ${API_RESOLVER} valid=60s;          # default: 1.1.1.1 8.8.8.8
set  $synaps_backend ${API_BACKEND_ORIGIN};  # default: https://backend-1bhj.vercel.app

location /api/ {
  rewrite ^/api/(.*)$ /$1 break;
  proxy_pass $synaps_backend$uri$is_args$args;
  proxy_ssl_server_name on;
  proxy_set_header Host ${API_BACKEND_HOST};  # default: backend-1bhj.vercel.app
  ...
}
```

Note that `envsubst` needs the variables listed in the template's `NGINX_ENVSUBST_*` handling (the entrypoint substitutes `${VAR}` occurrences it finds); the image supports restricting/allowing the variable names if the default whole-environment substitution is too broad. Compose `API_BACKEND_HOST` from the origin when the fixture is plain HTTP — for a fixture upstream the `Host` header can simply be the fixture's host:port. Default values must be provided (entrypoint script or `ENV` directives) so an image run without the variables behaves exactly like today.

### Step 2 — Add a fixture backend to the Docker CI job

Run the web container and a fixture backend on a private Docker network, with the web container configured to proxy to the fixture and resolve its name via Docker's embedded DNS:

```yaml
      - name: Exercise the /api proxy against a fixture backend
        run: |
          docker network create synapsnet
          # Fixture backend: answers /resources with JSON and records the path it saw.
          docker run -d --name fixture --network synapsnet \
            node:24-alpine node -e '
            const http = require("http");
            http.createServer((req, res) => {
              if (req.url.startsWith("/resources")) {
                res.writeHead(200, { "Content-Type": "application/json",
                                    "X-Seen-Path": req.url });
                res.end(JSON.stringify([{ id: "fixture-1" }]));
                return;
              }
              res.writeHead(404, { "Content-Type": "application/json" });
              res.end("{}");
            }).listen(3000);'
          docker run -d --name web --network synapsnet -p 8080:8080 \
            -e API_BACKEND_ORIGIN=http://fixture:3000 \
            -e API_BACKEND_HOST=fixture:3000 \
            -e API_RESOLVER=127.0.0.11 \
            synapsvault-frontend:ci

          # wait for /health as the existing job already does ...

          # 1. The proxy returns fixture JSON through the app origin
          response=$(curl -fsS http://localhost:8080/api/resources)
          echo "$response" | grep -q 'fixture-1'

          # 2. The rewrite stripped the /api prefix
          seen=$(curl -fsS -D - -o /dev/null http://localhost:8080/api/resources \
                 | tr -d '\r' | awk -F': ' '/^X-Seen-Path/{print $2}')
          [ "$seen" = "/resources" ] || { echo "prefix not stripped: $seen"; exit 1; }

          # 3. SPA fallback is untouched: a deep link still returns the shell, not JSON
          curl -fsS http://localhost:8080/some/deep/link | grep -q '<div id="root">'
```

Implementation notes:

- The fixture above answers `/resources` and echoes the exact request path in a response header, which is the cheapest way to assert the rewrite server-side without a mounted file. Any equivalent fixture (a checked-in `scripts/fixture-backend.mjs`, or a static JSON container) is fine; what matters is that the assertions distinguish JSON-from-backend from HTML-from-fallback.
- `API_RESOLVER=127.0.0.11` is Docker's embedded DNS, which resolves `fixture` on the shared network — the reason Step 1 makes the resolver configurable. If the web container is kept on the default bridge with `--add-host fixture:<ip>` instead, the resolver must still resolve that name; the network + embedded DNS approach avoids the extra indirection.
- Keep the proxy timeouts (`proxy_connect_timeout 10s`, `proxy_read_timeout 20s`) as-is; a local fixture responds well within them.
- A request to an unproxied non-asset path must keep returning the shell — assertion 3 above — and a request to `/api/unknown-route` returning the fixture's JSON 404 (not the HTML shell) is a useful fourth assertion proving the two behaviours never bleed into each other.

### Step 3 — Confirm the default path still works

The templating must not change today's deployment semantics: an image built and run without `API_BACKEND_*`/`API_RESOLVER` variables resolves the real backend hostname through public DNS exactly as `nginx.conf` does now. The existing shell/health assertions in the job already cover the static side; optionally assert `curl -fsS http://localhost:8080/api/resources` fails fast (proxy 502/504 against the unreachable upstream) rather than returning HTML — that is the "proxy is separate from fallback" invariant in its failure mode.

## Related documents

| Document | Covers |
|---|---|
| `docs/issue-438-verify-production-shell-backend-outage.md` | Shell rendering when the backend is entirely absent |
| `docs/issue-436-smoke-test-production-catalog-locales.md` | Built-app catalog smoke test that consumes this proxy with fixture data |
| `docs/BACKEND_SETUP.md` | The real backend this proxy targets |
