// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import handler from "../api/invite-request.js";
import { inviteRequestEmail, inviteRequestFields, scheduleInviteRequestEmail } from "../api/_lib/inviteRequest.js";
import { publicInterestEmailScope, publicInterestScope } from "../api/_lib/publicInterest.js";

vi.mock("../src/lib/trustedBackends.js", async () => (await import("./helpers/fictional-provider.js")).trustedBackendsModule("https://project.supabase.co"));
vi.mock("../src/lib/emailLinkHosts.js", async () => (await import("./helpers/fictional-provider.js")).emailLinkHostsModule());

vi.mock("../src/lib/publicContact.js", async () => (await import("./helpers/fictional-provider.js")).publicContactModule());
// The store runs only on its legal path. The real checkout holds that path
// until its release is proven on the deployment; a case that sets legalGate.open stands in for a live, verified
// release of it.
const legalGate = vi.hoisted(() => ({ open: false, paths: [] }));
vi.mock("../api/_lib/legalReleaseGate.js", async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    runVerifiedServerLegalOperation: async (config, pathId, operation, root) => {
      legalGate.paths.push(pathId);
      return legalGate.open
        ? { ran: true, plane: "server", reason: "released", result: operation() }
        // Released on Dec 6, 2026: a deployment with no service key cannot
        // prove the release live and its pack verified, so the real gate
        // holds the path ("release-not-live") without a network read.
        : actual.runVerifiedServerLegalOperation({ ...config, serviceKey: undefined }, pathId, operation, root);
    },
  };
});

// Send and quiet answer no sooner than a floor after the limit check; 0 here
// unless a case sets it.
const answerFloor = vi.hoisted(() => ({ ms: 0 }));
vi.mock("../api/_lib/inviteRequest.js", async (importOriginal) => ({
  ...(await importOriginal()),
  inviteRequestAnswerFloorMs: () => answerFloor.ms,
}));

const LIMIT_URL = "https://project.supabase.co/rest/v1/rpc/consume_invite_request_email_limit";
const WINDOW = "2026-11-23T05:00:00.123456+00:00";
const RELEASE_URL = "https://project.supabase.co/rest/v1/rpc/release_invite_request_email_limit";
const RATE_KEY = "r".repeat(48);
const UNCONFIRMED = { status: 202, body: { outcome: "unconfirmed" } };

function response(payload, status = 200) {
  const body = JSON.stringify(payload);
  return { ok: status >= 200 && status < 300, status, text: async () => body, json: async () => payload };
}

function recorder() {
  const out = { status: 0, headers: {}, body: null };
  return {
    out,
    status(code) { out.status = code; return this; },
    setHeader(name, value) { out.headers[name] = value; },
    end(body) { out.body = JSON.parse(body); },
  };
}

function request(body = {}, overrides = {}) {
  return {
    method: "POST",
    url: "/api/invite-request",
    headers: { host: "app.unionground.test", origin: "https://app.unionground.test", "x-vercel-forwarded-for": "203.0.113.7" },
    body: {
      name: " Alex Rivera ",
      email: " Alex@Example.org ",
      organization: " Example Workers Local 12 ",
      note: "Steward at the north site.\r\nStarting next month.",
      locale: "es",
      website: "",
      ...body,
    },
    ...overrides,
  };
}

// #9538: every support email first passes the database limiter. mail()
// answers that check with `verdict` (a word becomes the function's answer, a
// send naming WINDOW), records any slot release (answered by `release`) on
// limits.releases, and hands every other call to `impl`.
function mail(impl, verdict = "send", release = () => response(true)) {
  const limits = [];
  Object.defineProperty(limits, "releases", { value: [] });
  vi.stubGlobal("fetch", vi.fn(async (url, init) => {
    if (String(url) === LIMIT_URL) {
      const params = JSON.parse(init.body);
      limits.push(params);
      if (typeof verdict === "function") return verdict(params);
      return response(verdict === "send" ? { verdict, window: WINDOW } : { verdict });
    }
    if (String(url) === RELEASE_URL) {
      limits.releases.push(JSON.parse(init.body));
      return release();
    }
    return impl(url, init);
  }));
  return limits;
}

