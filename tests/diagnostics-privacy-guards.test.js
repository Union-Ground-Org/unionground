// @vitest-environment node
//
// What may leave the product for its error and usage services. Every report is
// rebuilt from a short list of safe fields; these cases compare the whole
// result, so one extra field, one name in a value or one loosened pattern shows.
import { describe, expect, it, vi } from "vitest";
import {
  ANALYTICS_FLAGS, analyticsFlagValue, analyticsFlagsFromResponse, analyticsFlagsRequest, privatePostHogFetch,
  sanitizePostHogAnalyticsEvent, sanitizePostHogDiagnosticsBatch, sanitizePostHogExceptionEvent,
} from "../src/lib/shared-core/posthogPrivacy.js";
import { createSentryPrivacy, privateSentryOptions, sanitizeSentryBreadcrumb, sanitizeSentryEvent, sanitizeSentrySpan } from "../src/lib/shared-core/sentryPrivacy.js";

const NAME = "Ana Fictional"; // stands for anything a person typed
const UUID = "c0000000-0000-4000-8000-000000000001";
const HEX = "a1".repeat(16);
const RELEASE = "b2".repeat(20);
const TIME = "2026-12-24T09:00:00.123Z";
const MEMBER = "c3".repeat(32);
const UNION = "d4".repeat(32);
const META = { surface: "web", environment: "production", release: RELEASE };
const META_OUT = { surface: "web", deployment_environment: "production", release: RELEASE };
const throwing = () => Object.defineProperty({}, "properties", { enumerable: true, get() { throw new Error(NAME); } });

// Text around a valid value: a pattern without its start or end lets it through.
const around = (value) => [`${NAME} ${value}`, `${value} ${NAME}`, `${value}\n${NAME}`];
const NOT_TEXT = [undefined, null, 7, {}, []];

