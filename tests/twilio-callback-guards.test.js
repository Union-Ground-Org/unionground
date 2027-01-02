// @vitest-environment node
//
// Twilio calls these two addresses when somebody texts STOP or a message was
// delivered. Anybody on the internet can call them too, so what counts is the
// signature over the address and every field, made with the token of the one
// registered account the call names. A STOP that is lost, or one that a
// stranger invents, both hurt a member. The signature is made here the way
// Twilio documents it, not with the code under test.
import { createHmac } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import inbound from "../api/twilio-inbound.js";
import status from "../api/twilio-status.js";
import { pinnedSampleSupabaseOrigin } from "../src/lib/sampleBackend.js";
import { classifyTwilioConsent, parseTwilioAccountRegistry, parseTwilioParams, persistTwilioResult, phoneDigest, providerReferenceDigest, sendTwilioMessage, validateTwilioSignature } from "../api/_lib/twilioOperations.js";

// This edition trusts no portal and pins no SAMPLE project, so the suite uses the fictional ones.
vi.mock("../src/lib/trustedBackends.js", async () => (await import("./helpers/fictional-provider.js")).trustedBackendsModule("https://project.supabase.co"));
vi.mock("../src/lib/sampleBackend.js", async (importOriginal) =>
  (await import("./helpers/b00-pinned-sample-backend.js")).pinnedSampleBackendModule(await importOriginal()));
beforeEach(() => vi.stubEnv("UNIONGROUND_SUPABASE_PROJECT_REF", "project"));

const SID = `AC${"1".repeat(32)}`;
const OTHER_SID = `AC${"2".repeat(32)}`;
const MESSAGE = `SM${"a".repeat(32)}`;
const TOKEN = "first-account-token-000";
const OTHER_TOKEN = "second-account-token-00";
const ORGANIZATION = "10000000-0000-4000-8000-000000000001";
const OTHER_ORGANIZATION = "10000000-0000-4000-8000-000000000002";
const SALT = "s".repeat(32);
const OURS = "+15005550006";
const MEMBER = "+15005550100";
const BASE = "https://hooks.example.invalid";
const accounts = JSON.stringify([
  { accountSid: SID, authToken: TOKEN, organizationId: ORGANIZATION, fromNumber: OURS, webhookBaseUrl: BASE },
  { accountSid: OTHER_SID, authToken: OTHER_TOKEN, organizationId: OTHER_ORGANIZATION, fromNumber: "+15005550007", webhookBaseUrl: BASE },
]);
const hmac = (text) => createHmac("sha256", SALT).update(text).digest("hex");
const sign = (path, params, token = TOKEN) => createHmac("sha1", token)
  .update(BASE + path + Object.keys(params).sort().map((key) => key + params[key]).join("")).digest("base64");

let stored;
let answer;
const routes = {
  inbound: {
    handler: inbound, path: "/api/twilio-inbound", write: "record_twilio_inbound_consent",
    params: { AccountSid: SID, MessageSid: MESSAGE, From: MEMBER, To: OURS, Body: "Stop" },
    kept: {
      p_organization_id: ORGANIZATION, p_provider_reference_digest: hmac(`${SID}:${MESSAGE}`), p_from_e164: MEMBER,
      p_from_phone_digest: hmac(MEMBER), p_event_type: "opt_out", p_keyword: "STOP",
    },
  },
  status: {
    handler: status, path: "/api/twilio-status", write: "record_twilio_status_callback",
    params: { AccountSid: SID, MessageSid: MESSAGE, MessageStatus: "Undelivered", ErrorCode: "30003" },
    kept: { p_organization_id: ORGANIZATION, p_provider_reference_digest: hmac(`${SID}:${MESSAGE}`), p_provider_status: "undelivered", p_error_code: "30003" },
  },
};
async function call(route, { params = route.params, signature = sign(route.path, params), body = new URLSearchParams(params).toString(), host = "app.unionground.test", method = "POST", path = route.path } = {}) {
  const out = { headers: {} };
  await route.handler({ method, url: path, body, headers: { host, ...(signature === null ? {} : { "X-Twilio-Signature": signature }) } }, {
    status(code) { out.status = code; return this; }, setHeader(name, value) { out.headers[name.toLowerCase()] = value; return this; }, end(text) { out.body = text; },
  });
  return out;
}