async function run(req) {
  const res = recorder();
  await handler(req, res);
  return res.out;
}

beforeEach(() => {
  vi.stubEnv("VITE_SUPABASE_URL", "https://project.supabase.co");
  vi.stubEnv("UNIONGROUND_SUPABASE_PROJECT_REF", "project");
  vi.stubEnv("VITE_SUPABASE_PUBLISHABLE_KEY", "publishable-key");
  vi.stubEnv("PUBLIC_SITE_APP_ORIGIN", "https://app.unionground.test");
  vi.stubEnv("RESEND_API_KEY", "resend-key");
  vi.stubEnv("NOTIFY_FROM_ADDRESS", "Union Ground <alerts@unionground.test>");
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "server-secret-key");
  vi.stubEnv("PUBLIC_INTEREST_RATE_LIMIT_SECRET", RATE_KEY);
});

afterEach(() => {
  answerFloor.ms = 0;
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

describe("POST /api/invite-request", () => {
  it("emails the request to the support mailbox with the requester as Reply-To", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-10-01T23:30:00Z"));
    const calls = [];
    const limits = mail(async (url, init) => {
      calls.push({ url: String(url), init, body: JSON.parse(init.body) });
      return response({ id: "mail-1" });
    });

    const out = await run(request());

    expect(out.status).toBe(202);
    expect(out.body).toEqual(UNCONFIRMED.body);
    expect(out.headers["Referrer-Policy"]).toBe("no-referrer");
    await vi.waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0].url).toBe("https://api.resend.com/emails");
    const message = calls[0].body;
    expect(message.to).toEqual(["support@unionground.test"]);
    expect(message.from).toBe("Union Ground <alerts@unionground.test>");
    expect(message.reply_to).toBe("alex@example.org");
    expect(message.subject).toBe("Invite request: Alex Rivera (Example Workers Local 12)");
    expect(message.text).toContain("Email: alex@example.org");
    expect(message.text).toContain("Language: Spanish");
    expect(message.text).toContain("Received: Oct 1, 2026, 7:30 PM ET");
    expect(message.text).toContain("Steward at the north site.\nStarting next month.");
    expect(calls[0].init.headers["Idempotency-Key"]).toMatch(/^ug-invite-request-[0-9a-f]{40}$/);
    expect(limits).toHaveLength(1);
  });

  it("collapses the same address and organization to one email a day", async () => {
    const keys = [];
    mail(async (_url, init) => {
      keys.push(init.headers["Idempotency-Key"]);
      return response({ id: "mail" });
    });
    await run(request());
    await run(request({ email: "alex@example.org", organization: "example workers local 12", note: "" }));
    await run(request({ organization: "Another Local" }));
    await vi.waitFor(() => expect(keys).toHaveLength(3));
    expect(keys[0]).toBe(keys[1]);
    expect(keys[2]).not.toBe(keys[0]);
  });

  it("answers the honeypot with the ordinary neutral response and sends nothing", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const out = await run(request({ website: "https://spam.example" }));
    expect(out).toMatchObject(UNCONFIRMED);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([
    ["a missing name", { name: " " }],
    ["a one-letter name", { name: "A" }],
    ["a bad email", { email: "not-an-email" }],
    ["a missing organization", { organization: "" }],
    ["a control character", { name: "Alex\u0007Rivera" }],
    ["a C1 control character", { note: "call\u0085back" }],
    ["an oversized note", { note: "x".repeat(1001) }],
    ["an oversized organization", { organization: "x".repeat(161) }],
  ])("refuses %s without sending", async (_label, body) => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const out = await run(request(body));
    expect(out).toMatchObject({ status: 400, body: { error: "invalid-request" } });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("refuses other origins, query strings, other methods and a non-object body", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    expect((await run(request({}, { headers: { host: "app.unionground.test", origin: "https://evil.example" } }))).status).toBe(403);
    expect((await run(request({}, { headers: { host: "app.unionground.test" } }))).status).toBe(403);
    expect((await run(request({}, { url: "/api/invite-request?x=1" }))).status).toBe(400);
    expect((await run(request({}, { method: "GET" }))).status).toBe(405);
    expect((await run(request({}, { body: "[1]" }))).status).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("is not available on the SAMPLE demo origin", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const out = await run(request({}, { headers: { host: "unionground.invalid", origin: "https://unionground.invalid" } }));
    expect(out).toMatchObject({ status: 404, body: { error: "not-available" } });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("answers 503 for unavailable mail configuration", async () => {
    vi.stubEnv("RESEND_API_KEY", "");
    expect((await run(request())).body).toEqual({ error: "request-unavailable" });
    vi.stubEnv("RESEND_API_KEY", "resend-key");
    vi.stubEnv("PUBLIC_SITE_APP_ORIGIN", "https://app.unionground.test/path");
    expect((await run(request())).status).toBe(503);
  });
});

// REQ-UNIONGROUND-INTAKE-QUEUE-STORE-INVITE-REQUESTS-AND-OPERATOR-READ-20261118:
// with the server key and the landing rate secret configured, the request is
// stored first and the support email follows without being awaited.
describe("POST /api/invite-request with the intake store", () => {
  beforeEach(() => {
    legalGate.open = true;
    legalGate.paths = [];
  });
  afterEach(() => { legalGate.open = false; });

  it("stays email-only, after the limit check, while the privacy release for the store is pending", async () => {
    legalGate.open = false;
    const calls = router(response({ verdict: "send", window: WINDOW }));
    expect(await run(request())).toMatchObject(UNCONFIRMED);
    expect(legalGate.paths).toEqual(["invite-request-store"]);
    await vi.waitFor(() => expect(calls.map((c) => c.url)).toEqual([LIMIT_URL, "https://api.resend.com/emails"]));
  });

  function router(rpcReply) {
    const calls = [];
    vi.stubGlobal("fetch", vi.fn(async (url, init) => {
      calls.push({ url: String(url), init, body: JSON.parse(init.body) });
      if (String(url).includes("/rest/v1/rpc/")) return typeof rpcReply === "function" ? rpcReply() : rpcReply;
      return response({ id: "mail-1" });
    }));
    return calls;
  }

  it("stores the request through submit_invite_request, then emails support", async () => {
    const calls = router(response({ accepted: true, stored: true, notify: true }));
    const out = await run(request());
    expect(out).toMatchObject({ status: 202, body: { accepted: true } });
    await vi.waitFor(() => expect(calls).toHaveLength(2));
    expect(calls[0].url).toBe("https://project.supabase.co/rest/v1/rpc/submit_invite_request");
    expect(calls[0].body).toMatchObject({
      p_email: "alex@example.org",
      p_name: "Alex Rivera",
      p_organization_name: "Example Workers Local 12",
      p_note: "Steward at the north site.\nStarting next month.",
      p_locale: "es",
      p_website: "",
    });
    expect(calls[0].body.p_scope_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(calls[0].body.p_email_scope_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(calls[1].url).toBe("https://api.resend.com/emails");
    expect(calls[1].body.reply_to).toBe("alex@example.org");
  });

  it("answers the same and sends no email when nothing was stored", async () => {
    const calls = router(response({ accepted: true, stored: false }));
    const out = await run(request());
    expect(out).toMatchObject({ status: 202, body: { accepted: true } });
    expect(calls.map((c) => c.url)).toEqual(["https://project.supabase.co/rest/v1/rpc/submit_invite_request"]);
  });

  it("stores a correction past the day's three support emails without emailing again", async () => {
    const calls = router(response({ accepted: true, stored: true, notify: false }));
    expect(await run(request())).toMatchObject({ status: 202, body: { accepted: true } });
    expect(calls.map((c) => c.url)).toEqual(["https://project.supabase.co/rest/v1/rpc/submit_invite_request"]);
  });

  it("keeps the request accepted when the email after a stored row fails", async () => {
    vi.stubGlobal("fetch", vi.fn(async (url) => (String(url).includes("/rest/v1/rpc/")
      ? response({ accepted: true, stored: true, notify: true })
      : response({ error: "down" }, 500))));
    expect(await run(request())).toMatchObject({ status: 202, body: { accepted: true } });
  });

  // #9538: a store that ran and failed no longer falls back to an unlimited email.
  it("sends nothing and asks for a later try when the database cannot take the request", async () => {
    const calls = router(response({ message: "down" }, 503));
    expect(await run(request())).toMatchObject({ status: 503, body: { error: "request-unavailable" } });
    expect(calls.map((c) => c.url)).toEqual(["https://project.supabase.co/rest/v1/rpc/submit_invite_request"]);
    const failing = router(() => { throw new Error("network"); });
    expect((await run(request())).status).toBe(503);
    expect(failing.map((c) => c.url)).toEqual(["https://project.supabase.co/rest/v1/rpc/submit_invite_request"]);
  });
});

// An earlier access fix:
// the checkout's real legal gate holds invite-request-store, so these cases
// run the route exactly as it runs today.
describe("POST /api/invite-request limits every support email while the store is held", () => {
  function addressLimiter() {
    const charges = new Map();
    return ({ p_email_scope_hash: scope }) => {
      const count = charges.get(scope) ?? 0;
      if (count >= 3) return response({ verdict: "quiet" });
      charges.set(scope, count + 1);
      return response({ verdict: "send", window: WINDOW });
    };
  }

  function emails(verdict) {
    const sent = [];
    const limits = mail(async (url, init) => {
      sent.push({ url: String(url), body: JSON.parse(init.body) });
      return response({ id: "mail" });
    }, verdict);
    return { sent, limits };
  }

  it("still emails a person's first request, after charging the landing network window and the address", async () => {
    const { sent, limits } = emails("send");
    expect(await run(request())).toMatchObject(UNCONFIRMED);
    await vi.waitFor(() => expect(sent.map((c) => c.url)).toEqual(["https://api.resend.com/emails"]));
    expect(limits).toEqual([{
      p_scope_hash: publicInterestScope(request(), RATE_KEY),
      p_email_scope_hash: publicInterestEmailScope("alex@example.org", "request_invite", RATE_KEY),
    }]);
  });

  it("refuses a request past the network or total limit and sends no email", async () => {
    const { sent, limits } = emails("limited");
    expect(await run(request())).toMatchObject({ status: 429, body: { error: "rate-limited" } });
    expect(await run(request({ email: "someone.else@example.org", organization: "Another Local" })))
      .toMatchObject({ status: 429, body: { error: "rate-limited" } });
    expect(limits).toHaveLength(2);
    expect(sent).toEqual([]);
  });

  it("answers neutrally for an address past its allowance and sends nothing", async () => {
    const { sent } = emails("quiet");
    expect(await run(request())).toMatchObject(UNCONFIRMED);
    expect(sent).toEqual([]);
  });

  it("sends again once the limiter's window has reset", async () => {
    let verdict = "limited";
    const { sent } = emails(() => response(verdict === "send" ? { verdict, window: WINDOW } : { verdict }));
    expect((await run(request())).status).toBe(429);
    verdict = "send";
    expect((await run(request())).status).toBe(202);
    expect(sent).toHaveLength(1);
  });

  // The limiter answers 'limited' for every address
  // alike when the network window or the hourly total is full; the route then
  // gives one answer whatever the address did before.
  it("answers every refusal the same whatever the address did before", async () => {
    const { sent } = emails("limited");
    const capped = await run(request({ email: "capped@example.org" }));
    const unused = await run(request({ email: "never.seen@example.org" }));
    expect(capped).toEqual(unused);
    expect(capped).toEqual({ status: 429, headers: expect.objectContaining({ "Referrer-Policy": "no-referrer" }), body: { error: "rate-limited" } });
    expect(sent).toEqual([]);
  });

  it("answers independently of a pending provider reply", async () => {
    let finish;
    const provider = new Promise((resolve) => { finish = resolve; });
    mail(() => provider, "send");
    const respond = vi.fn();
    const pending = run(request()).then(respond);
    try {
      await vi.waitFor(() => expect(respond).toHaveBeenCalledWith(expect.objectContaining(UNCONFIRMED)));
    } finally {
      finish(response({ id: "mail" }));
      await pending;
    }
  });

  it("waits for the response floor for a successful send and a quiet request", async () => {
    answerFloor.ms = 120;
    let verdict = "send";
    mail(async () => response({ id: "mail" }), () => response(verdict === "send" ? { verdict, window: WINDOW } : { verdict }));
    const timed = async () => {
      const started = performance.now();
      const out = await run(request());
      return { out, elapsed: performance.now() - started };
    };
    const sent = await timed();
    verdict = "quiet";
    const quiet = await timed();
    expect(sent.out).toMatchObject(UNCONFIRMED);
    expect(quiet.out).toEqual(sent.out);
    expect(sent.elapsed).toBeGreaterThanOrEqual(110);
    expect(quiet.elapsed).toBeGreaterThanOrEqual(110);
  });

  // Only a definite refusal by
  // the provider gives the slot back, naming the window the send charged.
  it("gives the address its slot back in the charged window when the provider refuses", async () => {
    const limits = mail(async () => response({ error: "down" }, 500), "send");
    expect(await run(request())).toMatchObject(UNCONFIRMED);
    await vi.waitFor(() => expect(limits.releases).toEqual([{
      p_email_scope_hash: publicInterestEmailScope("alex@example.org", "request_invite", RATE_KEY),
      p_window_started_at: WINDOW,
    }]));
  });

  it("keeps the slot when the provider's answer never came, since the email may have gone out", async () => {
    const limits = mail(async () => { throw new Error("timeout"); }, "send");
    expect(await run(request())).toMatchObject(UNCONFIRMED);
    expect(limits.releases).toEqual([]);
  });

  it("skips further sends after transport failures fill the address allowance", async () => {
    const provider = vi.fn(async () => { throw new Error("network"); });
    const limits = mail(provider, addressLimiter());
    for (let attempt = 0; attempt < 3; attempt += 1) {
      expect(await run(request())).toMatchObject(UNCONFIRMED);
    }
    provider.mockResolvedValue(response({ id: "mail" }));

    expect(await run(request())).toMatchObject(UNCONFIRMED);
    expect(provider).toHaveBeenCalledTimes(3);
    expect(limits).toHaveLength(4);
    expect(limits.releases).toEqual([]);
  });

  it.each([
    ["accepts", async () => response({ id: "mail" })],
    ["refuses", async () => response({ error: "down" }, 500)],
    ["cannot be reached", async () => { throw new Error("network"); }],
  ])("answers capped and unused addresses alike when the provider %s", async (_label, fail) => {
    const provider = vi.fn(async () => response({ id: "mail" }));
    mail(provider, addressLimiter());
    for (const organization of ["First Local", "Second Local", "Third Local"]) {
      expect(await run(request({ organization }))).toMatchObject(UNCONFIRMED);
    }
    provider.mockReset().mockImplementation(fail);

    const capped = await run(request());
    const unused = await run(request({ email: "unused@example.org" }));

    expect(capped).toEqual(unused);
    expect(unused).toMatchObject(UNCONFIRMED);
    expect(provider).toHaveBeenCalledTimes(1);
  });

  it("still answers neutrally and sends nothing more, when the release itself fails", async () => {
    const calls = [];
    const limits = mail(async (url) => {
      calls.push(String(url));
      return response({ error: "down" }, 500);
    }, "send", () => { throw new Error("database down"); });
    expect(await run(request())).toMatchObject(UNCONFIRMED);
    await vi.waitFor(() => expect(limits.releases).toHaveLength(1));
    expect(calls).toEqual(["https://api.resend.com/emails"]);
  });

  it("releases nothing after a send the provider accepted", async () => {
    const limits = mail(async () => response({ id: "mail" }), "send");
    expect((await run(request())).status).toBe(202);
    expect(limits.releases).toEqual([]);
  });

  it.each([
    ["the limiter's database is down", () => response({ message: "down" }, 503)],
    ["the limiter is not deployed yet", () => response({ code: "PGRST202" }, 404)],
    ["the limiter cannot be reached", () => { throw new Error("network"); }],
    ["the limiter answers something unknown", () => response(null)],
    ["the limiter answers in an older shape", () => response("send")],
  ])("refuses rather than sending unlimited mail when %s", async (_label, verdict) => {
    const { sent } = emails(verdict);
    expect(await run(request())).toMatchObject({ status: 503, body: { error: "request-unavailable" } });
    expect(sent).toEqual([]);
  });

  it("sends nothing without a network address, the server key or a long enough rate secret", async () => {
    const { sent, limits } = emails("send");
    const anonymous = request();
    delete anonymous.headers["x-vercel-forwarded-for"];
    expect(await run(anonymous)).toMatchObject({ status: 503, body: { error: "request-unavailable" } });
    vi.stubEnv("PUBLIC_INTEREST_RATE_LIMIT_SECRET", "short");
    expect((await run(request())).status).toBe(503);
    vi.stubEnv("PUBLIC_INTEREST_RATE_LIMIT_SECRET", RATE_KEY);
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "");
    expect((await run(request())).status).toBe(503);
    expect(limits).toEqual([]);
    expect(sent).toEqual([]);
  });
});

describe("invite request edge answers", () => {
  it("refuses a body that is not JSON and answers 503 for an origin setting that is not a URL", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    expect(await run(request({}, { body: "{not json" }))).toMatchObject({ status: 400, body: { error: "invalid-request" } });
    vi.stubEnv("PUBLIC_SITE_APP_ORIGIN", "not a url");
    expect(await run(request())).toMatchObject({ status: 503, body: { error: "request-unavailable" } });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("settles a scheduled email to false when sending throws, even outside the Vercel runtime", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("network"); }));
    const fields = inviteRequestFields({ name: "Alex Rivera", email: "alex@example.org", organization: "Example Workers Local 12" });
    const pending = scheduleInviteRequestEmail({
      resendKey: "resend-key", from: "Union Ground <alerts@unionground.test>", to: "support@unionground.test", request: fields,
      waitUntilImpl: () => { throw new Error("outside the runtime"); },
    });
    await expect(pending).resolves.toBe(false);
  });
});

describe("invite request email", () => {
  it("escapes every requester value in the HTML", () => {
    const fields = inviteRequestFields({
      name: "<script>x</script>",
      email: "a@example.org",
      organization: "\"Local\" & <b>Co</b>",
      note: "<img src=x onerror=alert(1)>",
    });
    const { html, subject } = inviteRequestEmail(fields, "Oct 1, 2026, 7:30 PM ET");
    expect(html).not.toMatch(/<script>|<img src=x|<b>Co/);
    expect(html).toContain("&lt;script&gt;x&lt;/script&gt;");
    expect(html).toContain("&quot;Local&quot; &amp; &lt;b&gt;Co&lt;/b&gt;");
    expect(subject.length).toBeLessThanOrEqual(150);
  });

  it("holds a send and a quiet answer to the same one-and-a-half-second floor", async () => {
    const actual = await vi.importActual("../api/_lib/inviteRequest.js");
    expect(actual.inviteRequestAnswerFloorMs()).toBe(1500);
  });

  it("keeps a long subject bounded", () => {
    const fields = inviteRequestFields({ name: "N".repeat(120), email: "a@example.org", organization: "O".repeat(160) });
    expect([...inviteRequestEmail(fields, "now").subject]).toHaveLength(150);
  });
});
