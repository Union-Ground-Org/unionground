import { afterEach, describe, expect, it, vi } from "vitest";
import { resetMemberMfa } from "../src/lib/adminMfaApi.js";
import { failedSaveKey } from "../src/lib/lostReply.js";

const session = { access_token: "fixture" };
const answer = (status, json) => vi.stubGlobal("fetch", vi.fn(async () => ({ ok: false, status, json })));

afterEach(() => vi.unstubAllGlobals());

describe("two-step reset client (#15804)", () => {
  it.each([502, 504])("gives a %i that is not our reply no code, because the reset may have gone through", async (status) => {
    answer(status, async () => { throw new Error("a page"); });
    const error = await resetMemberMfa(session, "u1").catch((reason) => reason);
    expect(error).toBeInstanceOf(Error);
    expect(error).toMatchObject({ code: undefined, status, removed: 0, total: 0 });
  });

  it.each([
    ["an error object", { error: { code: "504", message: "An error occurred" } }],
    ["another service's words", { error: "Bad Gateway" }],
    ["null", null],
    ["no error", {}],
  ])("gives a gateway's JSON no code either: %s", async (_name, body) => {
    answer(504, async () => body);
    const error = await resetMemberMfa(session, "u1").catch((reason) => reason);
    expect(error).toMatchObject({ message: "reset-failed", code: undefined, status: 504, removed: 0, total: 0 });
  });

  it("keeps our own refusal and what a partial reset says", async () => {
    answer(403, async () => ({ error: "not-permitted" }));
    await expect(resetMemberMfa(session, "u1")).rejects.toMatchObject({ code: "not-permitted", status: undefined });
    answer(500, async () => ({ error: "partial-reset", removed: 1, total: 2 }));
    await expect(resetMemberMfa(session, "u1")).rejects.toMatchObject({ code: "partial-reset", removed: 1, total: 2 });
  });

  it("lets the page tell our own refusal from a reply that never came", async () => {
    const said = async () => failedSaveKey(await resetMemberMfa(session, "u1").catch((reason) => reason), "admin.mfaResetFailed");
    for (const code of ["not-configured", "auth-service-unavailable"]) {
      answer(503, async () => ({ error: code }));
      expect(await said(), code).toBe("admin.mfaResetFailed");
    }
    answer(503, async () => { throw new Error("a page"); });
    expect(await said()).toBe("offline.unconfirmed");
  });
});