describe("an error report to PostHog", () => {
  const frame = { platform: "web:javascript", lineno: 12, colno: 3, in_app: true };
  const cleanFrame = { ...frame, filename: "app:///application", function: "?" };
  const event = (properties = {}, more = {}) => ({ event: "$exception", properties: { $exception_list: [{ type: "TypeError" }], ...properties }, ...more });
  const only = { type: "TypeError", value: "Application error" };
  const base = { $exception_list: [only], $exception_level: "error", $process_person_profile: false, $geoip_disable: true, distinct_id: "diagnostics" };
  const sent = (properties, more, meta) => sanitizePostHogExceptionEvent(event(properties, more), meta);

  it("holds the fixed fields and nothing a caller or the SDK added", () => {
    const full = sent({
      $exception_list: [{ type: "TypeError", value: NAME, module: NAME, mechanism: { handled: false, type: NAME }, stacktrace: { type: NAME, frames: [{ ...frame, filename: `/${NAME}`, function: NAME, vars: { NAME } }] } }],
      $exception_level: "fatal", $exception_handled: false, token: "phc_public", $lib: "posthog-js", $lib_version: "1.2.3-beta.1",
      $current_url: `https://unionground.org/${NAME}`, $referrer: NAME, distinct_id: NAME, $set: { name: NAME }, $groups: { organization: NAME }, note: NAME,
    }, { uuid: UUID, timestamp: TIME, distinct_id: NAME, ip: "203.0.113.7" }, META);
    expect(full).toEqual({
      event: "$exception", distinct_id: "diagnostics", uuid: UUID, timestamp: TIME,
      properties: { ...base, $exception_list: [{ ...only, mechanism: { handled: false }, stacktrace: { type: "raw", frames: [cleanFrame] } }], $exception_level: "fatal", $exception_handled: false, token: "phc_public", $lib: "posthog-js", $lib_version: "1.2.3-beta.1", ...META_OUT },
    });
    expect(sent()).toEqual({ event: "$exception", distinct_id: "diagnostics", properties: base });
  });

  it.each([null, undefined, NAME, [], { event: "$pageview", properties: { $exception_list: [only] } }, { event: "$exception" }, { event: "$exception", properties: [] }, event({ $exception_list: [] }), event({ $exception_list: NAME }), event({ $exception_list: [null, NAME, [only]] })])("is not made from %j", (value) => {
    expect(sanitizePostHogExceptionEvent(value)).toBeNull();
  });

  it("is not made from something that breaks when it is read", () => {
    expect(sanitizePostHogExceptionEvent(Object.assign(throwing(), { event: "$exception" }))).toBeNull();
  });

  it("names an unknown error only as an error", () => {
    expect(sent({ $exception_list: [{ type: NAME }, null, only], $exception_level: NAME }).properties).toEqual({ ...base, $exception_list: [{ ...only, type: "Error" }, only] });
  });

  it("carries at most ten errors and the last fifty places in the code", () => {
    const frames = Array.from({ length: 60 }, (_, lineno) => ({ ...frame, lineno }));
    const list = sent({ $exception_list: Array.from({ length: 12 }, () => ({ ...only, stacktrace: { frames } })) }).properties.$exception_list;
    expect(list).toHaveLength(10);
    expect(list[0].stacktrace.frames.map(({ lineno }) => lineno)).toEqual(frames.slice(10).map(({ lineno }) => lineno));
  });

  it.each([
    [null], [NAME], [{ ...frame, platform: NAME }], [{ lineno: 1 }], [{ platform: "hermes" }], [{ platform: "hermes", lineno: NAME, colno: -1, in_app: NAME }],
    [{ platform: "hermes", lineno: 1.5, colno: 10_000_001 }],
  ])("drops the place %j", (bad) => {
    expect(sent({ $exception_list: [{ ...only, stacktrace: { frames: [bad, frame] } }] }).properties.$exception_list[0].stacktrace.frames).toEqual([cleanFrame]);
    expect(sent({ $exception_list: [{ ...only, stacktrace: { frames: [bad] } }] }).properties.$exception_list[0]).toEqual(only);
  });

  it("keeps a place that has only one of its numbers", () => {
    const one = (part) => sent({ $exception_list: [{ ...only, stacktrace: { frames: [{ platform: "hermes", ...part }] } }] }).properties.$exception_list[0].stacktrace.frames[0];
    for (const part of [{ lineno: 0 }, { colno: 10_000_000 }, { in_app: false }]) expect(one(part)).toEqual({ ...part, filename: "app:///application", function: "?", platform: "hermes" });
  });

  it("says handled only as yes or no", () => {
    for (const mechanism of [NAME, { handled: NAME }, {}, null]) expect(sent({ $exception_list: [{ ...only, mechanism }] }).properties.$exception_list[0]).toEqual(only);
    expect(sent({ $exception_handled: NAME }).properties).toEqual(base);
  });

  it.each([
    ["token", [...around("phc_public"), "", "x".repeat(81), "phc-public"]],
    ["$lib", [...around("posthog-js"), "Posthog", "1js", "x".repeat(33)]],
    ["$lib_version", [...around("1.2.3"), "1.2", "1.2.3 ", `1.2.3-${"x".repeat(33)}`]],
  ])("leaves out a %s that is more than that", (field, values) => {
    for (const value of [...values, ...NOT_TEXT]) expect(sent({ [field]: value }).properties, String(value)).toEqual(base);
  });

  it("leaves out metadata that is not on the list", () => {
    for (const release of [...around(RELEASE), "abc", 7]) expect(sent({}, {}, { surface: NAME, environment: NAME, release }).properties).toEqual(base);
  });

  it("leaves out a number or a time in another shape", () => {
    for (const uuid of [...around(UUID), UUID.replaceAll("-", ""), UUID.replace("c", "z"), ...NOT_TEXT]) expect(sent({}, { uuid })).not.toHaveProperty("uuid");
    for (const timestamp of [...around(TIME), "2026-12-24", "2026-12-24T09:00:00", "2026-12-24T09:00:00.1234567Z", new Date(NaN), ...NOT_TEXT]) expect(sent({}, { timestamp })).not.toHaveProperty("timestamp");
    expect(sent({}, { timestamp: new Date(TIME) }).timestamp).toBe(TIME);
    expect(sent({}, { timestamp: "2026-12-24T09:00:00Z" }).timestamp).toBe("2026-12-24T09:00:00Z");
  });
});

