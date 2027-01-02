// @vitest-environment node
//
// The small shared checks behind signing in, each asked with the input it must
// not accept. A mutation run on December 24, 2026 could remove every one of
// these lines without a failing test.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  authUserIsBanned, authUserRecoveryLock, getAuthUser, logoutAuthUser, normalizeRecoveryEmail, updateAuthEmail,
} from "../api/_lib/memberSigninRecovery.js";
import {
  boundOAuthState, boundOAuthStateHash, newOAuthStateBinding, oauthStateBindingCookie, readOAuthStateBinding, startOnOtherSiteAddress,
} from "../api/_lib/oauthStateBinding.js";
import { serverCaller } from "../api/_lib/serverCaller.js";
import { totp } from "../api/_lib/totp.js";

// This edition trusts no portal and pins no SAMPLE project, so the suite uses the fictional ones.
vi.mock("../src/lib/trustedBackends.js", async () => (await import("./helpers/fictional-provider.js")).trustedBackendsModule());
vi.mock("../src/lib/sampleBackend.js", async (importOriginal) =>
  (await import("./helpers/b00-pinned-sample-backend.js")).pinnedSampleBackendModule(await importOriginal()));
beforeEach(() => vi.stubEnv("UNIONGROUND_SUPABASE_PROJECT_REF", "psgfictionalproject"));

const USER = "10000000-0000-4000-8000-000000000001";
const OPERATION = "20000000-0000-4000-8000-000000000002";
const answers = (payload, status = 200) => vi.stubGlobal("fetch", vi.fn(async () => ({ ok: status < 300, status, text: async () => (typeof payload === "string" ? payload : JSON.stringify(payload)) })));
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

describe("a recovered sign-in address", () => {
  it("is one plain address, in lower case", () => {
    expect(normalizeRecoveryEmail("  Ana@Example.COM ")).toBe("ana@example.com");
    expect(normalizeRecoveryEmail("a@b.c")).toBe("a@b.c");
    const longest = `${"a".repeat(242)}@example.com`;
    expect(longest).toHaveLength(254);
    expect(normalizeRecoveryEmail(longest)).toBe(longest);
    for (const bad of [null, undefined, "", "a@", "ana", "ana@example", "@example.com", "ana@@example.com", "ana b@example.com", "ana@example.com other@example.com",
      "ana@example.com\nbcc@example.com", `a${longest}`]) expect(normalizeRecoveryEmail(bad), String(bad)).toBeNull();
  });
});

describe("an account under recovery", () => {
  it("is locked only while its end lies ahead", () => {
    vi.useFakeTimers({ now: new Date("2026-12-24T12:00:00Z") });
    expect(authUserIsBanned({ banned_until: "2126-12-24T12:00:00Z" })).toBe(true);
    for (const banned_until of ["2026-12-24T12:00:00Z", "2020-01-01T00:00:00Z", "soon", "", null, undefined]) expect(authUserIsBanned({ banned_until })).toBe(false);
    expect(authUserIsBanned(null)).toBe(false);
  });
  it("names an operation only when the lock is exactly one", () => {
    const locked = (value) => authUserRecoveryLock({ app_metadata: { member_signin_recovery_operation_id: value } });
    expect(locked(OPERATION)).toBe(OPERATION);
    for (const value of [`x${OPERATION}`, `${OPERATION}x`, "", null, true]) expect(locked(value)).toBeNull();
    expect(authUserRecoveryLock({})).toBeNull();
  });
  it("counts as signed out everywhere only when the database says so", async () => {
    for (const [payload, ended] of [[{ ended: true }, true], [{ ended: false }, false], [{}, false], ["null", false], [{ ended: "true" }, false]]) {
      answers(payload);
      expect(await logoutAuthUser("https://db.invalid", "service", USER)).toBe(ended);
    }
    answers({ code: "57014" }, 500);
    await expect(logoutAuthUser("https://db.invalid", "service", USER)).rejects.toThrow();
  });
  it("reads an empty or broken answer as no account, and keeps its status", async () => {
    for (const body of ["", "<html>", "{"]) {
      answers(body, 502);
      expect(await getAuthUser("https://db.invalid", "service", USER)).toEqual({ ok: false, status: 502, payload: null });
      expect(await updateAuthEmail("https://db.invalid", "service", USER, "a@example.com")).toEqual({ ok: false, status: 502, payload: null });
    }
  });
});