beforeEach(() => {
  for (const [key, value] of Object.entries({
    VITE_SUPABASE_URL: "https://project.supabase.co", VITE_SUPABASE_PUBLISHABLE_KEY: "publishable", SUPABASE_SERVICE_ROLE_KEY: "service",
    SAMPLE_SUPABASE_URL: "", TWILIO_ACCOUNTS_JSON: accounts, SAMPLE_TWILIO_ACCOUNTS_JSON: "", SMS_LEDGER_HASH_SALT: SALT,
  })) vi.stubEnv(key, value);
  stored = [];
  answer = () => ({ ok: true, status: 200, text: async () => "true" });
  vi.stubGlobal("fetch", vi.fn(async (url, init) => {
    stored.push({ url: String(url), body: JSON.parse(init.body), headers: init.headers });
    return answer();
  }));
});
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

describe.each(Object.entries(routes))("Twilio %s callback", (name, route) => {
  const refused = async (options, expected) => {
    const out = await call(route, options);
    expect({ status: out.status, body: JSON.parse(out.body), stored }).toEqual({ status: expected[0], body: { error: expected[1] }, stored: [] });
  };

  it("keeps a signed call for the account's own organization, as digests and never as the message", async () => {
    const out = await call(route);
    expect(out.status).toBe(200);
    expect(stored).toHaveLength(1);
    expect(stored[0].url).toBe(`https://project.supabase.co/rest/v1/rpc/${route.write}`);
    expect(stored[0].body).toEqual(route.kept);
    expect(stored[0].headers.apikey).toBe("service");
    expect(JSON.stringify(stored[0].body)).not.toContain(MESSAGE);
  });

  it("takes parsed fields like the raw form, and checks the signature over both", async () => {
    expect((await call(route, { body: { ...route.params } })).status).toBe(200);
    stored = [];
    await refused({ body: { ...route.params, Extra: "1" } }, [403, "signature_refused"]);
  });

  it("refuses a call that is not signed, or signed for something else", async () => {
    const changed = { ...route.params, MessageSid: `SM${"b".repeat(32)}` };
    for (const signature of [null, "", " ", "x", sign(route.path, changed), sign("/api/other", route.params), sign(`${route.path}?a=1`, route.params),
      sign(route.path, route.params, OTHER_TOKEN), sign(route.path, route.params).slice(0, -1), `${sign(route.path, route.params)}=`]) {
      await refused({ signature }, [403, "signature_refused"]);
    }
  });

  it("refuses an account signing with another account's token, and never mixes their organizations", async () => {
    const params = { ...route.params, AccountSid: OTHER_SID };
    await refused({ params, signature: sign(route.path, params, TOKEN) }, [403, "signature_refused"]);
    const theirs = { ...params, ...(params.To ? { To: "+15005550007" } : {}) };
    expect((await call(route, { params: theirs, signature: sign(route.path, theirs, OTHER_TOKEN) })).status).toBe(200);
    expect(stored.at(-1).body.p_organization_id).toBe(OTHER_ORGANIZATION);
  });

  it("answers not configured for an unknown account, no account, a doubled field or an unusable body", async () => {
    for (const AccountSid of [`AC${"3".repeat(32)}`, ""]) await refused({ params: { ...route.params, AccountSid } }, [503, "not_configured"]);
    for (const body of [null, "", [], { ...route.params, Body: ["STOP"] }, `${new URLSearchParams(route.params)}&AccountSid=${OTHER_SID}`]) {
      await refused({ body }, [503, "not_configured"]);
    }
  });

  it.each([
    ["the server key", "SUPABASE_SERVICE_ROLE_KEY", ""], ["the database address", "VITE_SUPABASE_URL", ""], ["the salt", "SMS_LEDGER_HASH_SALT", ""],
    ["a long enough salt", "SMS_LEDGER_HASH_SALT", "s".repeat(31)], ["the account list", "TWILIO_ACCOUNTS_JSON", ""], ["a readable account list", "TWILIO_ACCOUNTS_JSON", "{"],
  ])("answers not configured without %s", async (_name, key, value) => {
    vi.stubEnv(key, value);
    await refused({}, [503, "not_configured"]);
  });

  it("does not take the public site's accounts on the demo site", async () => {
    // The demo has its own database here, so only the missing list of its own accounts can stop the call.
    for (const [name, value] of Object.entries({ SAMPLE_SUPABASE_URL: pinnedSampleSupabaseOrigin(), SAMPLE_SUPABASE_PUBLISHABLE_KEY: "demo-public", SAMPLE_SUPABASE_SERVICE_ROLE_KEY: "demo-server" })) vi.stubEnv(name, value);
    await refused({ host: "unionground.invalid" }, [503, "not_configured"]);
    vi.stubEnv("SAMPLE_TWILIO_ACCOUNTS_JSON", accounts);
    expect((await call(route, { host: "unionground.invalid" })).status).toBe(200);
  });

  it("asks Twilio to try again when nothing was stored", async () => {
    for (const broken of [() => { throw new Error("no answer"); }, () => ({ ok: false, status: 500, text: async () => "" })]) {
      answer = broken;
      const out = await call(route);
      expect([out.status, JSON.parse(out.body)]).toEqual([503, { error: "record_failed" }]);
    }
  });

  it("refuses a signed call without a proper message number", async () => {
    for (const MessageSid of ["", "SM1", `XX${"a".repeat(32)}`]) await refused({ params: { ...route.params, MessageSid } }, [400, "invalid_callback"]);
    const { MessageSid: _none, ...params } = route.params;
    await refused({ params }, [400, "invalid_callback"]);
  });

  it("signs over the public address, whatever host the call arrived on", async () => {
    expect((await call(route, { path: `${route.path}?part=1`, signature: sign(`${route.path}?part=1`, route.params) })).status).toBe(200);
    expect((await call(route, { method: "GET" })).status).toBe(405);
  });
});

