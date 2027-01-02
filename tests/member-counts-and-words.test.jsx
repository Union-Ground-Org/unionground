import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import "../src/lib/i18n/allLanguages.js";
import AltShell from "../src/alt/AltShell.jsx";
import { FernPhoneTabs } from "../src/components/FernChrome.jsx";
import { unreadBadgeValue } from "../src/features/messaging/memberInboxUnreadItems.js";
import { t } from "../src/lib/i18n.js";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { voiceAvailabilityLabel } from "../src/lib/voiceAvailability.js";
import { AppointmentsView } from "../src/views/AppointmentsView.jsx";
import { CasesView } from "../src/views/CasesView.jsx";

// Faults 9, 11 and 12 of the member grade of December 24, 2026.
afterEach(() => { cleanup(); window.history.replaceState({}, "", "/"); });
const wrap = (ui, props = {}) => render(<LanguageProvider lang="en" {...props}>{ui}</LanguageProvider>);
const en = (key, vars) => t("en", key, vars);

describe("counts say what the member can still do", () => {
  it.each([
    ["en", "0 votes to cast · 0 surveys to answer", "1 vote to cast · 1 survey to answer · 1 organization survey to answer in Be heard"],
    ["es", "0 votos por emitir · 0 encuestas por contestar", "1 voto por emitir · 1 encuesta por contestar · 1 encuesta de la organización por contestar en Hazte oír"],
  ])("leaves out a vote cast and a survey answered (%s)", (lang, nothingLeft, oneEach) => {
    const done = [{ kind: "ballot", participated: true }, { kind: "ballot", receiptCode: "R" }, { kind: "pulse", participated: true }, { kind: "pulse", selectedOption: "a" }];
    const tr = (key, vars) => t(lang, key, vars);
    expect(voiceAvailabilityLabel(done, tr, [{ id: "o", answered: true }])).toBe(nothingLeft);
    expect(voiceAvailabilityLabel([...done, { kind: "ballot" }, { kind: "pulse" }], tr, [{ id: "o", answered: true }, { id: "p", answered: false }])).toBe(oneEach);
  });

  it("gives no number for Messages until everything it counts was read", () => {
    expect(unreadBadgeValue(28, false, true)).toBe("•");
    expect(unreadBadgeValue(0, false, true)).toBeNull();
    expect(unreadBadgeValue(124)).toBe(124);
    expect(unreadBadgeValue(3, true)).toBe("3+");
  });

  it.each(["tabs", "shell"])("shows and says that something is unread, without a number (%s)", (kind) => {
    const page = (uncounted) => <LanguageProvider lang="en">{kind === "tabs"
      ? <FernPhoneTabs active="today" canOpen={() => true} onNavigate={vi.fn()} onMore={vi.fn()} messagesLabel="nav.messages" unread={28} unreadUncounted={uncounted} />
      : <AltShell active="today" badges={{ messages: 28 }} messagesUnreadUncounted={uncounted}><h1>Home</h1></AltShell>}</LanguageProvider>;
    const view = render(page(true));
    const links = () => screen.getAllByRole("link", { name: /^Messages/ }).filter((link) => link.querySelector("sup, .ug-side-badge, .ug-tab-badge"));
    expect(links().length).toBeGreaterThan(0);
    for (const link of links()) {
      expect(link).not.toHaveTextContent("28");
      expect(link).toHaveAccessibleName(/Something unread/);
    }
    view.rerender(page(false));
    for (const link of links()) expect(link).toHaveTextContent("28");
  });
});

describe("words", () => {
  const clause = { id: "c", section: "9.2", title: "Overtime", status: "published", keywords: [], organizationId: "org" };
  it("counts one submission as one, in both languages", () => {
    expect(en("workload.histTitleOne")).toMatch(/^1 submission —/);
    expect(t("es", "workload.histTitleOne")).toMatch(/^1 envío —/);
  });

  it("calls My cases what the organization calls it, and names the form beside a new case", () => {
    wrap(<CasesView data={{ member: { id: "m", chapterId: "c", organizationId: "o" }, cases: [] }} onCreateCase={vi.fn()} />, { labelOverrides: { "nav.myCases": "My grievances" } });
    fireEvent.click(screen.getByRole("button", { name: en("mcases.startCase") }));
    expect(screen.getByText("If your union has an issue form, you can fill it in and sign it under Forms instead.")).toBeInTheDocument();
    for (const key of ["openMissing", "unconfirmed", "caseScopeChanged", "checkCases", "refreshCases", "refreshingCases", "casesRefreshed", "casesRefreshFailed"]) {
      expect(en(`caseIntake.wizard.${key}`, { page: "My grievances" })).toContain("My grievances");
      expect(t("es", `caseIntake.wizard.${key}`, { page: "Mis quejas" })).toContain("Mis quejas");
      expect(en(`caseIntake.wizard.${key}`)).not.toContain("My issues");
    }
  });
});

describe("keyboard and screen reader", () => {
  it("moves the focus to each booking step, and offers the Steward's own place", async () => {
    const at = "2090-07-20T14:00:00.000Z";
    const api = {
      stewards: vi.fn().mockResolvedValue([{ id: "st-1", name: "Sam Okafor" }]),
      slots: vi.fn().mockResolvedValue({ slots: [{ startsAt: at }] }),
      stewardDetails: vi.fn().mockResolvedValue([{ stewardId: "st-1", location: "Linen room" }]),
    };
    wrap(<AppointmentsView data={{ member: { initials: "PR" }, appointments: [] }} api={api} onBook={vi.fn()} onCancel={vi.fn()} onReschedule={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "Request a one-on-one" }));
    const dialog = within(screen.getByRole("dialog"));
    const start = () => document.querySelector("[data-step-start]");
    fireEvent.click(await dialog.findByRole("button", { name: "Sam Okafor" }));
    await dialog.findByText(/at Linen room/);
    expect(start()).not.toHaveFocus();
    fireEvent.click(document.querySelector(".mappt-typecard"));
    fireEvent.click(dialog.getByRole("button", { name: en("appt.next") }));
    expect(start()).toHaveFocus();
    expect(start()).toHaveTextContent("Sam Okafor");
    await waitFor(() => expect(document.querySelectorAll(".mappt-slot, .mappt-time").length).toBeGreaterThan(0));
    fireEvent.click([...document.querySelectorAll(".mappt-slot, .mappt-time")].at(-1));
    fireEvent.click(dialog.getByRole("button", { name: en("appt.next") }));
    expect(start()).toHaveFocus();
    expect(start()).toHaveTextContent(en("appt.pickReason"));
    expect(document.querySelector("input[name=place]")).toHaveValue("Linen room");
    fireEvent.click(dialog.getByRole("button", { name: en("appt.back") }));
    expect(start()).toHaveFocus();
  });
});
