// @vitest-environment node
//
// The sealed values that carry a password reset from step to step: each opens
// only as what it is, only for its time and only with the server's own key.
// And what an admin's reset of a member's second step tells the admin.
import { createCipheriv, randomBytes } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { normalizeResetEmail, openResetState, openResetTicket, RESET_ACCOUNT, resetAccountTag, resetStateKey, resetTicketKey, sealResetState, sealResetTicket, usableResetOrigin } from "../api/_lib/passwordReset.js";
import { resetMemberMfa } from "../src/lib/adminMfaApi.js";

const SERVER = "server-key-of-some-length";
const NOW = Date.UTC(2026, 11, 24, 9);
const [ANA, FACTOR] = ["1", "2"].map((end) => `10000000-0000-4000-8000-00000000000${end}`);
const TOKEN = "ab".repeat(28);
const ticketKey = resetTicketKey(SERVER);
const stateKey = resetStateKey(SERVER);
const state = { accessToken: "access", userId: ANA, factorId: FACTOR, mode: "challenge" };
// Sealed with the right key, whatever the content: shows that the content is checked too.
const forge = (key, prefix, payload) => { const iv = randomBytes(12); const cipher = createCipheriv("aes-256-gcm", key, iv); const text = typeof payload === "string" ? payload : JSON.stringify(payload); return `${prefix}.${iv.toString("base64url")}.${Buffer.concat([cipher.update(text, "utf8"), cipher.final(), cipher.getAuthTag()]).toString("base64url")}`; };
const LATER = Math.floor(NOW / 1000) + 60;

describe("a sealed reset value", () => {
  it("opens for what it was made for", () => {
    expect(openResetTicket(ticketKey, sealResetTicket(ticketKey, TOKEN, NOW), NOW)).toBe(TOKEN);
    expect(openResetState(stateKey, sealResetState(stateKey, state, NOW), NOW)).toEqual(state);
    expect(sealResetTicket(ticketKey, TOKEN, NOW)).not.toContain(TOKEN);
  });

  it("opens for nothing else", () => {
    const ticket = sealResetTicket(ticketKey, TOKEN, NOW);
    const sealed = sealResetState(stateKey, state, NOW);
    expect(openResetTicket(stateKey, ticket, NOW)).toBeNull();
    expect(openResetState(ticketKey, sealed, NOW)).toBeNull();
    expect(openResetTicket(resetTicketKey(`${SERVER}2`), ticket, NOW)).toBeNull();
    expect(openResetTicket(null, ticket, NOW)).toBeNull();
    const [, iv, body] = ticket.split(".");
    const flipped = body.startsWith("A") ? `B${body.slice(1)}` : `A${body.slice(1)}`;
    for (const bad of [undefined, null, "", "t1", TOKEN, `v1.${iv}.${body}`, `x${ticket}`, `${ticket}.`, `t1.${iv}`, `t1.${iv}.${flipped}`, `t1.${iv.slice(1)}A.${body}`, `t1.${iv}.${"A".repeat(24)}`, `t1.${iv}.${"A".repeat(20)}`]) expect(openResetTicket(ticketKey, bad, NOW), String(bad)).toBeNull();
  });

  it("ends with its time", () => {
    const ticket = sealResetTicket(ticketKey, TOKEN, NOW);
    const minutes = (n) => NOW + n * 60_000;
    expect([openResetTicket(ticketKey, ticket, minutes(14)), openResetTicket(ticketKey, ticket, minutes(16))]).toEqual([TOKEN, null]);
    const at = (x) => openResetTicket(ticketKey, forge(ticketKey, "t1", { t: TOKEN, x }), NOW);
    expect([at(LATER), at(Math.floor(NOW / 1000) + 1), at(Math.floor(NOW / 1000)), at(String(LATER)), at(LATER + 0.5), at(undefined)]).toEqual([TOKEN, TOKEN, null, null, null, null]);
  });

  it("holds only what the next step can use", () => {
    for (const t of [undefined, "", TOKEN.slice(1), `${TOKEN}a`, `x${TOKEN}`, TOKEN.toUpperCase()]) expect(openResetTicket(ticketKey, forge(ticketKey, "t1", { t, x: LATER }), NOW)).toBeNull();
    const sealed = (more) => openResetState(stateKey, forge(stateKey, "v1", { a: "access", u: ANA, f: FACTOR, m: "enroll", x: LATER, ...more }), NOW);
    expect(sealed()).toEqual({ ...state, mode: "enroll" });
    for (const more of [{ a: "" }, { a: 7 }, { u: "x" }, { u: `${ANA}x` }, { u: `x${ANA}` }, { f: null }, { m: "skip" }, { m: undefined }]) expect(sealed(more), JSON.stringify(more)).toBeNull();
    for (const text of ["not json", "null", "[]", "7"]) expect(openResetState(stateKey, forge(stateKey, "v1", text), NOW)).toBeNull();
  });

  it("needs a real server key", () => {
    for (const key of [undefined, null, "", "short", 7]) expect([resetStateKey(key), resetTicketKey(key), resetAccountTag(key, ANA)]).toEqual([null, null, null]);
    expect(resetStateKey(SERVER).equals(resetTicketKey(SERVER))).toBe(false);
  });
});