describe("a member's STOP, START and HELP", () => {
  const { params, ...rest } = routes.inbound;
  const said = async (fields) => { await call(rest, { params: { ...params, ...fields } }); const { p_event_type: event, p_keyword: keyword } = stored.at(-1).body; return [event, keyword]; };

  it.each([["STOP", "opt_out"], [" stop. ", "opt_out"], ["StopAll", "opt_out"], ["unsubscribe", "opt_out"], ["CANCEL", "opt_out"], ["end", "opt_out"],
    ["Quit!", "opt_out"], ["revoke", "opt_out"], ["opt-out", "opt_out"], ["START", "opt_in"], ["yes", "opt_in"], ["unstop", "opt_in"], ["help", "help"], ["INFO", "help"]])(
    "reads %j as %s", async (Body, event) => {
      expect(await said({ Body })).toEqual([event, Body.toUpperCase().replace(/[^A-Z]/g, "")]);
    });

  it("goes by Twilio's own opt-out field first, and keeps no words of another message", async () => {
    expect(await said({ Body: "please", OptOutType: "STOP" })).toEqual(["opt_out", "STOP"]);
    expect(await said({ Body: "start", OptOutType: "STOP" })).toEqual(["opt_out", "STOP"]);
    expect(await said({ Body: "please don't stop the picket" })).toEqual(["unknown", null]);
    expect(await said({ Body: "" })).toEqual(["unknown", null]);
  });

  it("refuses a sender that is no phone number, and a number of ours that is not this account's", async () => {
    for (const fields of [{ From: "" }, { From: "15005550100" }, { From: "MEMBER" }, { From: "+0500555010" }, { To: "+15005550007" }, { To: "" }]) {
      const changed = { ...params, ...fields };
      const out = await call(rest, { params: changed });
      expect([out.status, JSON.parse(out.body)], JSON.stringify(fields)).toEqual([400, { error: "invalid_callback" }]);
    }
    expect(stored).toEqual([]);
  });

  it("answers with an empty reply, so no message goes back by itself", async () => {
    expect(await call(rest, { params })).toEqual({ status: 200, headers: { "content-type": "text/xml; charset=utf-8", "cache-control": "no-store" }, body: "<Response></Response>" });
  });
});

