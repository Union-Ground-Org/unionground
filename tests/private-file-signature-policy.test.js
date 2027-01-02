// @vitest-environment node
import { expect, it, vi } from "vitest";
import { observePrivateFilePublisher } from "../api/_lib/privateFileSignaturePolicy.js";

const now = Date.parse("2026-11-27T12:20:00Z");
const newRecord = Math.floor((now - 60000) / 1000);
const owner = "current.cvd.clamav.net";
const response = (data, name = owner) => Response.json({
  Status: 0, AD: false, Answer: [{ type: 16, name, TTL: 1800, data }],
});

it("uses the fixed HTTPS resolvers and tolerates quoted and bare TXT forms", async () => {
  const data = `1.4.7:63:28194:${newRecord}:1:90:49192:339`;
  const fetchAnswer = vi.fn().mockResolvedValueOnce(response(data, owner + ".")).mockResolvedValueOnce(response(`"${data}"`));
  const observation = await observePrivateFilePublisher({ now: () => now, fetchAnswer });
  expect(observation).toMatchObject({
    version: 28194, highestReport: 28194, reason: "agreed", expiresAt: new Date(now + 600000).toISOString(),
  });
  expect(fetchAnswer.mock.calls.map(([url]) => new URL(url).hostname)).toEqual(["dns.google", "cloudflare-dns.com"]);
  for (const [url, options] of fetchAnswer.mock.calls) {
    expect(new URL(url).searchParams.get("name")).toBe(owner);
    expect(options).toMatchObject({ cache: "no-store", redirect: "error" });
  }
});

const signedAnswer = (txtCount) => Response.json({
  Status: 0, AD: false, Answer: [
    { type: 46, name: owner, TTL: 1800, data: "signed record fixture" },
    ...Array.from({ length: txtCount }, () => ({
      type: 16, name: owner, TTL: 1800, data: `1.4.7:63:28194:${newRecord}:1:90:49192:339`,
    })),
  ],
});

it("uses the sole TXT alongside companion signature records", async () => {
  await expect(observePrivateFilePublisher({ now: () => now, fetchAnswer: async () => signedAnswer(1) }))
    .resolves.toMatchObject({ version: 28194, highestReport: 28194, reason: "agreed" });
});

it("refuses two TXT records even with a valid companion signature record", async () => {
  await expect(observePrivateFilePublisher({ now: () => now, fetchAnswer: async () => signedAnswer(2) }))
    .resolves.toMatchObject({ version: null, highestReport: null, reason: "unavailable" });
});

it("retains a valid higher answer without granting agreement", async () => {
  const fetchAnswer = vi.fn()
    .mockResolvedValueOnce(response(`1.4.7:63:28195:${newRecord}:1:90:49192:339`))
    .mockResolvedValueOnce(response(`1.4.7:63:28194:${newRecord}:1:90:49192:339`));
  await expect(observePrivateFilePublisher({ now: () => now, fetchAnswer }))
    .resolves.toMatchObject({ version: null, highestReport: 28195, expiresAt: null, reason: "disagreement" });
});

it("refuses bad DNS status, owner, oversized body, expired publication and transport", async () => {
  const data = `1.4.7:63:28194:${newRecord}:1:90:49192:339`;
  const responses = [
    () => Response.json({ Status: 2 }),
    () => response(data, "another.example"),
    () => new Response(" ".repeat(5000)),
    () => response(`1.4.7:63:28194:${newRecord - 43200}:1:90:49192:339`),
    () => { throw new Error("timed out"); },
  ];
  for (const fetchAnswer of responses) {
    await expect(observePrivateFilePublisher({ now: () => now, fetchAnswer }))
      .resolves.toMatchObject({ version: null, highestReport: null, expiresAt: null, reason: "unavailable" });
  }
});
