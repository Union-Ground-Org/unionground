import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { getMyCaseHasSteward } from "../src/lib/caseworkApi.js";
import { CasesView } from "../src/views/CasesView.jsx";

afterEach(() => window.history.replaceState({}, "", "/"));

// #14158 (AS3): the member's own case says who their Steward is now, and that a
// change of Steward loses nothing.
const open = (lang, over = {}, caseworkApi = null) => {
  window.history.replaceState({}, "", "/m/cases");
  const item = { id: "case-1", reference: "GR-2026-30", title: "Overtime", status: "active", step: "Intake", updates: [], files: [], ...over };
  render(<LanguageProvider lang={lang}><CasesView data={{ cases: [item] }} caseworkApi={caseworkApi} desktop /></LanguageProvider>);
  fireEvent.click(screen.getAllByRole("button", { name: /Overtime/ })[0]);
  return screen.getByRole("dialog");
};

it.each([
  ["en", "Ana Ruiz is your committee member for this issue now. If that changes, the steps, deadlines, notes and documents stay on the issue, and your new committee member can read them."],
  ["es", "Ana Ruiz es ahora tu miembro del comité en este asunto. Si eso cambia, los pasos, los plazos, las notas y los documentos se quedan en el asunto, y la próxima persona que sea tu miembro del comité puede leerlos."],
])("names the worker's Steward in plain words (%s)", (lang, words) => {
  expect(open(lang, { stewardName: "Ana Ruiz" })).toHaveTextContent(words);
});

it.each([
  ["with no Steward yet", {}],
  ["with only a Campaign lead", { coordinatorName: "Jo Park" }],
  ["on a closed issue", { stewardName: "Ana Ruiz", status: "resolved" }],
])("makes no promise %s", (_, over) => {
  expect(open("en", over)).not.toHaveTextContent(/is your committee member for this issue now/);
});

it("waits for the server to say that an account is behind the name, and says nothing when it is gone or cannot be asked", async () => {
  const words = /is your committee member for this issue now/;
  for (const [answer, shown] of [[async () => true, true], [async () => false, false], [async () => { throw new Error("offline"); }, false]]) {
    const getMyCaseHasSteward = vi.fn(answer);
    const dialog = open("en", { stewardName: "Ana Ruiz" }, { getMyCaseHasSteward });
    expect(dialog).not.toHaveTextContent(words);
    await act(async () => {});
    expect(getMyCaseHasSteward).toHaveBeenCalledExactlyOnceWith("case-1");
    if (shown) expect(dialog).toHaveTextContent(words); else expect(dialog).not.toHaveTextContent(words);
    cleanup();
  }
});

it("asks for the account on the case, never for the name", async () => {
  const query = { select: vi.fn(() => query), eq: vi.fn(() => query), maybeSingle: vi.fn() };
  const client = { from: vi.fn(() => query) };
  for (const [data, expected] of [[{ steward_user_id: "s1" }, true], [{ steward_user_id: null }, false], [null, false]]) {
    query.maybeSingle.mockResolvedValueOnce({ data, error: null });
    expect(await getMyCaseHasSteward(client, "case-1")).toBe(expected);
  }
  expect(client.from).toHaveBeenCalledWith("member_cases");
  expect(query.select).toHaveBeenCalledWith("steward_user_id");
  expect(query.eq).toHaveBeenCalledWith("id", "case-1");
  query.maybeSingle.mockResolvedValueOnce({ data: null, error: { code: "57014", message: "x" } });
  await expect(getMyCaseHasSteward(client, "case-1")).rejects.toThrow();
});
