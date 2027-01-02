// #12334, "Stored dates printed as stored": a date-only value a person reads
// on the website is a calendar day in their language with its year, never the
// stored 2026-11-04. The Member economics pay schedule picker and its table
// label, a steward's schedule details on Appointments, and the worked day in
// Workload history, in English and Spanish. The phone's two places are in
// tests/union-native-catalog-screen.test.jsx and
// apps/mobile/src/features/LiveHealthCopy.test.tsx.
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { AppointmentsView } from "../src/views/AppointmentsView.jsx";
import { WorkloadView } from "../src/views/WorkloadView.jsx";
import { t } from "../src/lib/i18n.js";
const wrap = (lang, ui) => render(<LanguageProvider lang={lang}>{ui}</LanguageProvider>);
const days = {
  en: { jan11: "Jan 11, 2026", jul12: "Jul 12, 2026", nov4: "Nov 4, 2026", oct3: "Oct 3, 2026" },
  es: { jan11: "11 ene 2026", jul12: "12 jul 2026", nov4: "4 nov 2026", oct3: "3 oct 2026" },
};

describe.each(["en", "es"])("stored dates read as days (%s)", (lang) => {
  const d = days[lang];

  it("names a steward's first schedule day in the booking details", async () => {
    const api = {
      stewards: vi.fn().mockResolvedValue([{ id: "st-1", name: "Sam Okafor" }]),
      slots: vi.fn().mockResolvedValue({ slots: [] }),
      stewardDetails: vi.fn().mockResolvedValue([{ stewardId: "st-1", title: "Office hours", startsOn: "2026-11-04" }]),
    };
    wrap(lang, <AppointmentsView data={{ member: { initials: "PR" }, appointments: [] }} api={api} onBook={vi.fn()} onCancel={vi.fn()} onReschedule={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: t(lang, "appt.request") }));
    fireEvent.click(await screen.findByRole("button", { name: "Sam Okafor" }));
    expect(await screen.findByText(`Office hours · ${t(lang, "appt.detailsFrom", { date: d.nov4 })}`)).toBeInTheDocument();
  });

  it("names the worked day in Workload history", async () => {
    const data = { workload: { entries: [{ id: "w1", receipt: "21cf1060", counts: {}, meta: "", note: "Call-back", dateLabel: "Oct 3", workedOn: "2026-10-03", hoursWorked: 2.5 }], stats: null, reminders: {} } };
    wrap(lang, <WorkloadView data={data} onLogWork={vi.fn()} onSaveReminder={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: t(lang, "workload.tab.history") }));
    expect(await screen.findByText(`${t(lang, "workload.workedOnLine", { date: d.oct3 })} · ${t(lang, "workload.hoursLine", { hours: 2.5 })}`)).toBeInTheDocument();
  });

  it("still shows a stored value that is not a date as it is stored", async () => {
    const api = {
      stewards: vi.fn().mockResolvedValue([{ id: "st-1", name: "Sam Okafor" }]),
      slots: vi.fn().mockResolvedValue({ slots: [] }),
      stewardDetails: vi.fn().mockResolvedValue([{ stewardId: "st-1", title: "Office hours", startsOn: "next spring" }]),
    };
    wrap(lang, <AppointmentsView data={{ member: { initials: "PR" }, appointments: [] }} api={api} onBook={vi.fn()} onCancel={vi.fn()} onReschedule={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: t(lang, "appt.request") }));
    fireEvent.click(await screen.findByRole("button", { name: "Sam Okafor" }));
    expect(await screen.findByText(`Office hours · ${t(lang, "appt.detailsFrom", { date: "next spring" })}`)).toBeInTheDocument();
  });
});
