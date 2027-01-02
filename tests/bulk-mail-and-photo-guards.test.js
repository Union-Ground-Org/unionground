// @vitest-environment node
//
// Two routes that take content from one person and hand it to many: the bridge
// that turns a union's announcement into letters, and the profile photo.
// Whatever is not exactly the agreed shape is refused, so the bridge cannot
// be used to send other mail or another link, and a photo stays a photo.
import { randomUUID } from "node:crypto";
import sharp from "sharp";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { bridgeConfig, bridgeMessage, bridgeSurface, engagementEmail } from "../api/engagement-email-bridge.js";
import photoRoute from "../api/profile-photo.js";


vi.mock("../src/lib/trustedBackends.js", async () => (await import("./helpers/fictional-provider.js")).trustedBackendsModule("https://fixtureproject.supabase.co"));
vi.mock("../src/lib/emailLinkHosts.js", async () => (await import("./helpers/fictional-provider.js")).emailLinkHostsModule());

const ORIGIN = "https://app.unionground.test";
// The bridge reads its own address once, when it is loaded.
vi.hoisted(() => { process.env.PUBLIC_SITE_APP_ORIGIN = "https://app.unionground.test"; });

describe("a letter of the bridge", () => {
  const DELIVERY = randomUUID();
  const LIST = [DELIVERY];
  const ANOTHER = randomUUID();
  const sign = (category) => `${ORIGIN}/api/email-unsubscribe?t=${randomUUID()}.${category}.1790000000.${"A".repeat(43)}`;
  const letter = (more = {}, unsubscribeUrl = sign("announcements")) => ({
    to: "member@example.test", locale: "en", subject: "Campaign update", text: "Meeting at six.", actionPath: "/m/messages?broadcast=1", category: "announcements", metadata: { deliveryId: DELIVERY, kind: "broadcast" }, unsubscribeUrl,
    headers: { "List-Unsubscribe": `<${unsubscribeUrl}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" }, ...more,
  });
  const read = (body, key = DELIVERY) => bridgeMessage(body, key, ORIGIN);

  it("passes when every part is as agreed, without hidden signs", () => {
    expect(read(letter())).toMatchObject({ to: "member@example.test", link: `${ORIGIN}/m/messages?broadcast=1`, category: "announcements" });
    expect(read(letter({ subject: "A\r\nBcc: x\u0000\u0085!", text: "One\r\nTwo\rThree\u0000\tend\u0007" }))).toMatchObject({ subject: "A  Bcc: x!", text: "One\nTwo\nThree\tend" });
    for (const path of ["/m", "/m/", "/m?x=1", "/m#a"]) expect(read(letter({ actionPath: path }))?.link, path).toBe(`${ORIGIN}${path}`);
  });

  it.each([
    ["nothing", null], ["another delivery", letter(), ANOTHER], ["a delivery with more behind it", letter({ metadata: { deliveryId: `${DELIVERY}0`, kind: "broadcast" } }), `${DELIVERY}0`], ["a delivery with words before it", letter({ metadata: { deliveryId: `x${DELIVERY}`, kind: "broadcast" } }), `x${DELIVERY}`], ["a delivery that is no text", letter({ metadata: { deliveryId: LIST, kind: "broadcast" } }), LIST],
    ["an unknown kind", letter({ metadata: { deliveryId: DELIVERY, kind: "constructor" } })], ["a kind of another list", letter({ category: "surveys" })],
    ["no way out", letter({ unsubscribeUrl: "" })], ["another site's way out", letter({}, sign("announcements").replace("app.unionground.test", "attacker.example"))], ["another page", letter({}, sign("announcements").replace("email-unsubscribe", "other"))], ["a second value in it", letter({}, `${sign("announcements")}&next=x`)], ["a hidden part in it", letter({}, `${sign("announcements")}#x`)],
    ["the way out of another list", letter({}, sign("surveys"))], ["an open token", letter({}, `${ORIGIN}/api/email-unsubscribe?t=x`)], ["a way out in another writing", letter({}, sign("announcements").replace("https://app.unionground.test/", "https://App.UnionGround.test/"))],
    ["no headers", letter({ headers: undefined })], ["headers in a list", letter({ headers: [] })], ["headers of null", letter({ headers: null })], ["one header more", (() => { const one = letter(); return { ...one, headers: { ...one.headers, Bcc: "x@example.test" } }; })()], ["another header", (() => { const one = letter(); return { ...one, headers: { ...one.headers, "List-Unsubscribe": "<https://attacker.example>" } }; })()],
    ["nobody", letter({ to: " " })], ["two people", letter({ to: "a@example.test,b@example.test" })], ["a name with the address", letter({ to: "A <a@example.test>" })], ["an address that is no text", letter({ to: ["a@example.test"] })], ["an address without end", letter({ to: `${"x".repeat(250)}@example.test` })],
    ["no subject", letter({ subject: "\r\n" })], ["a subject that is no text", letter({ subject: ["x"] })], ["a subject without end", letter({ subject: "x".repeat(301) })], ["no text", letter({ text: "\u0000" })], ["a text that is none", letter({ text: { trim: 1 } })], ["a text without end", letter({ text: "x".repeat(100_001) })],
  ])("is refused with %s", (_, body, key = DELIVERY) => expect(read(body, key)).toBeNull());

  it("leads into the app and nowhere else", () => {
    for (const path of ["https://attacker.example/m", "//attacker.example/m", "/admin", "/mail", "x/m", "/m/../admin", "/m\\..\\admin", "/m/a b", "/m/\u0000", "/m/\u0085", `/m/${"x".repeat(2048)}`, "", undefined, ["/m"]]) expect(read(letter({ actionPath: path })), String(path).slice(0, 40)).toBeNull();
  });

  it("shows an author's words as words", () => {
    const { html, text, subject } = engagementEmail(read(letter({ subject: "<b>Now</b>", text: "<img src=x onerror=alert(1)> \"quoted\"" })), { origin: ORIGIN, sample: true });
    expect(html).not.toMatch(/<img src=x|<b>Now/);
    expect(html).toContain("&lt;img src=x onerror=alert(1)&gt;");
    expect([subject.startsWith("[SAMPLE] "), text.includes("/api/email-unsubscribe?t=")]).toEqual([true, true]);
  });

  it("goes out for the real site, and for the demo to a short list only", () => {
    const at = (host, list) => bridgeSurface({ headers: { host } }, { ENGAGEMENT_EMAIL_BRIDGE_SAMPLE_RECIPIENTS: list });
    expect(at("app.unionground.test", "")).toEqual({ name: "saas", origin: ORIGIN, recipients: null });
    expect(at("unionground.invalid", " One@example.test , two@example.test ").recipients).toEqual(["one@example.test", "two@example.test"]);
    expect(at("unionground.invalid", " , ").recipients).toEqual([]);
    for (const list of [undefined, Array.from({ length: 6 }, (_, index) => `p${index}@example.test`).join(","), "one@example.test,two", `one@example.test,${"x".repeat(250)}@example.test`]) expect(at("unionground.invalid", list).recipients, String(list).slice(0, 30)).toEqual([]);
    for (const host of ["preview.vercel.app", "localhost", "unionground.org.attacker.example"]) expect(at(host, "")).toBeNull();
  });

  it("is sent with a key and a sender of its own", () => {
    const env = { ENGAGEMENT_EMAIL_WEBHOOK_TOKEN: "t".repeat(32), ENGAGEMENT_EMAIL_RESEND_API_KEY: "own", RESEND_API_KEY: "account", NOTIFY_FROM_ADDRESS: "Union Ground <news@example.test>" };
    expect(bridgeConfig(env)).toEqual({ token: "t".repeat(32), resendKey: "own", from: env.NOTIFY_FROM_ADDRESS });
    expect(bridgeConfig({ ...env, ENGAGEMENT_EMAIL_WEBHOOK_TOKEN: "t".repeat(31) }).token).toBe("");
    expect(bridgeConfig({ ...env, ENGAGEMENT_EMAIL_RESEND_API_KEY: "account" }).resendKey).toBe("");
    for (const from of ["", "news", "a@example.test, b@example.test", "A <a@example.test> x", "x <a@example.test> <b@example.test>", "A\r\nBcc: x <a@example.test>"]) expect(bridgeConfig({ ...env, NOTIFY_FROM_ADDRESS: from }).from, from).toBe("");
  });
});

describe("a profile photo", () => {
  const [ME, OTHER, TALK] = [randomUUID(), randomUUID(), randomUUID()];
  const DB = "https://fixtureproject.supabase.co";
  const picture = async (width = 300, height = width, format = "jpeg") => (await sharp({ create: { width, height, channels: 3, background: "#336699" } }).toFormat(format).toBuffer()).toString("base64");
  let answers;
  let asked;
  beforeEach(() => {
    answers = { user: { id: ME }, photo: { skipped: false, pixels: Buffer.alloc(256 * 256 * 3).toString("base64") } };
    asked = [];
    vi.stubEnv("VITE_SUPABASE_URL", DB);
    vi.stubEnv("UNIONGROUND_SUPABASE_PROJECT_REF", "fixtureproject");
    vi.stubEnv("VITE_SUPABASE_PUBLISHABLE_KEY", "public");
    vi.stubGlobal("fetch", async (url, init) => {
      const name = String(url).split("/").at(-1);
      if (name !== "user") asked.push([name, JSON.parse(init.body), new Headers(init.headers).get("authorization")]);
      const answer = name === "user" ? answers.user : answers.photo;
      if (answer instanceof Error) throw answer;
      return answer instanceof Response ? answer.clone() : Response.json(answer);
    });
  });
  afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });
  async function call(body, { raw = false, token = "caller" } = {}) {
    const out = {};
    const whole = { action: "read", chapterId: "north", viewerId: ME, ...body };
    await photoRoute({ method: "POST", headers: { host: "app.unionground.test", origin: ORIGIN, ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: raw ? body : whole }, { status(code) { out.code = code; return this; }, setHeader() {}, end(text) { out.body = JSON.parse(text); } });
    return out;
  }

  it("is read as the caller, and answered as a new picture", async () => {
    const { code, body } = await call({ userId: OTHER });
    expect([code, body.skipped, body.photo.startsWith("data:image/jpeg;base64,")]).toEqual([200, false, true]);
    expect(asked).toEqual([["chapter_profile_photo", { p_chapter_id: "north", p_viewer_id: ME, p_user_id: OTHER, p_conversation_id: null }, "Bearer caller"]]);
    expect((await call(JSON.stringify({ action: "read", chapterId: "north", viewerId: ME, conversationId: TALK }), { raw: true })).code).toBe(200);
  });

  it("is kept as plain points, without anything that came in the file", async () => {
    const withPlace = (await sharp(Buffer.from(await picture(), "base64")).withExif({ IFD0: { Copyright: "a secret place" } }).toBuffer()).toString("base64");
    expect((await call({ action: "save", image: withPlace })).code).toBe(200);
    const [[name, { p_pixels: pixels, p_action: action }]] = asked;
    expect([name, action, pixels.length]).toEqual(["set_chapter_profile_photo", "save", 2 + 2 * 256 * 256 * 3]);
    expect(Buffer.from(pixels.slice(2), "hex").toString("latin1")).not.toContain("secret place");
  });

  it("is no other file, no torn one and no endless one", async () => {
    const good = await picture();
    for (const image of [await picture(300, 200), await picture(300, 300, "png"), "", "aGVsbG8=", `${good}\n`, good.slice(0, 400), `_${good.slice(1)}`]) expect(await call({ action: "save", image }), image.slice(0, 20)).toMatchObject({ code: 400, body: { code: "invalid-image" } });
    expect(await call({ action: "save", image: "/9j/".repeat(4_000_000) })).toMatchObject({ code: 413, body: { code: "too-large" } });
    expect(asked).toEqual([]);
  });

  it("is refused in another shape, or for somebody else, before the database is asked", async () => {
    for (const body of [{ action: "constructor" }, { chapterId: " " }, { chapterId: 7 }, { chapterId: "x".repeat(129) }, { viewerId: undefined }, { viewerId: [ME] }, { viewerId: `${ME}0` }, { viewerId: `x${ME}` }, { userId: "x" }, { userId: [ME] }, { conversationId: "x" }, { conversationId: [TALK] }, { conversationId: TALK, userId: OTHER }, { action: "save" }, { action: "save", image: 7 }, { image: "x" }]) expect((await call(body)).code, JSON.stringify(body).slice(0, 60)).toBe(400);
    for (const raw of ["{", null, undefined]) expect((await call(raw, { raw: true })).code).toBe(400);
    for (const body of [{ action: "remove", userId: OTHER }, { action: "skip", conversationId: TALK }, { viewerId: OTHER }]) expect((await call(body)).code, JSON.stringify(body)).toBe(403);
    expect(asked).toEqual([]);
    expect((await call({ action: "remove", userId: ME })).code).toBe(200);
  });

  it("needs a living sign-in", async () => {
    expect((await call({}, { token: "" })).code).toBe(401);
    for (const [user, code] of [[new Response("{}", { status: 401 }), 401], [{}, 401], [new Response("{}", { status: 500 }), 503], [new Error("down"), 503]]) { answers.user = user; expect((await call({})).code).toBe(code); }
    expect(asked).toEqual([]);
    vi.stubEnv("VITE_SUPABASE_PUBLISHABLE_KEY", "");
    expect((await call({})).code).toBe(503);
  });

  it("is told apart from a refusal and from an outage", async () => {
    const refuse = (status, code, message = "no") => new Response(JSON.stringify({ code, message }), { status });
    for (const [photo, code, word] of [[refuse(403, "42501"), 403, "scope"], [refuse(403, "42501", "demo photo unavailable"), 403, "demo"], [refuse(401, "PGRST301"), 401, "unauthenticated"], [refuse(500, "57014"), 503, "unavailable"], [{}, 503, "unavailable"], [{ skipped: "no", pixels: null }, 503, "unavailable"], [{ skipped: false, pixels: "AAAA" }, 503, "unavailable"], [{ skipped: false, pixels: 7 }, 503, "unavailable"]]) {
      answers.photo = photo;
      expect(await call({}), word).toMatchObject({ code, body: { ok: false, code: word } });
    }
    answers.photo = { skipped: true, pixels: null };
    expect(await call({})).toEqual({ code: 200, body: { ok: true, photo: null, skipped: true } });
  });
});