describe("a usage event of a signed-in member", () => {
  const identity = { distinctId: MEMBER, organization: UNION };
  const send = (name, properties = {}, meta = {}, more = {}) => sanitizePostHogAnalyticsEvent({ event: name, properties: { view: "cases", ...properties }, ...more }, { identity, ...meta });
  const base = { $process_person_profile: false, $geoip_disable: true, app_surface: "member", view: "cases", $groups: { organization: UNION }, distinct_id: MEMBER };

  it("holds two hashes, a view and an allowed action, and nothing else", () => {
    const extra = { name: NAME, email: "ana@example.invalid", $current_url: `https://unionground.org/m/cases/${UUID}`, $pathname: "/m/cases", $ip: "203.0.113.7", $set: { NAME } };
    expect(send("$pageview", extra)).toEqual({ event: "$pageview", distinct_id: MEMBER, properties: base });
    expect(send("product_action", { ...extra, action: "save", token: "phc_public", $lib: "posthog-js", $lib_version: "1.2.3" }, META, { uuid: UUID, timestamp: TIME }))
      .toEqual({ event: "product_action", distinct_id: MEMBER, uuid: UUID, timestamp: TIME, properties: { ...base, action: "save", token: "phc_public", $lib: "posthog-js", $lib_version: "1.2.3", ...META_OUT } });
    expect(send("$screen", {}, { identity: { distinctId: MEMBER } }).properties).not.toHaveProperty("$groups");
  });

  it.each(["identify", "$identify", "$set", "$autocapture", "$exception", "$$heatmap", "survey sent", undefined])("is never %s", (name) => expect(send(name)).toBeNull());

  it("needs an allowed action and an allowed view", () => {
    for (const action of [NAME, undefined, "delete"]) expect(send("product_action", { action })).toBeNull();
    for (const view of [NAME, `cases/${UUID}`, "", "-cases", "x".repeat(65), "cases?name=ana", ...NOT_TEXT]) expect(send("$pageview", { view }), String(view)).toBeNull();
    expect(send("$pageview", { view: " Cases " }).properties.view).toBe("cases");
  });

  it("says which test version was served only for a known flag and value", () => {
    const served = (key, value) => send("$feature_flag_called", { $feature_flag: key, $feature_flag_response: value });
    expect(served("member-coach-mark", "test").properties).toEqual({ ...base, $feature_flag: "member-coach-mark", $feature_flag_response: "test", "$feature/member-coach-mark": "test" });
    for (const [key, value] of [["member-coach-mark", NAME], ["other", "test"], ["toString", "test"], [undefined, "test"]]) expect(served(key, value)).toBeNull();
  });

  it("is not sent under an identifier that is not a hash", () => {
    for (const distinctId of [UUID, NAME, MEMBER.slice(1), ...around(MEMBER), undefined]) expect(send("$pageview", {}, { identity: { distinctId, organization: UNION } })).toBeNull();
    for (const organization of [UUID, NAME, ...around(UNION), undefined]) expect(send("$pageview", {}, { identity: { distinctId: MEMBER, organization } }).properties).not.toHaveProperty("$groups");
    for (const bad of [NAME, [MEMBER], undefined, null]) expect(send("$pageview", {}, { identity: bad })).toBeNull();
  });

  it("is not made from something broken", () => {
    for (const bad of [null, NAME, [], { event: "$pageview" }, { event: "$pageview", properties: NAME }, Object.assign(throwing(), { event: "$pageview" })]) expect(sanitizePostHogAnalyticsEvent(bad, { identity })).toBeNull();
    for (const token of around("phc_public")) expect(send("$pageview", { token, $lib: NAME, $lib_version: NAME }, { surface: NAME, environment: NAME, release: `${RELEASE} ${NAME}` }, { uuid: NAME, timestamp: NAME })).toEqual({ event: "$pageview", distinct_id: MEMBER, properties: base });
  });
});

