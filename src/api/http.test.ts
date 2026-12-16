import { describe, it, expect, vi, afterEach } from "vitest";
import { ApiError, getJson, isArray, hasKeys, authHeaders, setTokenProvider, readJson, parseRetryAfter, REQUEST_TIMEOUT_MS } from "./http.js";
import {
  FIXTURE_TRUNCATED_JSON,
  FIXTURE_PLAIN_TEXT_BODY,
  FIXTURE_WRAPPED_ENVELOPE,
  FIXTURE_HEALTH_CHECK_BODY,
  FIXTURE_PROXY_AUTH_ERROR,
  FIXTURE_NGINX_502_HTML,
  FIXTURE_ALB_503_JSON,
  FIXTURE_CLOUDFLARE_504_HTML,
} from "../test/apiFixtures.js";

function respond(body: string, status = 200, type = "application/json") {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(body, { status, headers: { "content-type": type } })));
}
afterEach(() => { vi.unstubAllGlobals(); setTokenProvider(null); });
describe("API responses", () => {
  it("reads and validates JSON", async () => {
    respond('[{"id":"1"}]');
    await expect(getJson("/resources", "Failed", undefined, isArray)).resolves.toEqual([{ id: "1" }]);
  });
  it("uses the runtime session token", async () => {
    setTokenProvider(() => "session-token"); respond('[]');
    await getJson("/resources", "Failed");
    expect(new Headers(vi.mocked(fetch).mock.calls[0][1]?.headers).get("Authorization")).toBe("Bearer session-token");
  });
  it("sends no credentials on public reads", async () => {
    respond('[]'); await getJson("/resources", "Failed");
    expect(new Headers(vi.mocked(fetch).mock.calls[0][1]?.headers).has("Authorization")).toBe(false);
  });
  it("classifies HTML fallback as configuration failure", async () => {
    respond('<html></html>', 200, 'text/html');
    await expect(getJson("/resources", "Failed")).rejects.toMatchObject({ kind: "misconfigured" });
  });
  it.each([502,503,504])("classifies gateway %i as unreachable", async (status) => {
    respond('{}', status);
    await expect(getJson("/resources", "Failed")).rejects.toMatchObject({ kind: "unreachable", status });
  });
  it("preserves backend validation messages", async () => {
    respond('{"error":"Invalid price"}', 400);
    await expect(getJson("/resources", "Failed")).rejects.toThrow("Invalid price");
  });
  it("classifies network failures", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("Failed to fetch")));
    await expect(getJson("/resources", "Failed")).rejects.toBeInstanceOf(ApiError);
  });
  it("preserves caller cancellation", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new DOMException("Aborted", "AbortError")));
    await expect(getJson("/resources", "Failed")).rejects.toMatchObject({ name: "AbortError" });
  });
  it("preserves caller cancellation that carries a custom reason", async () => {
    // A spec-compliant fetch rejects with the caller's reason, which need not be
    // an AbortError. It must surface unchanged instead of becoming "unreachable".
    const controller = new AbortController();
    const reason = new Error("caller navigated away");
    vi.stubGlobal(
      "fetch",
      vi.fn((_url: string, init?: RequestInit) => {
        const signal = init?.signal;
        return new Promise<Response>((_resolve, reject) => {
          signal?.addEventListener("abort", () => reject(signal?.reason));
        });
      }),
    );

    const pending = getJson("/resources", "Failed", { signal: controller.signal });
    controller.abort(reason);

    await expect(pending).rejects.toBe(reason);
    await expect(pending).rejects.not.toBeInstanceOf(ApiError);
  });
  it("ends with retry guidance and releases the stream when the body stalls", async () => {
    // The server sends headers, then never delivers a body chunk.
    vi.useFakeTimers();
    try {
      let released = false;
      const stalled = new ReadableStream<Uint8Array>({
        cancel() {
          released = true;
        },
      });
      vi.stubGlobal(
        "fetch",
        vi.fn().mockResolvedValue(
          new Response(stalled, { status: 200, headers: { "content-type": "application/json" } }),
        ),
      );

      const pending = getJson("/resources", "Failed");
      const settled = expect(pending).rejects.toMatchObject({
        kind: "unreachable",
        message: expect.stringMatching(/try again|backend is running/i),
      });

      await vi.advanceTimersByTimeAsync(0); // let the body read start
      await vi.advanceTimersByTimeAsync(REQUEST_TIMEOUT_MS); // deadline elapses
      await settled;

      expect(released).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });
  it("returns no retry timing when the header is absent", async () => {
    respond("{}", 429);
    await expect(getJson("/resources", "Failed")).rejects.toMatchObject({ status: 429, retryAfterMs: undefined });
  });
  it("reads delta-seconds Retry-After into the error", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(
      new Response("{}", { status: 429, headers: { "content-type": "application/json", "retry-after": "42" } }),
    ));
    await expect(getJson("/resources", "Failed")).rejects.toMatchObject({ kind: "http", status: 429, retryAfterMs: 42_000 });
  });
  it("reads a date Retry-After relative to now", async () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date("2026-01-01T00:00:00Z"));
      vi.stubGlobal("fetch", vi.fn().mockResolvedValue(
        new Response("{}", {
          status: 429,
          headers: { "content-type": "application/json", "retry-after": "Thu, 01 Jan 2026 00:01:30 GMT" },
        }),
      ));
      await expect(getJson("/resources", "Failed")).rejects.toMatchObject({ status: 429, retryAfterMs: 90_000 });
    } finally {
      vi.useRealTimers();
    }
  });
  it("parseRetryAfter accepts both formats and rejects anything else", () => {
    expect(parseRetryAfter("120")).toBe(120_000);
    expect(parseRetryAfter(" 15 ")).toBe(15_000);
    expect(parseRetryAfter("Wed, 21 Oct 2015 07:28:00 GMT", Date.parse("Wed, 21 Oct 2015 07:27:00 GMT"))).toBe(60_000);
    expect(parseRetryAfter(null)).toBeNull();
    expect(parseRetryAfter("")).toBeNull();
    expect(parseRetryAfter("soon")).toBeNull();
  });
  it("rejects unexpected response shapes", async () => {
    respond('{}');
    await expect(getJson("/agent/status", "Failed", undefined, hasKeys("agent"))).rejects.toMatchObject({ kind: "misconfigured" });
  });
  it("does not generate client HMAC headers", () => { expect(authHeaders("key")).toEqual({ "x-api-key": "key" }); });
  it("supports successful empty mutation responses", async () => {
    await expect(readJson(new Response(null, { status: 204 }), "Failed")).resolves.toBeUndefined();
  });
  it("identifies a crashed Vercel function as a server error", async () => {
    respond("A server error has occurred\nFUNCTION_INVOCATION_FAILED", 500, "text/plain");
    await expect(getJson("/resources", "Failed")).rejects.toMatchObject({ kind: "http", status: 500, message: expect.stringContaining("server error") });
  });
});

