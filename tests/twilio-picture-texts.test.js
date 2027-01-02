// @vitest-environment node
import { createHmac } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { sendTwilioMessage } from "../api/_lib/twilioOperations.js";
import inbound from "../api/twilio-inbound.js";
import status from "../api/twilio-status.js";

// This edition ships no approved site or backend, so the suite uses the fictional ones.
vi.mock("../src/lib/trustedBackends.js", async () => (await import("./helpers/fictional-provider.js")).trustedBackendsModule("https://project.supabase.co"));
beforeEach(() => vi.stubEnv("UNIONGROUND_SUPABASE_PROJECT_REF", "project"));

// BUG-UG-STOP-SENT-WITH-A-PICTURE-IS-REFUSED-20261224. Every account,
// message and phone number here is invented.
const ORG = "30000000-0000-4000-8000-000000000003";
const ACCOUNT = `AC${"a".repeat(32)}`;
const TEXT = `SM${"b".repeat(32)}`;
const PICTURE = `MM${"c".repeat(32)}`;
const SALT = "test-ledger-salt-".repeat(4);
const FROM = "+15005550007";
const account = { accountSid: ACCOUNT, organizationId: ORG, fromNumber: "+15005550006", authToken: "fictional-provider-token", webhookBaseUrl: "https://app.unionground.test" };
const digest = (value) => createHmac("sha256", SALT).update(value).digest("hex");

function sign(path, params) {
  const signed = Object.keys(params).sort().reduce((text, key) => `${text}${key}${params[key]}`, `https://app.unionground.test${path}`);
  return createHmac("sha1", account.authToken).update(signed).digest("base64");
}

async function post(handler, path, params, signature = sign(path, params)) {
  const response = {
    headers: {},
    status(code) { this.code = code; return this; },
    setHeader(name, value) { this.headers[name] = value; return this; },
    end(value) { this.body = value; },
  };
  await handler({
    method: "POST",
    url: path,
    headers: { host: "app.unionground.test", "x-forwarded-proto": "https", "x-twilio-signature": signature },
    body: params,
  }, response);
  return response;
}

const incoming = (extra = {}) => ({
  AccountSid: ACCOUNT, MessageSid: PICTURE, SmsSid: PICTURE, From: FROM, To: account.fromNumber, Body: "STOP",
  NumMedia: "1", MediaContentType0: "image/jpeg",
  MediaUrl0: `https://api.twilio.com/2010-04-01/Accounts/${ACCOUNT}/Messages/${PICTURE}/Media/ME${"d".repeat(32)}`,
  ...extra,
});
const receive = (extra, signature) => post(inbound, "/api/twilio-inbound", incoming(extra), signature);
const recorded = () => fetch.mock.calls.map(([url, init]) => ({ name: url.split("/rpc/")[1], body: JSON.parse(init.body) }));

const REFUSED_NUMBERS = [
  ["another Twilio kind", `ME${"c".repeat(32)}`],
  ["a mixed prefix", `MS${"c".repeat(32)}`],
  ["one character short", PICTURE.slice(0, -1)],
  ["one character long", `${PICTURE}c`],
  ["a character that is not hexadecimal", `MM${"g".repeat(32)}`],
  ["text in front", `x${PICTURE}`],
  ["no prefix", "c".repeat(34)],
  ["nothing", ""],
];

beforeEach(() => {
  vi.stubEnv("VITE_SUPABASE_URL", "https://project.supabase.co");
  vi.stubEnv("VITE_SUPABASE_PUBLISHABLE_KEY", "sb_publishable_test");
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "sb_secret_test");
  vi.stubEnv("SMS_LEDGER_HASH_SALT", SALT);
  vi.stubEnv("TWILIO_ACCOUNTS_JSON", JSON.stringify([account]));
  vi.stubGlobal("fetch", vi.fn(async () => new Response("true", { status: 200 })));
});
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