describe("a usage event of a visitor on a public page", () => {
  const origin = "https://unionground.org";
  const meta = { cookieless: true, identity: null, origin };
  const send = (name, properties, more = {}) => sanitizePostHogAnalyticsEvent({ event: name, properties }, { ...meta, ...more });
  const base = { $process_person_profile: false, $geoip_disable: true, $cookieless_mode: true, app_surface: "public_site", distinct_id: "$posthog_cookieless" };
  const page = { $pathname: "/find-union", $host: "unionground.org", $current_url: `${origin}/find-union` };

  it("holds the page's path and no trace of the visitor", () => {
    expect(send("$pageview", { $pathname: "/Find-Union", $current_url: `${origin}/find-union?q=${NAME}`, $referrer: NAME, $device_id: NAME }))
      .toEqual({ event: "$pageview", distinct_id: "$posthog_cookieless", properties: { ...base, ...page } });
  });

  it("is not sent for an address that could name somebody", () => {
    for (const $pathname of [`/u/${UUID}`, "/find?q=ana", `/${NAME}`, "find-union", "x/find-union", "/a#b", `/${"x".repeat(121)}`, ...NOT_TEXT]) expect(send("$pageview", { $pathname }), String($pathname)).toBeNull();
  });

  it("is sent only without cookies, without a member and from a plain https address", () => {
    const view = { $pathname: "/find-union" };
    for (const more of [{ cookieless: false }, { cookieless: "yes" }, { identity: { distinctId: NAME } }, { origin: undefined }, { origin: "http://unionground.org" }, { origin: `${origin}/m` }, { origin: `x ${origin}` }]) expect(send("$pageview", view, more), JSON.stringify(more)).toBeNull();
    for (const name of ["$screen", "product_action", "$feature_flag_called"]) expect(send(name, view)).toBeNull();
  });

  it("holds pointer positions of public pages only", () => {
    const point = { x: 10.4, y: -3, type: "click", target_fixed: true };
    const heat = (data, more = {}) => send("$$heatmap", { $heatmap_data: data, ...more });
    const url = `${origin}/find-union`;
    expect(heat({ [`${url}?q=ana#x`]: [{ ...point, text: NAME }, { x: 1, y: 2, type: "mousemove", target_fixed: NAME }], [`${origin}/m/cases`]: [point] }, { $viewport_width: 390, $viewport_height: NAME }).properties)
      .toEqual({ ...base, ...page, $viewport_width: 390, $heatmap_data: { [url]: [{ x: 10, y: 0, target_fixed: true, type: "click" }, { x: 1, y: 2, target_fixed: false, type: "mousemove" }] } });
    for (const address of [`${origin}/m`, `${origin}/m/cases`, `${origin}/u/${UUID}`, "https://elsewhere.example/find-union", NAME]) expect(heat({ [address]: [point] }), address).toBeNull();
    for (const bad of [null, NAME, {}, { [url]: [] }, { [url]: NAME }]) expect(heat(bad)).toBeNull();
    for (const bad of [null, NAME, { ...point, type: NAME }, { ...point, x: NAME }, { ...point, y: NaN }, { ...point, y: undefined }]) {
      expect(heat({ [url]: [bad, point] }).properties.$heatmap_data[url]).toEqual([{ x: 10, y: 0, target_fixed: true, type: "click" }]);
      expect(heat({ [url]: [bad] })).toBeNull();
    }
    expect(heat({ [url]: Array(250).fill(point) }).properties.$heatmap_data[url]).toHaveLength(200);
    expect(heat({ [url]: [point], [`${url}?again`]: [point] }).properties.$heatmap_data[url]).toHaveLength(2);
    expect(Object.keys(heat(Object.fromEntries(Array.from({ length: 12 }, (_, n) => [`${origin}/page-${n}`, [point]]))).properties.$heatmap_data)).toHaveLength(10);
    expect(heat({ [`${origin}/map`]: [point] })).not.toBeNull(); // starts like a member address, is not one
  });
});

describe("the flags the product asks for", () => {
  it("are asked for with the public token and two hashes", () => {
    const flag_keys_to_evaluate = Object.keys(ANALYTICS_FLAGS);
    expect(analyticsFlagsRequest("phc_public", { distinctId: MEMBER, organization: UNION, email: NAME })).toEqual({ token: "phc_public", distinct_id: MEMBER, geoip_disable: true, flag_keys_to_evaluate, groups: { organization: UNION } });
    expect(analyticsFlagsRequest("phc_public", { distinctId: MEMBER, organization: NAME })).toEqual({ token: "phc_public", distinct_id: MEMBER, geoip_disable: true, flag_keys_to_evaluate });
    for (const [token, identity] of [[NAME, { distinctId: MEMBER }], [7, { distinctId: MEMBER }], ["phc_public", null], ["phc_public", { distinctId: NAME }], ["phc_public", {}]]) expect(analyticsFlagsRequest(token, identity)).toBeNull();
  });

  it("fall back to today's behaviour for any other answer", () => {
    const [first, second] = ["member-coach-mark", "member-default-view"];
    expect(analyticsFlagsFromResponse({ flags: { [first]: { enabled: true, variant: "test" }, [second]: { enabled: false, variant: "alt" } } })).toEqual({ [first]: "test" });
    expect(analyticsFlagsFromResponse({ featureFlags: { [first]: "test", [second]: NAME, other: "test" } })).toEqual({ [first]: "test" });
    const good = { featureFlags: { [first]: "test" } };
    for (const bad of [null, NAME, {}, { ...good, errorsWhileComputingFlags: true }, { ...good, quotaLimited: ["feature_flags"] }, { flags: { [first]: { enabled: true } } }]) expect(analyticsFlagsFromResponse(bad)).toEqual({});
    expect(analyticsFlagsFromResponse({ ...good, quotaLimited: [], errorsWhileComputingFlags: false })).toEqual({ [first]: "test" });
    expect([analyticsFlagValue({ [first]: "test" }, first), analyticsFlagValue({ [first]: NAME }, first), analyticsFlagValue(null, first), analyticsFlagValue(Object.create({ [first]: "test" }), first), analyticsFlagValue({ other: "x" }, "other"), analyticsFlagValue({}, "toString")]).toEqual(["test", "control", "control", "control", undefined, undefined]);
  });
});

