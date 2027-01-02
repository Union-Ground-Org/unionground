// A notice about a save that was stopped after the person moved on (#15526,
// #15730): it stays until it is dismissed, and it never outlives the person,
// the organization or the chapter it belongs to.
import { act, fireEvent, render, screen } from "@testing-library/react";
import { useCallback } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ActionToast, useActionNotice } from "../src/App.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { useScopedNotice } from "../src/lib/scopedNotice.js";

let page, plain;
const written = [];
function Shell({ scope, hat = "coordinator" }) {
  const { notice, noticeAction, noticeOptions, noticeId, setNotice } = useActionNotice();
  const write = useCallback((...said) => { written.push(said); setNotice(...said); }, [setNotice]);
  page = useScopedNotice({ scope, setNotice: write, options: noticeOptions, hat, notice });
  plain = setNotice;
  return <ActionToast notice={notice} noticeId={noticeId} action={noticeAction} {...noticeOptions} onDismiss={() => setNotice("")} />;
}
const view = (scope, hat) => <LanguageProvider lang="en"><Shell scope={scope} hat={hat} /></LanguageProvider>;
const wait = (ms) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe("a page's notice", () => {
  it("stays until it is dismissed when a save was stopped", async () => {
    render(view("ana:org-a:ch-1"));
    act(() => page("G-1: not saved", null, { failure: true }));
    await wait(60_000);
    expect(screen.getByRole("alert")).toHaveTextContent("G-1: not saved");
    fireEvent.click(screen.getByRole("button", { name: "Dismiss message" }));
    expect(screen.queryByText(/G-1/)).toBeNull();
  });

  it("stays, said politely, when a colleague's change was kept", async () => {
    render(view("ana:org-a:ch-1"));
    act(() => page("Changes saved. Theirs was kept.", null, { stay: true }));
    await wait(60_000);
    expect(screen.getByRole("status")).toHaveTextContent("Theirs was kept.");
    expect(screen.getByRole("button", { name: "Dismiss message" })).toBeInTheDocument();
  });

  // #16739: the button of a closing opens the closed case, which another role may not.
  it.each([["a closing", { ofRole: true }], ["a save that did not go through", { ofRole: true, failure: true }]])("keeps the words of %s and loses its button once the role has changed", async (_what, options) => {
    const { rerender } = render(view("ana:org-a:ch-1"));
    const fromTheDesk = page;
    act(() => page("G-1 is closed", { label: "Open G-1", run: () => {} }, options));
    expect(screen.getByRole("button", { name: "Open G-1" })).toBeInTheDocument();
    rerender(view("ana:org-a:ch-1", "member"));
    expect(screen.getByText("G-1 is closed")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Open G-1" })).toBeNull();
    // Back in the role the desk is another one: the button stays away.
    rerender(view("ana:org-a:ch-1"));
    expect(screen.queryByRole("button", { name: "Open G-1" })).toBeNull();
    // A late answer from the desk that was left comes without its button too.
    rerender(view("ana:org-a:ch-1", "member"));
    act(() => fromTheDesk("G-2 is closed", { label: "Open G-2", run: () => {} }, options));
    expect(screen.getByText("G-2 is closed")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Open G-2" })).toBeNull();
  });

  // A closing says who was told in one chapter. Another chapter's desk shows neither its words nor its button.
  it.each([
    ["the chapter alone, after a closing", { ofRole: true }, "coordinator"], ["the chapter alone, after a failure", { ofRole: true, failure: true }, "coordinator"],
    ["chapter and role together, after a closing", { ofRole: true }, "member"], ["chapter and role together, after a failure", { ofRole: true, failure: true }, "member"],
  ])("is gone at once, and never written back, when somebody changes %s", (_what, options, hat) => {
    const { rerender } = render(view("ana:org-a:ch-1"));
    act(() => page("G-1 is closed", { label: "Open G-1", run: () => {} }, options));
    written.length = 0;
    rerender(view("ana:org-a:ch-2", hat));
    expect(screen.queryByText("G-1 is closed")).toBeNull();
    expect(screen.queryByRole("button", { name: "Open G-1" })).toBeNull();
    expect(written.map(([words]) => words)).toEqual([""]);
  });

  it("keeps a button that is not the role's when the role changes", () => {
    const { rerender } = render(view("ana:org-a:ch-1"));
    act(() => page("Could not be read", { label: "Try again", run: () => {} }));
    rerender(view("ana:org-a:ch-1", "member"));
    expect(screen.getByRole("button", { name: "Try again" })).toBeInTheDocument();
  });

  it("leaves on its own otherwise, as before", async () => {
    render(view("ana:org-a:ch-1"));
    act(() => page("Saved"));
    expect(screen.getByRole("status")).toHaveTextContent("Saved");
    expect(screen.queryByRole("button", { name: "Dismiss message" })).toBeNull();
    await wait(10_000);
    await wait(1_000); // the fade is a second timer, started by the first
    expect(screen.queryByText("Saved")).toBeNull();
  });

  it.each([["person", "ben:org-a:ch-1"], ["organization", "ana:org-b:ch-1"], ["chapter", "ana:org-a:ch-2"]])("is not shown once the %s has changed", async (_what, next) => {
    const { rerender } = render(view("ana:org-a:ch-1"));
    const fromTheOldPage = page;
    act(() => page("G-1: not saved", null, { failure: true }));
    rerender(view(next));
    expect(screen.queryByText(/G-1/)).toBeNull();
    // Nor one that arrives late.
    act(() => fromTheOldPage("G-2: not saved", null, { failure: true }));
    expect(screen.queryByText(/G-2/)).toBeNull();
    act(() => fromTheOldPage("G-2: saved"));
    expect(screen.queryByText(/G-2/)).toBeNull();
    // The new page's own is shown, and another part of the app is left alone.
    act(() => page("G-3: not saved", null, { failure: true }));
    expect(screen.getByRole("alert")).toHaveTextContent("G-3: not saved");
    act(() => plain("The switch failed", null, { failure: true }));
    rerender(view("ana:org-c:ch-9"));
    expect(screen.getByRole("alert")).toHaveTextContent("The switch failed");
  });
});