describe("around the reset link", () => {
  it("an account's tag names the same account and shows nothing of it", () => {
    const tag = resetAccountTag(SERVER, ANA);
    expect(tag).toMatch(RESET_ACCOUNT);
    expect(resetAccountTag(SERVER, ANA.toUpperCase())).toBe(tag);
    expect([resetAccountTag(SERVER, FACTOR), resetAccountTag(`${SERVER}2`, ANA)]).not.toContain(tag);
    for (const bad of [undefined, "", "x", `${ANA}x`, `x${ANA}`]) expect(resetAccountTag(SERVER, bad)).toBeNull();
    for (const bad of [`${tag}x`, `x${tag}`, tag.slice(1)]) expect(bad).not.toMatch(RESET_ACCOUNT);
  });

  it("an address is one address", () => {
    expect(normalizeResetEmail(" Ana@Example.invalid ")).toBe("ana@example.invalid");
    for (const bad of [undefined, null, "", "ana", "a na@example.invalid", "ana@example", "ana@example.invalid ben@example.invalid", "ana@@example.invalid", `${"a".repeat(250)}@example.invalid`]) expect(normalizeResetEmail(bad)).toBe("");
  });

  it("the site's address is a bare one", () => {
    expect(usableResetOrigin("https://unionground.org")).toBe(true);
    for (const bad of [undefined, "", "unionground.org", "https://unionground.org/", "https://unionground.org/m", "https://user@unionground.org"]) expect(usableResetOrigin(bad)).toBe(false);
  });
});

describe("an admin's reset of a member's second step", () => {
  afterEach(() => vi.unstubAllGlobals());
  const reset = (answer, session = { access_token: "admin" }) => { const fetched = vi.fn(async () => answer); vi.stubGlobal("fetch", fetched); return resetMemberMfa(session, ANA).then((value) => ({ value, fetched })); };

  it("is asked for as the admin and tells what was done", async () => {
    const { value, fetched } = await reset(Response.json({ removed: 2, audited: true, notified: true }));
    expect(value).toEqual({ removed: 2, audited: true, notified: true });
    expect(fetched).toHaveBeenCalledWith("/api/admin-mfa-reset", { method: "POST", headers: { Authorization: "Bearer admin", "Content-Type": "application/json" }, body: JSON.stringify({ userId: ANA }) });
  });

  it("never claims a notice or a record that did not happen", async () => {
    expect((await reset(Response.json({}))).value).toEqual({ removed: 0, audited: true, notified: false });
    expect((await reset(Response.json({ removed: "x", audited: false, notified: "true" }))).value).toEqual({ removed: 0, audited: false, notified: false });
    expect((await reset(new Response("not json"))).value).toEqual({ removed: 0, audited: true, notified: false });
  });

  it("fails loudly, with what was already removed", async () => {
    await expect(reset(Response.json({ error: "scope", removed: 1, total: 2 }, { status: 403 }))).rejects.toMatchObject({ message: "scope", code: "scope", removed: 1, total: 2 });
    await expect(reset(new Response("down", { status: 502 }))).rejects.toMatchObject({ message: "reset-failed", code: undefined, status: 502, removed: 0, total: 0 });
    for (const session of [null, {}, { access_token: "" }]) await expect(reset(Response.json({}), session)).rejects.toMatchObject({ code: "unauthenticated" });
  });
});