describe("a stored batch", () => {
  const identity = { distinctId: MEMBER, organization: UNION, generation: "g1" };
  const mark = { $ug_member: MEMBER, $ug_organization: UNION, $ug_generation: "g1" };
  const view = (properties = {}) => ({ event: "$pageview", properties: { view: "cases", ...mark, ...properties } });
  const crash = { event: "$exception", properties: { $exception_list: [{ type: "Error" }] } };
  const names = (batch, meta) => sanitizePostHogDiagnosticsBatch(batch, meta).map(({ event }) => event);

  it("sends a usage event only for the worker, union and consent it was captured under", () => {
    const meta = { analyticsIdentity: () => identity };
    expect(names([crash, view()], meta)).toEqual(["$exception", "$pageview"]);
    expect(names([crash, view()])).toEqual(["$exception"]);
    expect(names([view({ $ug_member: "e5".repeat(32) }), view({ $ug_organization: "e5".repeat(32) }), view({ $ug_organization: undefined }), view({ $ug_generation: "g0" }), view({ $ug_generation: undefined }), view({ $ug_member: undefined }), { event: "$pageview" }, null], meta)).toEqual([]);
    expect(names([view({ $ug_member: undefined, $ug_generation: undefined, $ug_organization: undefined })], { analyticsIdentity: () => ({}) })).toEqual([]);
    expect(names([view({ $ug_generation: undefined })], { analyticsIdentity: () => ({ ...identity, generation: undefined }) })).toEqual([]);
    expect(names([view({ $ug_organization: undefined })], { analyticsIdentity: () => ({ ...identity, organization: null }) })).toEqual(["$pageview"]);
    for (const analyticsIdentity of [() => null, () => { throw new Error(NAME); }, NAME]) expect(names([crash, view()], { analyticsIdentity })).toEqual(["$exception"]);
  });

  it("asks for the identity once, holds at most a hundred events and is a list", () => {
    const analyticsIdentity = vi.fn(() => null);
    expect(names([...Array(3).fill(view()), ...Array(150).fill(crash)], { analyticsIdentity })).toHaveLength(97);
    expect(analyticsIdentity).toHaveBeenCalledTimes(1);
    for (const bad of [null, crash, NAME]) expect(sanitizePostHogDiagnosticsBatch(bad)).toEqual([]);
  });
});

