// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";
import { completeWithMesh } from "../api/_lib/compassCompletion.js";
import { buildGuideMessages } from "../api/_lib/compassPrompts.js";
import { MESH_GATEWAY, MESH_ENDPOINTS } from "../api/_lib/compassAiGovernance.js";

// This edition approves no mesh host, so no mesh reply can pass the integrity
// check. A failed attempt ends with a bounded cause and is never handed to
// another provider.
const meshModel = "union-ground/compass-mesh:v2";
const digest = `sha256:${"a".repeat(64)}`;
const access = { surface: "saas", endpoint: MESH_ENDPOINTS.saas, provider: { gateway: MESH_GATEWAY, model: meshModel, connector: null },
  credentials: { apiKey: "synthetic-mesh", accessClientId: "synthetic-access", accessClientSecret: "synthetic-access-secret" } };
const source = { source_id: "kb:private-proof", kind: "contract", title: "Authorized agreement", ref: "Article 12", snippet: "The agreement requires just cause." };
const messages = () => buildGuideMessages("What does Article 12 say?", {}, [], [source]);
function response({ model = meshModel, status = 200, proof = true, content = "The agreement requires just cause." } = {}) {
  return { ok: status === 200, status,
    headers: new Headers(proof ? { "x-ug-mesh-host": "guide-host-1", "x-ug-mesh-model-digest": digest, "x-ug-mesh-request-id": "fixture-request" } : {}),
    json: async () => ({ model, choices: [{ message: { content } }] }),
  };
}
const run = (options = {}) => completeWithMesh({ messages: messages(), access, attestedDigest: digest, ...options });
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe("mesh-only Compass completion", () => {
  it("refuses even a well-formed reply, because no mesh host is approved", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => response()));
    await expect(run()).rejects.toThrow("provider response refused");
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it.each([408, 429, 500, 502, 503, 504])("ends the attempt after HTTP %s with no second provider", async (status) => {
    vi.stubGlobal("fetch", vi.fn(async () => response({ status })));
    await expect(run()).rejects.toMatchObject({ gatewayCause: "gateway_error" });
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it.each([[401, "unauthorized"], [403, "unauthorized"], [402, "no_credits"], [400, "gateway_error"], [404, "gateway_error"]])(
    "names HTTP %s as %s", async (status, cause) => {
      vi.stubGlobal("fetch", vi.fn(async () => response({ status })));
      await expect(run()).rejects.toMatchObject({ gatewayCause: cause });
      expect(fetch).toHaveBeenCalledTimes(1);
    });

  it.each([["TypeError", "gateway_error", "Error"], ["TimeoutError", "gateway_timeout", "TimeoutError"], ["AbortError", "gateway_timeout", "TimeoutError"]])(
    "turns a %s from fetch into %s without the reflected message", async (name, cause, errorName) => {
      vi.stubGlobal("fetch", vi.fn(async () => { throw Object.assign(new Error("private reflected error"), { name }); }));
      const error = await run().catch((caught) => caught);
      expect(error).toMatchObject({ name: errorName, gatewayCause: cause });
      expect(error.message).not.toContain("private reflected error");
      expect(fetch).toHaveBeenCalledTimes(1);
    });

  it.each([{ proof: false }, { model: "wrong-model" }, { content: "" }])("refuses a reply that fails integrity checks %j", async (settings) => {
    vi.stubGlobal("fetch", vi.fn(async () => response(settings)));
    await expect(run()).rejects.toThrow("provider response refused");
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("turns an unreadable 200 body into a bounded gateway error, and a stalled read into a timeout", async () => {
    const unreadable = { ok: true, status: 200, headers: new Headers(), json: async () => { throw new SyntaxError("Unexpected end of JSON input"); } };
    vi.stubGlobal("fetch", vi.fn(async () => unreadable));
    await expect(run()).rejects.toMatchObject({ gatewayCause: "gateway_error", gatewayResponse: unreadable, metadataPresent: false });
    const stalled = { ...unreadable, json: async () => { throw Object.assign(new Error("aborted"), { name: "TimeoutError" }); } };
    vi.stubGlobal("fetch", vi.fn(async () => stalled));
    await expect(run()).rejects.toMatchObject({ name: "TimeoutError", gatewayCause: "gateway_timeout", gatewayResponse: stalled });
  });

  it("never sends unsealed messages", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => response()));
    await expect(run({ messages: [{ role: "user", content: "unminimized private content" }] })).rejects.toThrow();
    expect(fetch).not.toHaveBeenCalled();
  });

  it("uses the caller's request builder", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => response()));
    const buildRequest = vi.fn(() => ({ url: MESH_ENDPOINTS.saas, options: { method: "POST", body: "{}" } }));
    await expect(run({ buildRequest })).rejects.toThrow("provider response refused");
    expect(buildRequest).toHaveBeenCalledOnce();
    expect(fetch).toHaveBeenCalledWith(MESH_ENDPOINTS.saas, { method: "POST", body: "{}" });
  });
});
