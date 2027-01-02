// @vitest-environment node
import { describe, expect, it } from "vitest";
import { withoutVerdict } from "../api/_lib/http.js";

// #15528: a route answers a refusal only when the database gave one.
describe("withoutVerdict", () => {
  it.each([
    ["a lost supabaseRpc call", new Error("offline")],
    ["a timeout", new DOMException("timed out", "TimeoutError")],
    ["a supabase-js transport failure", { status: 0, code: "" }],
    ["an unreadable success", { status: 200 }],
    ["a request timeout", { status: 408 }],
    ["a throttled call", { status: 429 }],
    ["a gateway failure", { status: 502 }],
    ["a lost database connection", { status: 503, code: "PGRST000" }],
    ["a cancelled statement", { status: 500, code: "57014" }],
    ["a deadlock", { status: 500, code: "40P01" }],
    ["a lock wait", { status: 500, code: "55P03" }],
  ])("is true for %s", (_label, error) => { expect(withoutVerdict(error)).toBe(true); });

  it.each([
    ["an ended session", { status: 401, code: "PGRST301" }],
    ["a refused role", { status: 403, code: "42501" }],
    ["a missing row", { status: 406, code: "PGRST116" }],
    ["invalid input", { status: 400, code: "22023" }],
    ["a raised refusal", { status: 400, code: "P0001" }],
    ["a P0002 delivered as a 500", { status: 500, code: "P0002" }],
    ["a 55000 delivered as a 500", { status: 500, code: "55000" }],
    ["a 55006 delivered as a 500", { status: 500, code: "55006" }],
  ])("is false for %s", (_label, error) => { expect(withoutVerdict(error)).toBe(false); });

  it("reads the status a supabase-js reply carries beside its error", () => {
    expect(withoutVerdict({ code: "42501" }, 403)).toBe(false);
    expect(withoutVerdict({ code: "" }, 0)).toBe(true);
  });
});
