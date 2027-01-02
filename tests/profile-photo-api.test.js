// @vitest-environment node
import sharp from "sharp";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import handler from "../api/profile-photo.js";

// This edition trusts no portal and pins no SAMPLE project, so the suite uses the fictional ones.
vi.mock("../src/lib/trustedBackends.js", async () => (await import("./helpers/fictional-provider.js")).trustedBackendsModule("https://example.supabase.co"));
beforeEach(() => vi.stubEnv("UNIONGROUND_SUPABASE_PROJECT_REF", "example"));

const viewerId = "41d79561-65eb-4331-80f5-8900855ab5ba";
const otherId = "41d79561-65eb-4331-80f5-8900855ab5bb";
const url = "https://example.supabase.co";
const request = async (body, headers = {}) => {
  const response = {
    headers: {},
    status(code) { this.code = code; return this; },
    setHeader(name, value) { this.headers[name] = value; return this; },
    end(json) { this.data = JSON.parse(json); },
  };
  await handler({
    method: "POST", headers: { host: "app.unionground.test", authorization: "Bearer member-token", ...headers },
    body: { action: "read", viewerId, chapterId: "north", ...body },
  }, response);
  expect(response.headers["Cache-Control"]).toBe("no-store");
  return response;
};
const jpeg = (width) => sharp({ create: { width, height: 24, channels: 3, background: "red" } })
  .withExif({ IFD0: { Artist: "private camera name" } }).jpeg().toBuffer();

describe("profile photo API", () => {
  beforeEach(() => {
    vi.stubEnv("VITE_SUPABASE_URL", url);
    vi.stubEnv("VITE_SUPABASE_PUBLISHABLE_KEY", "publishable");
    vi.stubGlobal("fetch", vi.fn(async (endpoint, options) => {
      if (endpoint === url + "/auth/v1/user") return Response.json({ id: viewerId });
      if (endpoint === url + "/rest/v1/rpc/chapter_profile_photo") return Response.json({ pixels: null, skipped: false });
      if (endpoint !== url + "/rest/v1/rpc/set_chapter_profile_photo") throw Error("unexpected request");
      const { p_pixels: data } = JSON.parse(options.body);
      return Response.json({ pixels: data && Buffer.from(data.slice(2), "hex").toString("base64"), skipped: true });
    }));
  });
  afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

  it("keeps the member's token and returns a new square image without file metadata", async () => {
    const image = (await jpeg(24)).toString("base64");
    const res = await request({ action: "save", image }, { origin: "https://app.unionground.test" });
    expect(res.code).toBe(200);
    const [, rpc] = fetch.mock.calls[1];
    expect(rpc.headers).toMatchObject({ Authorization: "Bearer member-token", apikey: "publishable" });
    const params = JSON.parse(rpc.body);
    expect(params).toMatchObject({ p_viewer_id: viewerId, p_chapter_id: "north", p_action: "save" });
    expect(params.p_pixels.startsWith("\\x")).toBe(true);
    expect(params.p_pixels.length).toBe(2 + 256 * 256 * 3 * 2);
    const [red, green, blue] = Buffer.from(params.p_pixels.slice(2, 8), "hex");
    expect(red).toBeGreaterThan(240);
    expect(green + blue).toBeLessThan(16);
    const meta = await sharp(Buffer.from(res.data.photo.split(",")[1], "base64")).metadata();
    expect(meta).toMatchObject({ format: "jpeg", width: 256, height: 256 });
    expect(meta.exif).toBeUndefined();
  });

  it("rejects another site's request and prevents writes for another person", async () => {
    expect((await request({}, { origin: "https://example.org" })).code).toBe(403);
    expect((await request({ action: "remove", userId: otherId })).code).toBe(403);
    expect((await request({ action: "remove", conversationId: otherId })).code).toBe(403);
    expect((await request({ userId: viewerId, conversationId: otherId })).code).toBe(400);
    expect(fetch).not.toHaveBeenCalled();
    expect((await request({ viewerId: otherId })).code).toBe(403);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("refuses malformed, oversized, truncated and non-square crops before writing", async () => {
    const input = await jpeg(24);
    for (const image of ["", "not-an-image", input.subarray(0, 120).toString("base64"), (await jpeg(32)).toString("base64")]) {
      expect((await request({ action: "save", image })).data.code).toBe("invalid-image");
    }
    expect((await request({ action: "save", image: Buffer.alloc(1048577).toString("base64") })).code).toBe(413);
    expect(fetch.mock.calls.every(([endpoint]) => endpoint.endsWith("/auth/v1/user"))).toBe(true);
  });

  it("sends a conversation id without a target, distinguishing no photo from loss of scope or outage", async () => {
    const res = await request({ conversationId: otherId });
    expect(res.data).toEqual({ ok: true, photo: null, skipped: false });
    expect(JSON.parse(fetch.mock.calls[1][1].body)).toMatchObject({ p_conversation_id: otherId, p_user_id: null });
    fetch.mockResolvedValueOnce(Response.json({ id: viewerId }))
      .mockResolvedValueOnce(Response.json({ code: "42501", message: "sensitive" }, { status: 403 }));
    expect((await request({ userId: otherId })).data).toEqual({ ok: false, code: "scope", error: "scope" });
    fetch.mockRejectedValueOnce(new Error("unavailable"));
    expect((await request({})).code).toBe(503);
  });
});
