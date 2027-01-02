// REQ-UG-TROUBLESHOOTING-TELEMETRY-PAGE-IDS-ACTION-TRAIL-20261206
// (#12625, part 2): request ids on Supabase calls and on every JSON answer.
import { afterEach, describe, expect, it, vi } from "vitest";
import { REQUEST_ID_HEADER, isRequestId, newRequestId, platformRandomUUID, requestIdFetch, withRequestIdHeader } from "../src/lib/requestIds.js";
import { apiRouteName, json, responseRequestId } from "../api/_lib/http.js";

const ID_A = "0f3c2a4e-1111-4abc-8def-0123456789ab";
const ID_B = "9d8e7f60-2222-4bcd-9eaf-ba9876543210";

function fakeResponse(request) {
  const headers = {};
  const response = {
    req: request,
    headers,
    body: null,
    statusCode: null,
    status(code) { response.statusCode = code; return response; },
    setHeader(name, value) { headers[name.toLowerCase()] = value; return response; },
    end(body) { response.body = body; },
  };
  return response;
}

afterEach(() => { vi.restoreAllMocks(); });

describe("request ids", () => {
  it("accepts only a lowercase UUID", () => {
    expect(isRequestId(ID_A)).toBe(true);
    expect(isRequestId(ID_A.toUpperCase())).toBe(false);
    expect(isRequestId("person@example.org")).toBe(false);
    expect(isRequestId("")).toBe(false);
    expect(isRequestId(null)).toBe(false);
  });

  it("makes a fresh UUID, and refuses a generator that returns anything else", () => {
    expect(isRequestId(newRequestId())).toBe(true);
    expect(newRequestId(() => ID_A.toUpperCase())).toBe(ID_A);
    expect(() => newRequestId(() => "not-a-uuid")).toThrow(TypeError);
  });

  it("adds the id in the caller's header container and keeps a valid one already there", () => {
    expect(withRequestIdHeader(undefined, ID_A)).toEqual({ [REQUEST_ID_HEADER]: ID_A });
    expect(withRequestIdHeader({ apikey: "k", "X-UG-Request-Id": "junk" }, ID_A)).toEqual({ apikey: "k", [REQUEST_ID_HEADER]: ID_A });
    expect(withRequestIdHeader([["apikey", "k"]], ID_A)).toEqual([["apikey", "k"], [REQUEST_ID_HEADER, ID_A]]);
    const headers = withRequestIdHeader(new Headers({ apikey: "k" }), ID_A);
    expect(headers).toBeInstanceOf(Headers);
    expect(headers.get(REQUEST_ID_HEADER)).toBe(ID_A);
    expect(headers.get("apikey")).toBe("k");
    const kept = { [REQUEST_ID_HEADER]: ID_B };
    expect(withRequestIdHeader(kept, ID_A)).toBe(kept);
  });

  // #12645: the web build supports browsers without
  // crypto.randomUUID (Safari 14 and 15.0-15.3, Chrome 87-91, Firefox 78-94).
  it("builds a version-4 UUID from getRandomValues when randomUUID is missing", () => {
    const fixed = { getRandomValues: (bytes) => { bytes.fill(0xab); return bytes; } };
    const id = platformRandomUUID(fixed);
    expect(id).toBe("abababab-abab-4bab-abab-abababababab");
    expect(isRequestId(id)).toBe(true);
    expect(isRequestId(platformRandomUUID({ getRandomValues: (bytes) => globalThis.crypto.getRandomValues(bytes) }))).toBe(true);
    expect(() => platformRandomUUID({})).toThrow(TypeError);
  });

  it("still sends the request, without the header, when no id can be made", async () => {
    const transport = vi.fn(async () => new Response("{}"));
    for (const randomUUID of [() => { throw new TypeError("randomUUID is not a function"); }, () => "not-a-uuid"]) {
      transport.mockClear();
      const init = { method: "POST", headers: { apikey: "k" } };
      await requestIdFetch(transport, { randomUUID })("https://example.supabase.co/auth/v1/token", init);
      expect(transport).toHaveBeenCalledWith("https://example.supabase.co/auth/v1/token", init);
    }
  });

  it("falls back on a browser without randomUUID and keeps sending ids", async () => {
    const original = globalThis.crypto.randomUUID;
    const transport = vi.fn(async () => new Response("{}"));
    try {
      Object.defineProperty(globalThis.crypto, "randomUUID", { value: undefined, configurable: true, writable: true });
      await requestIdFetch(transport)("https://example.supabase.co/rest/v1/t", { headers: { apikey: "k" } });
    } finally {
      Object.defineProperty(globalThis.crypto, "randomUUID", { value: original, configurable: true, writable: true });
    }
    expect(isRequestId(transport.mock.calls[0][1].headers[REQUEST_ID_HEADER])).toBe(true);
  });

  it("names the transport it wraps, and uses the platform fetch when there is none", async () => {
    const platform = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("{}"));
    const wrapped = requestIdFetch(undefined, { randomUUID: () => ID_A });
    expect(wrapped.transport).toBeUndefined();
    await wrapped("https://example.supabase.co/rest/v1/t");
    expect(platform.mock.calls[0][1].headers).toEqual({ [REQUEST_ID_HEADER]: ID_A });
  });

  it.each(["object", "tuples", "Headers", "Request", "override"])("observes the offered %s id without generating another", async kind => {
    const url = "https://example.invalid/rest/v1/t";
    const offered = { "X-UG-Request-Id": ID_A, apikey: "fixture" };
    const input = kind === "Request" || kind === "override"
      ? new Request(url, { headers: kind === "override" ? { [REQUEST_ID_HEADER]: ID_B } : offered }) : url;
    const headers = kind === "Headers" ? new Headers(offered) : kind === "tuples" ? Object.entries(offered) : offered;
    const init = kind === "Request" ? undefined : { headers };
    const randomUUID = vi.fn(() => ID_B);
    const onResult = vi.fn();
    const transport = vi.fn(async () => ({ status: 503 }));
    await requestIdFetch(transport, { randomUUID, onResult })(input, init);
    const sent = new Headers(transport.mock.calls[0][1].headers);
    expect(sent.get(REQUEST_ID_HEADER)).toBe(ID_A);
    expect(sent.get("apikey")).toBe("fixture");
    expect(onResult).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ id: ID_A, status: 503 }));
    expect(randomUUID).not.toHaveBeenCalled();
  });

  it.each(["object", "tuples", "Headers"])("replaces ambiguous %s ids with one matching id on rejection", async kind => {
    const offered = { "X-UG-Request-Id": ID_A, [REQUEST_ID_HEADER]: ID_B, apikey: "fixture" };
    const headers = kind === "Headers" ? new Headers(offered) : kind === "tuples" ? Object.entries(offered) : offered;
    const onResult = vi.fn();
    const id = "3aaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
    const failure = new TypeError("offline");
    const transport = vi.fn(async () => { throw failure; });
    await expect(requestIdFetch(transport, { randomUUID: () => id, onResult })("/api/list", { headers })).rejects.toBe(failure);
    const sent = new Headers(transport.mock.calls[0][1].headers);
    expect(sent.get(REQUEST_ID_HEADER)).toBe(id);
    expect(sent.get("apikey")).toBe("fixture");
    expect(onResult).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ id, error: failure }));
  });

  it("sends a new id with every call through the wrapped fetch, keeping the rest of the call", async () => {
    const transport = vi.fn(async () => new Response("{}"));
    const ids = [ID_A, ID_B];
    const wrapped = requestIdFetch(transport, { randomUUID: () => ids.shift() });
    await wrapped("https://example.supabase.co/rest/v1/rpc/x", { method: "POST", headers: { apikey: "k" }, body: "{}" });
    await wrapped(new Request("https://example.supabase.co/rest/v1/t", { headers: { authorization: "Bearer t" } }));
    expect(transport.mock.calls[0][1]).toEqual({ method: "POST", headers: { apikey: "k", [REQUEST_ID_HEADER]: ID_A }, body: "{}" });
    const second = transport.mock.calls[1][1].headers;
    expect(second.get(REQUEST_ID_HEADER)).toBe(ID_B);
    expect(second.get("authorization")).toBe("Bearer t");
  });
});