describe("a delivery report", () => {
  const { params, ...rest } = routes.status;
  it("keeps only the states Twilio documents", async () => {
    for (const MessageStatus of ["queued", "accepted", "scheduled", "sending", "sent", "delivered", "undelivered", "failed", "canceled", "read"]) {
      expect((await call(rest, { params: { ...params, MessageStatus } })).status, MessageStatus).toBe(200);
      expect(stored.at(-1).body.p_provider_status).toBe(MessageStatus);
    }
    const before = stored.length;
    for (const MessageStatus of ["", "received", "delivered; drop", "constructor"]) {
      const out = await call(rest, { params: { ...params, MessageStatus } });
      expect([out.status, JSON.parse(out.body)], MessageStatus).toEqual([400, { error: "invalid_callback" }]);
    }
    expect(stored).toHaveLength(before);
  });
  it("keeps no error code when there is none", async () => {
    const { ErrorCode: _none, ...plain } = params;
    await call(rest, { params: plain });
    expect(stored.at(-1).body.p_error_code).toBeNull();
    await call(rest, { params: { ...params, ErrorCode: " " } });
    expect(stored.at(-1).body.p_error_code).toBeNull();
  });
});

describe("the list of phone accounts", () => {
  const account = (more = {}) => ({ accountSid: SID, authToken: TOKEN, organizationId: ORGANIZATION, fromNumber: OURS, webhookBaseUrl: BASE, ...more });
  const read = (list) => parseTwilioAccountRegistry(typeof list === "string" ? list : JSON.stringify(list));
  const invalid = { ok: false, reason: "registry_invalid" };

  it("is taken when every account is whole", () => {
    expect(read([account({ fromNumbers: [OURS, "+15005550008"] })]).accounts.get(SID)).toEqual({ accountSid: SID, authToken: TOKEN, organizationId: ORGANIZATION, fromNumber: OURS, allowedFromNumbers: new Set([OURS, "+15005550008"]), webhookBaseUrl: BASE });
  });

  it.each([
    ["no list", "{"], ["nothing", ""], ["one account outside a list", account()], ["more than fifty", Array.from({ length: 51 }, (_, index) => account({ accountSid: `AC${String(index).padStart(32, "0")}` }))],
    ["a longer account number", [account({ accountSid: `${SID}0` })]], ["words before the account number", [account({ accountSid: `x${SID}` })]], ["a short secret", [account({ authToken: "x".repeat(15) })]], ["a long secret", [account({ authToken: "x".repeat(129) })]],
    ["a union number with more behind it", [account({ organizationId: `${ORGANIZATION}0` })]], ["a union number with words before it", [account({ organizationId: `x${ORGANIZATION}` })]], ["a phone number with more behind it", [account({ fromNumber: `${OURS}x` })]], ["a phone number with words before it", [account({ fromNumber: `x${OURS}` })]],
    ["no number to send from", [account({ fromNumbers: [] })]], ["a number that is not among its own", [account({ fromNumbers: [MEMBER] })]], ["one wrong number among them", [account({ fromNumbers: [OURS, "12"] })]], ["a number twice", [account({ fromNumbers: [OURS, OURS] })]],
    ["an open address", [account({ webhookBaseUrl: "http://hooks.example.invalid" })]], ["an address with a path", [account({ webhookBaseUrl: `${BASE}/x` })]], ["an address with a sign-in", [account({ webhookBaseUrl: "https://a:b@hooks.example.invalid" })]], ["one account for two unions", [account(), account({ organizationId: OTHER_ORGANIZATION })]],
  ])("is refused as a whole with %s", (_, list) => expect(read(list)).toEqual(invalid));
});

