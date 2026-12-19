/**
 * Realistic API response body fixtures used to verify that invalid payloads,
 * unexpected shapes, and gateway outages are classified into distinct error
 * kinds so the UI can surface the right recovery guidance for each.
 *
 * Keep these bodies representative of what real infrastructure actually sends —
 * the value is in exercising the classifiers against plausible inputs, not
 * synthetic ones.
 */

// ---------------------------------------------------------------------------
// Invalid JSON
// ---------------------------------------------------------------------------

/**
 * A truncated body — for example from a connection that dropped mid-stream.
 * `JSON.parse` throws a SyntaxError; the classifier must map this to
 * `kind: "misconfigured"` (the server responded but the body is unusable).
 */
export const FIXTURE_TRUNCATED_JSON = '{"resources":[{"id":"1","title":"Atlas","price"';

/**
 * A plain-text body returned by some hosting providers when their edge layer
 * encounters an internal error before the application processes the request.
 * Not valid JSON — `JSON.parse` throws.
 */
export const FIXTURE_PLAIN_TEXT_BODY = "Internal Server Error\nRequest ID: req_7f3a9c";

// ---------------------------------------------------------------------------
// Unexpected shapes (valid JSON, wrong structure)
// ---------------------------------------------------------------------------

/**
 * A wrapped envelope response — valid JSON, but the caller expects a bare
 * array. The `isArray` validator rejects it, mapping to `kind: "misconfigured"`
 * so the UI suggests checking `VITE_API_URL` rather than retrying the network.
 */
export const FIXTURE_WRAPPED_ENVELOPE = JSON.stringify({
  data: [{ id: "1", title: "Atlas" }],
  meta: { total: 1, page: 1 },
});

/**
 * A health-check response accidentally returned on the resources endpoint —
 * valid JSON, completely wrong shape.
 */
export const FIXTURE_HEALTH_CHECK_BODY = JSON.stringify({ status: "ok", uptime: 99.9 });

/**
 * An authentication error from a misconfigured proxy — valid JSON but neither
 * a resource array nor a recognisable error envelope.
 */
export const FIXTURE_PROXY_AUTH_ERROR = JSON.stringify({
  code: "UNAUTHENTICATED",
  message: "API key required",
  docs: "https://docs.example.com/auth",
});

// ---------------------------------------------------------------------------
// Gateway outages (infrastructure layer, not the application)
// ---------------------------------------------------------------------------

/**
 * A realistic nginx 502 HTML error page. Sent with status 502 by a reverse
 * proxy when the upstream application server is unreachable.
 */
export const FIXTURE_NGINX_502_HTML = `<!DOCTYPE html>
<html>
<head><title>502 Bad Gateway</title></head>
<body>
<center><h1>502 Bad Gateway</h1></center>
<center>nginx/1.25.3</center>
</body>
</html>`;

/**
 * A JSON error body from an AWS Application Load Balancer 503. The classifier
 * must treat this as `kind: "unreachable"` based on the status code alone,
 * regardless of body shape.
 */
export const FIXTURE_ALB_503_JSON = JSON.stringify({
  message: "Service Unavailable",
  requestId: "1a2b3c4d-5e6f-7890-abcd-ef1234567890",
});

/**
 * A Cloudflare 504 Gateway Timeout page, as returned when the edge cache
 * cannot reach the origin within its timeout window.
 */
export const FIXTURE_CLOUDFLARE_504_HTML = `<!DOCTYPE html>
<html>
<head><title>504 Gateway Timeout | Cloudflare</title></head>
<body>
<div id="cf-wrapper">
  <h1>Gateway Timeout</h1>
  <p>Error 504 · Ray ID: 7f3a9c8b2d1e4f5a</p>
</div>
</body>
</html>`;

// ---------------------------------------------------------------------------
// Analytics payloads at USDC precision (issue #413)
// ---------------------------------------------------------------------------

/**
 * A realistic analytics response whose creator earnings are expressed at the
 * supported USDC precision (up to 7 decimal places, i.e. 0.0000001 USDC).
 *
 * The values are chosen so that naive floating-point arithmetic drifts:
 * summing them in a different order, or computing shares with binary floats,
 * produces totals and percentages that disagree with the exact decimal sums.
 * Tests should verify that sorting, totals, and shares all agree.
 */
export const FIXTURE_ANALYTICS_USDC_PRECISION = JSON.stringify({
  period: "2024-06",
  currency: "USDC",
  creators: [
    { id: "creator-1", name: "Atlas", earnings: "1234.5678901" },
    { id: "creator-2", name: "Borealis", earnings: "0.0000001" },
    { id: "creator-3", name: "Cascade", earnings: "9876.5432109" },
    { id: "creator-4", name: "Delta", earnings: "0.1000000" },
    { id: "creator-5", name: "Echo", earnings: "42.0000007" },
  ],
  totalEarnings: "11153.2111018",
});

/**
 * A minimal two-creator analytics payload at USDC precision where the shares
 * are exact halves, used to assert that share percentages sum to 100% without
 * floating-point residue.
 */
export const FIXTURE_ANALYTICS_USDC_EQUAL_SHARES = JSON.stringify({
  period: "2024-07",
  currency: "USDC",
  creators: [
    { id: "creator-a", name: "Alpha", earnings: "0.0000001" },
    { id: "creator-b", name: "Beta", earnings: "0.0000001" },
  ],
  totalEarnings: "0.0000002",
});