describe("API answers carry a request id", () => {
  // The server never makes its own id: answers that must be identical for
  // different callers (sign-up, password reset) stay identical.
  it("echoes only a caller's UUID, and adds nothing when it is missing or not a UUID", () => {
    const offered = fakeResponse({ url: "/api/health", headers: { [REQUEST_ID_HEADER]: ID_A.toUpperCase() } });
    json(offered, 200, { ok: true });
    expect(offered.headers[REQUEST_ID_HEADER]).toBe(ID_A);
    for (const request of [{ url: "/api/health", headers: {} }, { url: "/api/health", headers: { [REQUEST_ID_HEADER]: "abc; drop" } }, undefined]) {
      const answer = fakeResponse(request);
      json(answer, 200, { ok: true });
      expect(answer.headers).not.toHaveProperty(REQUEST_ID_HEADER);
    }
    expect(responseRequestId({ headers: new Headers({ [REQUEST_ID_HEADER]: ID_B }) })).toBe(ID_B);
    expect(responseRequestId({ headers: { [REQUEST_ID_HEADER]: [ID_B, ID_A] } })).toBe(ID_B);
  });

  it("answers two callers without ids byte for byte the same", () => {
    const first = fakeResponse({ url: "/api/password-reset", headers: {} });
    const second = fakeResponse({ url: "/api/password-reset", headers: {} });
    json(first, 200, { ok: true });
    json(second, 200, { ok: true });
    expect(first.headers).toEqual(second.headers);
    expect(first.body).toBe(second.body);
  });

  it("names only the API route, never a path parameter or query", () => {
    expect(apiRouteName("/api/public-page?slug=local-509&email=a@b.c")).toBe("/api/public-page");
    expect(apiRouteName("/api/public/chapters/abc/123")).toBe("/api/public");
    expect(apiRouteName("/m/cases")).toBe("unknown");
    expect(apiRouteName(undefined)).toBe("unknown");
  });

  it("logs one line with the id, route and status on Vercel only, and nothing from the request", () => {
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    const request = { url: "/api/accept-invitation?token=secret-token", headers: { [REQUEST_ID_HEADER]: ID_A, authorization: "Bearer secret", "x-forwarded-for": "203.0.113.9" } };
    vi.stubEnv("VERCEL", "");
    json(fakeResponse(request), 403, { error: "not-permitted" });
    expect(info).not.toHaveBeenCalled();
    vi.stubEnv("VERCEL", "1");
    json(fakeResponse(request), 403, { error: "not-permitted", email: "person@example.org" });
    vi.unstubAllEnvs();
    expect(info).toHaveBeenCalledTimes(1);
    const line = info.mock.calls[0][0];
    expect(JSON.parse(line)).toEqual({ event: "api_response", request_id: ID_A, route: "/api/accept-invitation", status: 403 });
    for (const secret of ["secret-token", "Bearer", "203.0.113.9", "person@example.org", "not-permitted"]) expect(line).not.toContain(secret);
  });
});
