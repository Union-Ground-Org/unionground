// @vitest-environment node
//
// A member's file is only kept when the virus scanner said it is clean. So the
// answer has to come from our own scanner, whole, in time, and with virus
// signatures that are current. Each case is one way to get a "clean" that
// nobody should believe.
import { createHash, generateKeyPairSync } from "node:crypto";
import { EventEmitter } from "node:events";
import { describe, expect, it, vi } from "vitest";
import { scanPrivateFileWithClamd } from "../api/_lib/privateFileScanner.js";
import { observePrivateFilePublisher, signatureFreshness } from "../api/_lib/privateFileSignaturePolicy.js";

const { publicKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
const PIN = createHash("sha256").update(publicKey.export({ type: "spki", format: "der" })).digest("base64");
const VERSION = "ClamAV 1.5.4/28113/Fri Sep  4 06:25:45 2026";
const BUILT = Date.parse("2026-09-04T06:25:45Z");
const HOUR = 3600000;
const CONFIG = { host: "scanner.example.test", port: 3310, ca: "ca", cert: "cert", key: "key", expectedSpki: PIN, engineMin: "1.5.4" };

// A scanner that answers one command per connection with the reply it is given.
function scanner({ version = `${VERSION}\0`, verdict = "stream: OK\0", certificate = () => ({ publicKey }), silent = false } = {}) {
  const sent = [];
  const connect = vi.fn(() => {
    const socket = Object.assign(new EventEmitter(), {
      getPeerX509Certificate: certificate,
      destroy: vi.fn(),
      write(payload) {
        sent.push(payload.subarray(0, payload.indexOf(0)).toString());
        if (silent) return;
        setImmediate(() => { socket.emit("data", Buffer.from(sent.at(-1) === "zVERSION" ? version : verdict)); socket.emit("end"); });
      },
    });
    setImmediate(() => socket.emit("secureConnect"));
    return socket;
  });
  return { connect, sent };
}
const scan = (peer, options = {}) => scanPrivateFileWithClamd(Buffer.from("synthetic"), { config: CONFIG, connect: peer.connect, now: () => BUILT + HOUR, ...options });
const refusal = (name) => ({ message: `private-file-scanner-${name}` });

describe("the scanner that is asked", () => {
  it("is reached over a checked, current connection only", async () => {
    const peer = scanner();
    expect(await scan(peer)).toMatchObject({ verdict: "clean", scannerSpki: PIN });
    expect(peer.connect).toHaveBeenCalledTimes(3);
    for (const [connection] of peer.connect.mock.calls) {
      expect(connection).toEqual({ host: CONFIG.host, port: 3310, servername: CONFIG.host, ca: "ca", cert: "cert", key: "key", rejectUnauthorized: true, minVersion: "TLSv1.2" });
    }
  });

  it.each([
    ["a pin with something behind it", { expectedSpki: `${PIN}x` }],
    ["a pin that is a list", { expectedSpki: [PIN] }],
    ["a lowest version with something behind it", { engineMin: "1.5.4-beta" }],
    ["a lowest version that is a list", { engineMin: ["1.5.4"] }],
    ["a blank key", { key: " " }],
  ])("is not asked with %s", async (_case, wrong) => {
    const peer = scanner();
    await expect(scan(peer, { config: { ...CONFIG, ...wrong } })).rejects.toMatchObject(refusal("configuration"));
    expect(peer.connect).not.toHaveBeenCalled();
  });

  it.each([
    ["shows a certificate without a key", () => ({})],
    ["shows a key that cannot be read", () => ({ publicKey: { export() { throw new Error("no"); } } })],
  ])("is not told anything when it %s", async (_case, certificate) => {
    const peer = scanner({ certificate });
    await expect(scan(peer)).rejects.toMatchObject(refusal("identity"));
    expect(peer.sent).toEqual([]);
  });

  it.each([0, -1, 30001, 12.5, "20000"])("has a sensible time to answer, not %s", async (timeoutMs) => {
    const peer = scanner();
    await expect(scan(peer, { timeoutMs })).rejects.toMatchObject(refusal("configuration"));
    expect(peer.connect).not.toHaveBeenCalled();
  });

  it("counts as unavailable when it cannot be reached or the request was given up", async () => {
    const gone = { connect: () => { throw new Error("no route"); } };
    await expect(scan(gone)).rejects.toMatchObject({ ...refusal("unavailable"), scanPhase: "initial-version", replyStarted: false });
    const peer = scanner();
    await expect(scan(peer, { signal: AbortSignal.abort() })).rejects.toMatchObject(refusal("unavailable"));
    expect(peer.connect).not.toHaveBeenCalled();
    const [slow, stop] = [scanner({ silent: true }), new AbortController()];
    const pending = scan(slow, { signal: stop.signal });
    setImmediate(() => stop.abort());
    await expect(pending).rejects.toMatchObject(refusal("unavailable"));
    expect(slow.connect).toHaveBeenCalledTimes(1);
  });

  it("may be a newer version with longer numbers", async () => {
    expect(await scan(scanner({ version: `${VERSION.replace("1.5.4", "10.50.40")}\0` }), { config: { ...CONFIG, engineMin: "10.50.40" } })).toMatchObject({ engine: "ClamAV 10.50.40", verdict: "clean" });
    await expect(scan(scanner({ version: `${VERSION.replace("1.5.4", "10.50.39")}\0` }), { config: { ...CONFIG, engineMin: "10.50.40" } })).rejects.toMatchObject(refusal("engine"));
  });
});

describe("the scanner's answer", () => {
  it.each([
    ["is longer than any real one", `stream: ${"a".repeat(4096)} FOUND\0`, "invalid-reply"],
    ["is only an end sign", "\0", "invalid-reply"],
    ["has no end sign", "stream: OK", "invalid-reply"],
    ["ends twice", "stream: OK\0\0", "invalid-reply"],
    ["holds a second answer", "stream: OK\0stream: Test FOUND\0", "invalid-reply"],
    ["holds a control sign", "stream: OK\x01\0", "invalid-reply"],
    ["holds a sign outside plain text", Buffer.from("stream: OK\x80\0", "latin1"), "invalid-reply"],
    ["has something in front", "xstream: Test FOUND\0", "invalid-verdict"],
    ["has something behind", "stream: Test FOUND?\0", "invalid-verdict"],
    ["says neither", "stream: \0", "invalid-verdict"],
  ])("is no answer when it %s", async (_case, verdict, reason) => {
    await expect(scan(scanner({ verdict }))).rejects.toMatchObject(refusal(reason));
  });

  it.each([["in front", `x${VERSION}\0`], ["behind", `${VERSION}?\0`]])("names no version when something stands %s", async (_case, version) => {
    const peer = scanner({ version });
    await expect(scan(peer)).rejects.toMatchObject(refusal("invalid-version"));
    expect(peer.sent).toEqual(["zVERSION"]);
  });

  it("is not trusted with old signatures when the proof for them came too late", async () => {
    const peer = scanner();
    const now = () => BUILT + 49 * HOUR;
    const proof = { version: 28113, expiresAt: new Date(BUILT + 50 * HOUR).toISOString() };
    const slow = () => new Promise((resolve) => { setTimeout(() => resolve(proof), 1200); });
    await expect(scan(peer, { now, timeoutMs: 1000, getSignatureObservation: slow })).rejects.toMatchObject(refusal("stale-signatures"));
    expect(peer.sent).toEqual(["zVERSION"]);
    expect(await scan(scanner(), { now, getSignatureObservation: async () => proof })).toMatchObject({ verdict: "clean" });
  });
});

describe("the age of the signatures", () => {
  const proof = (hours, version = 7) => ({ version, expiresAt: new Date(BUILT + hours * HOUR).toISOString() });

  it.each([
    ["ordinary", 7, 47.9, undefined],
    ["unverified", 7, 48, undefined],
    ["unverified", 7, 49, proof(49)],
    ["unverified", 7, 49, proof(50, 8)],
    ["unverified", 7, 49, { version: 7, expiresAt: "soon" }],
    ["publishing-gap", 7, 49, proof(50)],
    ["over-cap", 7, 168, proof(200)],
    ["invalid", 0, 1, undefined],
    ["invalid", 1.5, 1, undefined],
    ["invalid", "7", 1, undefined],
    ["invalid", 7, -1, undefined],
    ["invalid", 7, Number.NaN, undefined],
  ])("is %s for version %s after %s hours", (state, version, hours, observation) => {
    expect(signatureFreshness(version, BUILT, BUILT + hours * HOUR, observation)).toBe(state);
  });
});

describe("what the publisher says is current", () => {
  const NOW = Date.parse("2026-11-27T12:20:00Z");
  const seconds = Math.floor(NOW / 1000);
  const text = (published = seconds - 60, version = "28194") => `1.4.7:63:${version}:${published}:1:90:49192:339`;
  const record = (change = {}) => ({ type: 16, name: "current.cvd.clamav.net", TTL: 1800, data: text(), ...change });
  const reply = (answer = record(), change = {}) => () => Response.json({ Status: 0, Answer: [answer], ...change });
  const observe = (first, second = first) => {
    const fetchAnswer = vi.fn().mockImplementationOnce(async () => first()).mockImplementationOnce(async () => second());
    return observePrivateFilePublisher({ now: () => NOW, fetchAnswer });
  };
  const nothing = { version: null, highestReport: null, publishedAt: null, expiresAt: null, reason: "unavailable" };

  it("counts when both places say the same", async () => {
    expect(await observe(reply())).toEqual({ version: 28194, highestReport: 28194, publishedAt: new Date((seconds - 60) * 1000).toISOString(), expiresAt: new Date(NOW + 600000).toISOString(), reason: "agreed" });
    expect(await observe(reply(record({ data: text().replace("1.4.7", "10.40.70") })))).toMatchObject({ version: 28194, reason: "agreed" });
  });

  it("is only a warning when one place alone says it", async () => {
    const down = () => new Response("", { status: 503 });
    expect(await observe(down, reply())).toEqual({ ...nothing, highestReport: 28194 });
    expect(await observe(reply(), down)).toEqual({ ...nothing, highestReport: 28194 });
  });

  it.each([
    ["a failed look-up", reply(record(), { Status: 3 })],
    ["an answer that is no list", reply(record(), { Answer: record() })],
    ["an error page with a good text", () => Response.json({ Status: 0, Answer: [record()] }, { status: 500 })],
    ["an empty page", () => new Response(null, { status: 200 })],
    ["a good text in a page that is far too long", () => new Response(`${JSON.stringify({ Status: 0, Answer: [record()] })}${" ".repeat(4096)}`)],
    ["a time to live below zero", reply(record({ TTL: -1 }))],
    ["no name", reply(record({ name: undefined }))],
    ["no text", reply(record({ data: 7 }))],
    ["something in front of the text", reply(record({ data: `x${text()}` }))],
    ["something behind the text", reply(record({ data: `${text()}x` }))],
    ["a quoted text with something in front", reply(record({ data: `1"${text()}"` }))],
    ["a quoted text with something behind", reply(record({ data: `"${text()}":1` }))],
    ["a version that no number can hold", reply(record({ data: text(seconds - 60, "99999999999999999999") }))],
    ["a date in the future", reply(record({ data: text(seconds + 301) }))],
    ["a date twelve hours old", reply(record({ data: text(seconds - 43200) }))],
  ])("does not count with %s", async (_case, wrong) => {
    expect(await observe(wrong)).toEqual(nothing);
  });
});