describe("the only way out for the server and the phones", () => {
  const crash = { event: "$exception", properties: { $exception_list: [{ type: "Error", value: NAME }] } };
  const answer = { status: 200, ok: true };
  const open = (meta) => { const out = vi.fn(async () => answer); return { out, send: privatePostHogFetch(out, meta) }; };
  const body = (more = {}) => JSON.stringify({ api_key: "phc_public", batch: [crash], ...more });
  const HOST = "https://ph.example.org";

  it("rebuilds the request around the clean batch", async () => {
    const { out, send } = open({ origin: "https://unionground.org" });
    const signal = new AbortController().signal;
    expect(await send(`${HOST}/capture/?ip=1&name=${NAME}`, { method: "PUT", headers: { "X-Name": NAME }, body: body({ sent_at: TIME, name: NAME }), signal, credentials: "include" })).toBe(answer);
    const [[url, request]] = out.mock.calls;
    expect(url).toBe(`${HOST}/batch/`);
    expect({ ...request, body: JSON.parse(request.body) }).toEqual({
      method: "POST", headers: { "Content-Type": "application/json", Origin: "https://unionground.org" }, signal,
      body: { api_key: "phc_public", sent_at: TIME, batch: sanitizePostHogDiagnosticsBatch([crash]) },
    });
  });

  it("reads one event, a batch and bytes alike", async () => {
    const { out, send } = open();
    for (const path of ["/batch", "/batch/", "/capture", "/e/"]) await send(HOST + path, { body: path === "/e/" ? new TextEncoder().encode(body()) : path === "/capture" ? JSON.stringify({ api_key: "phc_public", ...crash }) : body({ sent_at: NAME }) });
    expect(out).toHaveBeenCalledTimes(4);
    for (const [, request] of out.mock.calls) { expect(request.body).not.toContain(NAME); expect(request).toEqual({ method: "POST", headers: { "Content-Type": "application/json" }, body: expect.any(String) }); }
  });

  it.each([
    ["another path", `${HOST}/flags/`, {}], ["a longer path", `${HOST}/batch/x`, {}], ["a path before it", `${HOST}/x/batch/`, {}], ["plain http", "http://ph.example.org/batch/", {}], ["no address", NAME, {}],
    ["a packed body", undefined, { headers: { "Content-Encoding": "gzip" } }], ["broken text", undefined, { body: "{" }], ["no body", undefined, { body: undefined }], ["another kind of body", undefined, { body: { batch: [crash] } }],
    ["no error in it", undefined, { body: body({ batch: [{ event: "$pageview", properties: { NAME } }] }) }], ["no token", undefined, { body: body({ api_key: undefined }) }], ["a token with text", undefined, { body: body({ api_key: `phc ${NAME}` }) }],
  ])("sends nothing for %s", async (_, url = `${HOST}/batch/`, options) => {
    const { out, send } = open();
    const local = await send(url, { body: body(), ...options });
    expect(out).not.toHaveBeenCalled();
    expect([local.status, local.ok, await local.text(), await local.json()]).toEqual([200, true, "{}", {}]);
  });

  it("lets the SDK know when the send failed, and refuses a wrong set-up", async () => {
    await expect(privatePostHogFetch(async () => { throw new TypeError("offline"); })(`${HOST}/batch/`, { body: body() })).rejects.toThrow("offline");
    expect(() => privatePostHogFetch(null)).toThrow(TypeError);
    for (const origin of ["http://unionground.org", "https://unionground.org/m", "https://unionground.org:8443", ""]) expect(() => privatePostHogFetch(vi.fn(), { origin })).toThrow(TypeError);
  });
});

