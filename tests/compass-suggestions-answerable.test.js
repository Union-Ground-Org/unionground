// @vitest-environment jsdom
// BUG-UNIONGROUND-COMPASS-DEFAULT-SUGGESTIONS-REFUSED-20261211 (#14106) and
// ledger 1694: someone asked an admin default, "How's org health
// trending?", and the constitution question, and Compass answered "I don't
// have a verified source". The website offers a suggestion only when Compass
// can answer it: a figures question with "Our numbers", any other only when
// Compass's own question path grounds it (tests/compass-suggestion-check.test.js
// covers the server's side of that check).
import { readFileSync } from "node:fs";
import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { classifyDataTopics } from "../src/features/compass/dataTopics.js";
import { DEFAULT_SUGGESTED_QUESTIONS, groundedSuggestions, suggestionsToCheck } from "../src/features/compass/suggestedQuestions.js";
import { useGroundedSuggestions } from "../src/features/compass/useGroundedSuggestions.js";
import { requestSuggestionCheck } from "../src/lib/guideApi.js";

const figures = DEFAULT_SUGGESTED_QUESTIONS.admin.filter((question) => classifyDataTopics(question).length);
const arbitration = "What does the contract say about arbitration?";
const session = { access_token: "member-token", user: { id: "member-a" } };
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

function serve(grounded) {
  const fetcher = vi.fn(async (_url, init) => {
    const { questions } = JSON.parse(init.body);
    const answer = typeof grounded === "function" ? grounded(questions) : grounded;
    if (answer instanceof Error) return { ok: false, status: 503, json: async () => ({ code: "retrieval_unavailable" }) };
    return { ok: true, status: 200, json: async () => ({ grounded: answer }) };
  });
  vi.stubGlobal("fetch", fetcher);
  return fetcher;
}

describe("Compass offers only suggestions it can answer (#14106)", () => {
  it("reproduces the owner's refusals: nothing is offered until the question path grounds it", () => {
    for (const role of ["member", "steward", "admin"]) {
      expect(groundedSuggestions(DEFAULT_SUGGESTED_QUESTIONS[role], { staffDataAvailable: false, grounded: null })).toEqual([]);
      expect(groundedSuggestions(DEFAULT_SUGGESTED_QUESTIONS[role], { staffDataAvailable: false, grounded: new Set() })).toEqual([]);
    }
  });

  it("offers figures questions with Our numbers, without checking them", () => {
    expect(figures).toContain("How's org health trending?");
    expect(groundedSuggestions(DEFAULT_SUGGESTED_QUESTIONS.admin, { staffDataAvailable: true, grounded: null })).toEqual(figures);
    expect(suggestionsToCheck(DEFAULT_SUGGESTED_QUESTIONS.admin, { staffDataAvailable: true })).toEqual(DEFAULT_SUGGESTED_QUESTIONS.admin.filter((question) => !figures.includes(question)));
  });

  it("leaves no list alone: null (demo, no configuration) passes through, blanks and non-strings are dropped", () => {
    expect(groundedSuggestions(null, {})).toBeNull();
    expect(suggestionsToCheck(null)).toEqual([]);
    expect(groundedSuggestions(["  ", "", 42, arbitration], { grounded: new Set(["  ", arbitration]) })).toEqual([arbitration]);
  });

  it("asks /api/guide as the worker and keeps only questions it sent", async () => {
    const fetcher = serve([arbitration, "Not asked?"]);
    await expect(requestSuggestionCheck(session, [arbitration])).resolves.toEqual([arbitration]);
    expect(fetcher).toHaveBeenCalledWith("/api/guide", expect.objectContaining({ method: "POST", body: JSON.stringify({ mode: "suggestion_check", questions: [arbitration] }) }));
    expect(fetcher.mock.calls[0][1].headers.Authorization).toBe("Bearer member-token");
    await expect(requestSuggestionCheck(session, [])).resolves.toEqual([]);
    await expect(requestSuggestionCheck(null, [arbitration])).rejects.toThrow();
    serve(new Error("down"));
    await expect(requestSuggestionCheck(session, [arbitration])).rejects.toThrow();
    serve("not a list");
    await expect(requestSuggestionCheck(session, [arbitration])).rejects.toThrow();
  });

  it("offers only what the check grounds, nothing while it runs or after it fails, and checks again for a new scope", async () => {
    let finish;
    const fetcher = vi.fn(() => new Promise((resolve) => { finish = resolve; }));
    vi.stubGlobal("fetch", fetcher);
    const list = [arbitration, "How do I file a grievance?"];
    const { result, rerender } = renderHook((props) => useGroundedSuggestions(props.list, props.options), {
      initialProps: { list, options: { session, scopeKey: "member-a:org-a:t", staffDataAvailable: false } },
    });
    await act(async () => { await Promise.resolve(); });
    expect(result.current).toEqual([]);
    expect(fetcher).toHaveBeenCalledTimes(1);
    await act(async () => { finish({ ok: true, status: 200, json: async () => ({ grounded: [arbitration] }) }); });
    expect(result.current).toEqual([arbitration]);
    serve(new Error("down"));
    rerender({ list, options: { session, scopeKey: "member-a:org-b:t", staffDataAvailable: false } });
    expect(result.current).toEqual([]);
    await act(async () => { await Promise.resolve(); });
    expect(result.current).toEqual([]);
    const closed = serve([arbitration]);
    rerender({ list, options: { session, scopeKey: null, staffDataAvailable: false } });
    expect(result.current).toEqual([]);
    expect(closed).not.toHaveBeenCalled();
  });

  it("checks again after a hat round trip with the same list before offering the prior result", async () => {
    const list = [arbitration];
    serve(list);
    const { result, rerender } = renderHook(scopeKey => useGroundedSuggestions(list, { session, scopeKey }),
      { initialProps: "a:member" });
    await act(async () => {});
    expect(result.current).toEqual(list);
    const delayed = Promise.withResolvers();
    vi.stubGlobal("fetch", vi.fn(() => delayed.promise));
    rerender("a:admin");
    await act(async () => {});
    expect(result.current).toEqual([]);
    serve([]);
    rerender("a:member");
    expect(result.current).toEqual([]);
    await act(async () => { delayed.resolve({ ok: true, status: 200, json: async () => ({ grounded: list }) }); });
    expect(result.current).toEqual([]);
  });

  it("is applied where the website hands Compass its suggestions", () => {
    const app = readFileSync("src/App.jsx", "utf8");
    expect(app).toContain("const compassSuggestions = useGroundedSuggestions(demoActive ? null : suggestedQuestionsFor(compassConfiguration");
    expect(app).toContain('JSON.stringify([compassScopeKey, data.member.chapterId, selectedStaffHatAuthorized ? selectedStaffHat : "member"])');
    expect(app).toContain("suggestions={demoActive ? null : compassSuggestions}");
    // #15855: no suggestion and no notice about case figures for an Advisor, Admin or President.
    expect(app).toContain("const compassCaseFigures = rolesHaveCaseFigures(data?.roles);");
    expect(app).toContain("    caseFigures: compassCaseFigures,\n");
    expect(app).toContain("tr, { caseFigures: compassCaseFigures })");
  });
});