describe("the browser that started a calendar or Drive connection", () => {
  const binding = newOAuthStateBinding();
  it("is known by its own cookie only, whole and in its own shape", () => {
    const other = newOAuthStateBinding();
    expect(readOAuthStateBinding({ cookie: `a=1; ug_bind=${binding}; b=2` }, "ug_bind")).toBe(binding);
    expect(readOAuthStateBinding({ cookie: `other=${other}; ug_bind=${binding}` }, "ug_bind")).toBe(binding);
    for (const cookie of [undefined, "", `other=${binding}`, `ug_bind_old=${binding}`, `ug_bind=${binding}x`, `ug_bind=x${binding}`, "ug_bind=", `ug_bind=${binding.slice(1)}`, `ug_bind=${binding.slice(1)}=`]) {
      expect(readOAuthStateBinding({ cookie }, "ug_bind"), cookie).toBe("");
    }
    expect(readOAuthStateBinding(null, "ug_bind")).toBe("");
  });
  it("is part of what the return claims, or nothing is claimed", () => {
    expect(boundOAuthState("state", binding)).toBe(`state.${binding}`);
    for (const [state, value] of [["", binding], ["state", ""], ["state", null], ["state", `${binding}x`], ["state", `x${binding}`]]) expect(boundOAuthState(state, value)).toBe("");
    expect(boundOAuthStateHash("state", binding)).not.toBe(boundOAuthStateHash("state", newOAuthStateBinding()));
  });
  it("starts on the address it returns to", () => {
    const from = (host) => ({ headers: { host } });
    expect(startOnOtherSiteAddress(from("app.unionground.test"), "https://app.unionground.test/api/calendar-oauth")).toBe("");
    expect(startOnOtherSiteAddress(from("unionground.invalid"), "https://app.unionground.test/api/calendar-oauth")).toBe("https://app.unionground.test");
    expect(startOnOtherSiteAddress(from("app.unionground.test"), "not an address")).toBe("");
  });
  it("gets a cookie no script, no other site and no plain connection can read, for ten minutes", () => {
    expect(oauthStateBindingCookie("ug_bind", binding, "https://app.unionground.test/api/calendar-oauth")).toBe(`ug_bind=${binding}; Path=/api/calendar-oauth; Max-Age=600; HttpOnly; Secure; SameSite=Lax`);
    expect(oauthStateBindingCookie("ug_bind", binding, "https://app.unionground.test/x", { clear: true })).toBe("ug_bind=; Path=/x; Max-Age=0; HttpOnly; Secure; SameSite=Lax");
    expect(oauthStateBindingCookie("ug_bind", binding, "broken")).toContain("; Path=/;");
  });
});

describe("a call from our own server", () => {
  it("carries no sign of a browser, not even an empty one", () => {
    expect(serverCaller({ headers: { authorization: "Bearer x", "sec-fetch-mode": "cors" } })).toBe(true);
    for (const name of ["origin", "cookie", "referer", "sec-fetch-site"]) for (const value of ["", "x"]) expect(serverCaller({ headers: { [name]: value } }), name).toBe(false);
  });
  it("is not assumed when the headers cannot be read", () => {
    for (const request of [undefined, null, {}, { headers: null }, { headers: "origin: x" }, { headers: 1 }]) expect(serverCaller(request)).toBe(false);
  });
});

describe("the six digits of an authenticator", () => {
  // The secret of the RFC's own examples, "12345678901234567890", written the way an authenticator takes it.
  const bits = Array.from("1234567890".repeat(2), (sign) => sign.charCodeAt(0).toString(2).padStart(8, "0")).join("");
  const example = bits.match(/.{5}/g).map((five) => "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567"[parseInt(five, 2)]).join("");
  const at = (seconds, secret = example) => totp(secret, { now: seconds * 1000 });
  it("match the published RFC 6238 values", () => {
    for (const [seconds, code] of [[59, "287082"], [1111111109, "081804"], [1234567890, "005924"], [2000000000, "279037"]]) expect(at(seconds)).toBe(code);
    expect([at(30), at(59)]).toEqual([at(59), at(59)]);
    expect(at(60)).not.toBe(at(59));
  });
  it("take the key as people type it, and nothing that is no key", () => {
    expect(at(59, "gezd gnbv\tgy3t  qojq GEZDGNBVGY3TQOJQ==")).toBe("287082");
    expect(at(59, "AAAA")).toMatch(/^\d{6}$/);
    for (const bad of ["", "====", "JBSW1", "JBSW-Y3DP", "JB=SW"]) expect(() => at(59, bad), String(bad)).toThrow("Invalid base32 TOTP secret");
  });
});