describe("an error report to Sentry", () => {
  const clean = { type: undefined, level: "error", message: "Application error" };
  const place = { lineno: 1, colno: 2, in_app: true };

  it("holds the fixed fields and nothing else", () => {
    const personal = { user: { email: NAME }, request: { url: NAME }, extra: { NAME }, tags: { NAME }, contexts: { NAME }, transaction: NAME, breadcrumbs: [NAME], fingerprint: [NAME], server_name: NAME };
    expect(sanitizeSentryEvent({ ...personal, event_id: HEX, timestamp: 5, platform: "node", level: "fatal", message: NAME, exception: { values: [{ type: "RangeError", value: NAME, stacktrace: { frames: [{ ...place, filename: NAME, function: NAME, vars: { NAME } }] } }] } }))
      .toEqual({ ...clean, event_id: HEX, timestamp: 5, platform: "node", level: "fatal", exception: { values: [{ type: "RangeError", value: "Application error", stacktrace: { frames: [{ ...place, filename: "app:///application" }] } }] } });
    expect(sanitizeSentryEvent({ type: "error", level: NAME, platform: NAME, timestamp: -1, exception: { values: [null, NAME] } })).toEqual(clean);
    for (const event_id of [...around(HEX), "abc", 7]) expect(sanitizeSentryEvent({ event_id, timestamp: NAME, exception: { values: NAME } })).toEqual(clean);
  });

  it("is made from errors only", () => {
    for (const bad of [null, NAME, [], { type: "transaction" }, { type: "replay_event" }, Object.defineProperty({}, "level", { get() { throw new Error(NAME); } })]) expect(sanitizeSentryEvent(bad)).toBeNull();
    expect(sanitizeSentryBreadcrumb({ message: NAME })).toBeNull();
    expect(JSON.stringify(sanitizeSentrySpan({ description: NAME }))).not.toContain(NAME);
    const options = privateSentryOptions();
    expect(options.beforeSendTransaction({ transaction: NAME })).toBeNull();
    expect(options).toMatchObject({ sendDefaultPii: false, tracesSampleRate: 0, tracePropagationTargets: [], replaysSessionSampleRate: 0, replaysOnErrorSampleRate: 0, enableLogs: false, enableMetrics: false, sendClientReports: false, autoSessionTracking: false, maxBreadcrumbs: 0, beforeSend: sanitizeSentryEvent, beforeBreadcrumb: sanitizeSentryBreadcrumb });
  });

  it("holds at most ten errors, fifty places and only real numbers", () => {
    const frames = Array.from({ length: 60 }, (_, lineno) => ({ lineno }));
    const { values } = sanitizeSentryEvent({ exception: { values: Array.from({ length: 12 }, () => ({ type: NAME, stacktrace: { frames } })) } }).exception;
    expect(values).toHaveLength(10);
    expect([values[0].type, values[0].stacktrace.frames.length, values[0].stacktrace.frames[0].lineno]).toEqual(["Error", 50, 10]);
    const kept = (frame) => sanitizeSentryEvent({ exception: { values: [{ stacktrace: { frames: [frame] } }] } }).exception.values[0].stacktrace;
    for (const frame of [null, NAME, {}, { lineno: NAME, colno: -1, in_app: NAME }, { lineno: 1.5, colno: 10_000_001 }]) expect(kept(frame)).toBeUndefined();
    for (const frame of [{ lineno: 0 }, { colno: 10_000_000 }, { in_app: false }]) expect(kept(frame).frames).toEqual([{ ...frame, filename: "app:///application" }]);
  });

  describe("on the wire", () => {
    const { sanitizeSentryEnvelope, privateSentryTransport } = createSentryPrivacy("sentry.javascript.unionground-private-errors");
    const sdk = { name: "sentry.javascript.unionground-private-errors", version: "1.0.0", settings: { infer_ip: "never" } };
    const dsn = `https://${HEX}@o1.ingest.example/42`;
    const wire = (header, items, meta) => sanitizeSentryEnvelope([header, items], meta);
    const item = [{ type: "event", name: NAME }, { event_id: HEX, user: { id: NAME } }];
    const out = { ...clean, event_id: HEX, user: { geo: { lookup: "disabled" } }, sdk };

    it("asks for no location, names no user and drops everything that is no error", () => {
      const others = ["transaction", "session", "attachment", "replay_event", "profile", "client_report", "user_report"].map((type) => [{ type }, { note: NAME }]);
      expect(wire({ event_id: NAME, dsn, sent_at: TIME, trace: { NAME } }, [...others, null, NAME, [{ type: "event" }, null], item], META))
        .toEqual([{ sdk, event_id: HEX, dsn, sent_at: TIME }, [[{ type: "event" }, { ...out, release: RELEASE, environment: "production", tags: { surface: "web" } }]]]);
      expect(wire({}, others)).toBeNull();
    });

    it("leaves out header and metadata values in another shape", () => {
      for (const bad of around(dsn)) expect(wire({ dsn: bad, sent_at: `${TIME} ${NAME}` }, [item], { release: `${RELEASE}x`, environment: NAME, surface: NAME })).toEqual([{ sdk, event_id: HEX }, [[{ type: "event" }, out]]]);
      expect(wire({ dsn: 7, sent_at: `x${TIME}` }, [[{ type: "event" }, {}]], { release: `x${RELEASE}` })[0]).toEqual({ sdk });
      expect(wire(NAME, [item])[0]).toEqual({ sdk, event_id: HEX });
      for (const bad of [null, NAME, [{}], [{}, NAME], [{}, [item], NAME]]) expect(sanitizeSentryEnvelope(bad)).toBeNull();
    });

    it("hands only the clean envelope to the network", async () => {
      const inner = { send: vi.fn(async () => ({ statusCode: 200 })), flush: vi.fn(async () => true) };
      const transport = privateSentryTransport(() => inner, META)({});
      expect(await transport.send([{}, [[{ type: "transaction" }, { NAME }]]])).toEqual({});
      expect(inner.send).not.toHaveBeenCalled();
      expect(await transport.send([{ dsn }, [item]])).toEqual({ statusCode: 200 });
      expect(inner.send).toHaveBeenCalledWith(wire({ dsn }, [item], META));
      expect(await transport.flush(9)).toBe(true);
      expect(inner.flush).toHaveBeenCalledWith(9);
      expect(() => createSentryPrivacy(NAME)).toThrow(TypeError);
    });
  });
});