describe("distinct recovery guidance", () => {
  afterEach(() => { vi.unstubAllGlobals(); setTokenProvider(null); });

  // ── helpers ───────────────────────────────────────────────────────────

  function respondWith(body: string, status: number, contentType: string) {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(body, { status, headers: { "content-type": contentType } }),
      ),
    );
  }

  // ── invalid JSON bodies ───────────────────────────────────────────────

  it("classifies a truncated JSON body as misconfigured, not unreachable", async () => {
    respondWith(FIXTURE_TRUNCATED_JSON, 200, "application/json");
    const err = await getJson("/resources", "Failed").catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect((err as ApiError).kind).toBe("misconfigured");
  });

  it("classifies a plain-text 500 body as an http error, not unreachable", async () => {
    respondWith(FIXTURE_PLAIN_TEXT_BODY, 500, "text/plain");
    const err = await getJson("/resources", "Failed").catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect((err as ApiError).kind).toBe("http");
    expect((err as ApiError).status).toBe(500);
  });

  // ── unexpected shapes ─────────────────────────────────────────────────

  it("classifies a wrapped-envelope response as misconfigured when an array is expected", async () => {
    respondWith(FIXTURE_WRAPPED_ENVELOPE, 200, "application/json");
    const err = await getJson("/resources", "Failed", undefined, isArray).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect((err as ApiError).kind).toBe("misconfigured");
  });

  it("classifies a health-check response as misconfigured when a keyed object is expected", async () => {
    respondWith(FIXTURE_HEALTH_CHECK_BODY, 200, "application/json");
    const err = await getJson("/agent/status", "Failed", undefined, hasKeys("agent")).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect((err as ApiError).kind).toBe("misconfigured");
  });

  it("classifies a proxy auth-error envelope as misconfigured when an array is expected", async () => {
    respondWith(FIXTURE_PROXY_AUTH_ERROR, 200, "application/json");
    const err = await getJson("/resources", "Failed", undefined, isArray).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect((err as ApiError).kind).toBe("misconfigured");
  });

  it("includes VITE_API_URL guidance in misconfigured messages", async () => {
    respondWith(FIXTURE_WRAPPED_ENVELOPE, 200, "application/json");
    const err = await getJson("/resources", "Failed", undefined, isArray).catch((e: unknown) => e);
    expect((err as ApiError).message).toMatch(/VITE_API_URL/i);
  });

  // ── gateway outages ───────────────────────────────────────────────────

  it("classifies an nginx 502 HTML page as unreachable", async () => {
    respondWith(FIXTURE_NGINX_502_HTML, 502, "text/html");
    const err = await getJson("/resources", "Failed").catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect((err as ApiError).kind).toBe("unreachable");
    expect((err as ApiError).status).toBe(502);
  });

  it("classifies an ALB 503 JSON body as unreachable", async () => {
    respondWith(FIXTURE_ALB_503_JSON, 503, "application/json");
    const err = await getJson("/resources", "Failed").catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect((err as ApiError).kind).toBe("unreachable");
    expect((err as ApiError).status).toBe(503);
  });

  it("classifies a Cloudflare 504 HTML page as unreachable", async () => {
    respondWith(FIXTURE_CLOUDFLARE_504_HTML, 504, "text/html");
    const err = await getJson("/resources", "Failed").catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect((err as ApiError).kind).toBe("unreachable");
    expect((err as ApiError).status).toBe(504);
  });

  // ── distinct kinds across all three failure modes ─────────────────────

  it("produces distinct error kinds for invalid JSON, wrong shape, and gateway outage", async () => {
    // Invalid JSON → misconfigured
    respondWith(FIXTURE_TRUNCATED_JSON, 200, "application/json");
    const invalidJson = await getJson("/resources", "Failed").catch((e: unknown) => e) as ApiError;

    // Wrong shape → misconfigured (same kind, different root cause)
    respondWith(FIXTURE_WRAPPED_ENVELOPE, 200, "application/json");
    const wrongShape = await getJson("/resources", "Failed", undefined, isArray).catch((e: unknown) => e) as ApiError;

    // Gateway outage → unreachable
    respondWith(FIXTURE_NGINX_502_HTML, 502, "text/html");
    const gatewayOutage = await getJson("/resources", "Failed").catch((e: unknown) => e) as ApiError;

    // The API layer must distinguish infrastructure failures from payload problems.
    expect(gatewayOutage.kind).toBe("unreachable");
    expect(invalidJson.kind).toBe("misconfigured");
    expect(wrongShape.kind).toBe("misconfigured");

    // The two misconfigured cases must both include VITE_API_URL guidance.
    expect(invalidJson.message).toMatch(/VITE_API_URL/i);
    expect(wrongShape.message).toMatch(/VITE_API_URL/i);

    // The unreachable case must NOT include VITE_API_URL (it's an infra problem).
    expect(gatewayOutage.message).not.toMatch(/VITE_API_URL/i);
  });
});
