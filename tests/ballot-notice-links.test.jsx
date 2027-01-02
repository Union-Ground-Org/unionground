import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { App } from "../src/App.jsx";
import { demoData, primeDemoData } from "../src/data/demoData.js";
import { primeDemoHat } from "./helpers/demoHat.js";

const open = { id: "member-budget", kind: "ballot", title: "Member budget", languageSource: { title: "Member budget", titleEs: "Presupuesto de trabajadores", body: "Budget summary", bodyEs: "Resumen del presupuesto" }, options: [] };
const closed = { id: "member-results", kind: "ballot", closed: true, title: "Weekend schedule", languageSource: { title: "Weekend schedule", titleEs: "Horario del fin de semana", body: "Schedule summary", bodyEs: "Resumen del horario" }, options: [] };
const notice = { id: "notice-open", kind: "votes", copy_key: "vote.opened", notice_ballot_id: open.id, read_at: null, title: "Voting is open", body: "Open Voting.", created_at: "2026-11-28T21:00:00Z" };
let original;

beforeEach(() => {
  window.localStorage.clear();
  window.history.replaceState({}, "", "/m?demo=1");
  primeDemoHat("member");
  original = demoData();
});

afterEach(() => {
  cleanup();
  primeDemoData(original);
});

function start(notifications) {
  primeDemoData({ ...original, notifications, planItems: [open, closed] });
  render(<App />);
}

describe("ballot-specific notice links (#9527)", () => {
  it.each([
    ["en", "Notifications", "Member budget", "Weekend schedule", "Close"],
    ["es", "Notificaciones", "Presupuesto de trabajadores", "Horario del fin de semana", "Cerrar"],
  ])("names and opens the exact ballot from the bell in %s", async (lang, dialog, openTitle, closedTitle, closeLabel) => {
    window.localStorage.setItem("sg-lang", lang);
    start([notice, { ...notice, id: "notice-results", copy_key: "vote.results", notice_ballot_id: closed.id, title: "Ballot results are in" }]);
    fireEvent.click(await screen.findByRole("button", { name: new RegExp(dialog, "i") }));
    const bell = await screen.findByRole("dialog", { name: dialog });
    expect(within(bell).getByRole("button", { name: new RegExp(`Voting is open.*${openTitle}`) })).toBeVisible();
    await act(async () => fireEvent.click(within(bell).getByRole("button", { name: new RegExp(`Ballot results are in.*${closedTitle}`) })));
    expect(new URL(window.location.href).searchParams.get("ballot")).toBe(closed.id);
    const ballot = await screen.findByRole("dialog", { name: closedTitle });
    expect(ballot).toBeVisible();
    fireEvent.click(within(ballot).getByRole("button", { name: closeLabel }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: closedTitle })).toBeNull());
    fireEvent.click(screen.getByRole("button", { name: new RegExp(dialog, "i") }));
    const reopenedBell = await screen.findByRole("dialog", { name: dialog });
    await act(async () => fireEvent.click(within(reopenedBell).getByRole("button", { name: new RegExp(closedTitle) })));
    expect(await screen.findByRole("dialog", { name: closedTitle })).toBeVisible();
  });

  it("keeps historical or currently unavailable ballots as plain notices", async () => {
    start([
      { ...notice, id: "notice-outside", notice_ballot_id: "different-chapter", title: "Unlisted ballot update" },
      { ...notice, id: "notice-legacy", notice_ballot_id: null, title: "Older ballot update" },
    ]);
    fireEvent.click(await screen.findByRole("button", { name: /notifications/i }));
    const bell = await screen.findByRole("dialog", { name: "Notifications" });
    for (const label of ["Unlisted ballot update", "Older ballot update"]) {
      expect(within(bell).getByText(label)).toBeVisible();
      expect(within(bell).queryByRole("button", { name: new RegExp(label) })).toBeNull();
    }
  });
});