describe("what arrives from the phone company", () => {
  it("has every field once, as text of a known length", () => {
    expect(parseTwilioParams("From=%2B1&Body=Stop")).toEqual({ From: "+1", Body: "Stop" });
    expect(parseTwilioParams({ From: "+1" })).toEqual({ From: "+1" });
    for (const wrong of ["From=a&From=b", null, 7, [], [["From", "a"]], { From: ["a", "b"] }, { From: 1 }, { ["x".repeat(81)]: "a" }, { Body: "x".repeat(2001) }]) expect(parseTwilioParams(wrong), JSON.stringify(wrong)?.slice(0, 40)).toBeNull();
    expect(parseTwilioParams({ ["x".repeat(80)]: "x".repeat(2000) })).not.toBeNull();
  });

  it("is believed only with a signature, a secret, an address and its fields", () => {
    const params = { Body: "Stop" };
    const call = { authToken: TOKEN, signature: sign("/x", params), url: `${BASE}/x`, params };
    expect(validateTwilioSignature(call)).toBe(true);
    const blank = { authToken: " ", signature: sign("/x", params, " ") };
    for (const wrong of [blank, { signature: "" }, { signature: undefined }, { url: "" }, { params: null }, { params: {} }]) expect(validateTwilioSignature({ ...call, ...wrong })).toBe(false);
  });

  it("means stop for every word that means stop", () => {
    for (const word of ["stop", "STOP ALL", "Unsubscribe", "cancel", "end", "quit", "revoke", "opt-out", " Stop. "]) expect(classifyTwilioConsent(word).eventType, word).toBe("opt_out");
    for (const word of ["start", "yes", "unstop"]) expect(classifyTwilioConsent(word).eventType, word).toBe("opt_in");
    for (const word of ["", "please do not stop", "yes please"]) expect(classifyTwilioConsent(word).eventType, word).toBe("unknown");
    // The company's own reading of the text goes before ours.
    expect(classifyTwilioConsent("yes", "STOP").eventType).toBe("opt_out");
  });

  it("is kept under a sealed name only, and never without the key", () => {
    expect(phoneDigest(MEMBER, SALT)).toBe(hmac(MEMBER));
    expect(providerReferenceDigest(SID, MESSAGE, SALT)).toBe(hmac(`${SID}:${MESSAGE}`));
    for (const wrong of [[MEMBER, "short"], ["12", SALT], [`${MEMBER}x`, SALT]]) expect(phoneDigest(...wrong)).toBeNull();
    for (const wrong of [[SID, MESSAGE, "s".repeat(31)], ["AC1", MESSAGE, SALT], [SID, "SM1", SALT], [SID, `x${MESSAGE}`, SALT], [SID, `${MESSAGE}0`, SALT]]) expect(providerReferenceDigest(...wrong)).toBeNull();
  });

  it("is written again until it is stored, and its loss is not kept quiet", async () => {
    const wait = vi.fn(async () => {});
    const write = vi.fn().mockRejectedValueOnce(new Error("down")).mockResolvedValueOnce(false).mockResolvedValue(true);
    expect(await persistTwilioResult(write, { wait })).toBe(true);
    expect([write.mock.calls.length, wait.mock.calls.flat()]).toEqual([3, [75, 150]]);
    await expect(persistTwilioResult(async () => { throw new Error("down"); }, { wait })).rejects.toThrow("down");
    await expect(persistTwilioResult(async () => "true", { wait })).rejects.toThrow("result_not_recorded");
  });
});

describe("a text message that leaves", () => {
  const account = { accountSid: SID, authToken: TOKEN, fromNumber: OURS };
  const deliver = async (more = {}, answer = Response.json({ sid: MESSAGE, status: "accepted" })) => {
    const fetchImpl = vi.fn(async () => { if (answer instanceof Error) throw answer; return answer; });
    return [await sendTwilioMessage({ account, to: MEMBER, body: "Meeting tonight", fetchImpl, ...more }), fetchImpl.mock.calls];
  };

  it("goes from the union's own number to one valid number", async () => {
    const [result, [[url, init]]] = await deliver();
    expect(result).toEqual({ ok: true, messageSid: MESSAGE, status: "accepted" });
    expect(url).toBe(`https://api.twilio.com/2010-04-01/Accounts/${SID}/Messages.json`);
    expect(Object.fromEntries(init.body)).toEqual({ To: MEMBER, From: OURS, Body: "Meeting tonight" });
    for (const wrong of [{ account: null }, { to: "12" }, { to: `${MEMBER},+15005550101` }, { body: " " }, { body: "x".repeat(1601) }]) expect(await deliver(wrong)).toEqual([{ ok: false, reason: "invalid_send" }, []]);
  });

  it("is called sent only with the company's own number for it", async () => {
    expect((await deliver({}, new Error("down")))[0]).toEqual({ ok: false, reason: "provider_unavailable" });
    expect((await deliver({}, new Response("{}", { status: 400 })))[0]).toEqual({ ok: false, reason: "provider_rejected" });
    for (const body of ["{}", "no json", JSON.stringify({ sid: "SM1" })]) expect((await deliver({}, new Response(body)))[0]).toEqual({ ok: false, reason: "provider_response_uncertain" });
  });
});