describe("Texts that arrive with a picture", () => {
  it.each([["a picture", PICTURE], ["no picture", TEXT]])("records a signed STOP with %s", async (_label, sid) => {
    const response = await receive({ MessageSid: sid, SmsSid: sid });
    expect(response.code).toBe(200);
    expect(response.body).toBe("<Response></Response>");
    expect(recorded()).toEqual([{
      name: "record_twilio_inbound_consent",
      body: {
        p_organization_id: ORG, p_provider_reference_digest: digest(`${ACCOUNT}:${sid}`), p_from_e164: FROM,
        p_from_phone_digest: digest(FROM), p_event_type: "opt_out", p_keyword: "STOP",
      },
    }]);
  });

  it.each([
    ["STOP and blank lines", { Body: "\r\n  STOP  \r\n\r\n" }, "opt_out", "STOP"],
    ["stop beside the mark a phone leaves for a picture", { Body: "￼\n Stop. \n" }, "opt_out", "STOP"],
    ["START and blank lines", { Body: "\n start \n\n" }, "opt_in", "START"],
    ["HELP and blank lines", { Body: "\t\nHelp\n " }, "help", "HELP"],
    ["Twilio's own reading of a word in another language", { Body: "ALTO", OptOutType: "STOP" }, "opt_out", "STOP"],
    ["the picture alone", { Body: "" }, "unknown", null],
    ["other words", { Body: "Here is the bus stop" }, "unknown", null],
  ])("reads %s", async (_label, extra, eventType, keyword) => {
    expect((await receive(extra)).code).toBe(200);
    expect(recorded()).toHaveLength(1);
    expect(recorded()[0].body).toMatchObject({ p_event_type: eventType, p_keyword: keyword });
  });

  it.each(REFUSED_NUMBERS)("still refuses a message number with %s", async (_label, sid) => {
    const response = await receive({ MessageSid: sid });
    expect(response.code).toBe(400);
    expect(JSON.parse(response.body)).toEqual({ error: "invalid_callback" });
    expect(fetch).not.toHaveBeenCalled();
  });

  it("checks the signature before the message number", async () => {
    for (const sid of [PICTURE, `ME${"c".repeat(32)}`]) {
      const response = await receive({ MessageSid: sid }, "not-the-signature");
      expect(response.code).toBe(403);
      expect(JSON.parse(response.body)).toEqual({ error: "signature_refused" });
    }
    expect(fetch).not.toHaveBeenCalled();
  });

  it("answers 503 when the record cannot be written, so nothing claims it was", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 503 })));
    const response = await receive();
    expect(response.code).toBe(503);
    expect(JSON.parse(response.body)).toEqual({ error: "record_failed" });
  });

  it.each([
    ["the database is busy", () => new Response("{}", { status: 503 })],
    ["the database does not say that it wrote", () => new Response("false", { status: 200 })],
  ])("writes the same stop again when %s for a moment", async (_label, busy) => {
    fetch.mockImplementationOnce(async () => busy());
    expect((await receive()).code).toBe(200);
    const [first, second, ...more] = recorded();
    expect(second).toEqual(first);
    expect(more).toEqual([]);
  });

  it("answers 503 when the database never says that it wrote", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("false", { status: 200 })));
    expect((await receive()).code).toBe(503);
  });
});

describe("The same number shape in the other two places", () => {
  const report = (sid) => post(status, "/api/twilio-status", { AccountSid: ACCOUNT, MessageSid: sid, MessageStatus: "delivered" });

  it.each([["MM", PICTURE], ["SM", TEXT]])("records a delivery report for an %s number", async (_label, sid) => {
    expect((await report(sid)).code).toBe(200);
    expect(recorded()).toEqual([{
      name: "record_twilio_status_callback",
      body: {
        p_organization_id: ORG, p_provider_reference_digest: digest(`${ACCOUNT}:${sid}`),
        p_provider_status: "delivered", p_error_code: null,
      },
    }]);
  });

  it.each(REFUSED_NUMBERS)("refuses a delivery report whose number has %s", async (_label, sid) => {
    expect((await report(sid)).code).toBe(400);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("takes an MM number as the answer to a text we send, and no other shape", async () => {
    const send = (sid) => sendTwilioMessage({
      account, to: FROM, body: "Policy update available.",
      fetchImpl: async () => new Response(JSON.stringify({ sid, status: "queued" }), { status: 201 }),
    });
    await expect(send(PICTURE)).resolves.toEqual({ ok: true, messageSid: PICTURE, status: "queued" });
    await expect(send(`ME${"c".repeat(32)}`)).resolves.toEqual({ ok: false, reason: "provider_response_uncertain" });
  });
});
