// @vitest-environment jsdom
// #13579 area 5: the website
// Work page's "Also needs you" block above the views, under My work only.
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MyWorkAlsoNeedsYou } from "../src/components/MyWorkAlsoNeedsYou.jsx";
import { LanguageProvider, useLang } from "../src/lib/LanguageContext.jsx";
import { mergeCaseUlpSummary } from "../src/lib/ulpDeadline.js";

// A SpokenMessage that says something now (#17086).
const SPOKEN = (_text, node) => node.matches('[aria-live="polite"][aria-atomic="true"]:not(:empty)');

vi.mock("../src/lib/groupTimeZones.js", () => ({ useGroupTimeZone: () => "America/New_York" }));

const data = {
  member: { chapterId: "chapter-a" },
  cases: [{ id: "c1", status: "active", title: "Overtime denied", type: "Pay", deadlineValue: "2026-12-17", ulpDeadline: null, nextDeadline: null }],
  forms: [{ id: "f1", status: "returned", templateKey: "grievance" }],
  planItems: [{ id: "v1", kind: "ballot", title: "Contract survey", closesAt: "2026-12-11T22:00:00Z", closed: false, participated: false }],
  appointments: [{ id: "a1", status: "confirmed", type: "office_hours", startsAt: "2026-12-10T19:30:00Z", endsAt: "2026-12-10T20:00:00Z" }],
};

function Block(props) {
  const { lang, t } = useLang();
  return <MyWorkAlsoNeedsYou chapterId="chapter-a" lang={lang} t={t} {...props} />;
}

async function show({ lang = "en", ...props } = {}) {
  render(<LanguageProvider lang={lang}><Block data={data} {...props} /></LanguageProvider>);
  await act(async () => { await Promise.resolve(); await Promise.resolve(); });
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-09T15:00:00Z"));
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("Also needs you", () => {
  it("lists the rest of the person's work by when it is due, and opens each row's page", async () => {
    const onOpen = vi.fn();
    await show({ onOpen, loadReminders: async () => [{ id: "r1", status: "scheduled", remindAt: "2026-12-10T01:00:00Z", title: "Reply to Ana", available: true, note: "" }] });
    const block = screen.getByRole("region", { name: "Also needs you" });
    const titles = within(block).getAllByRole("link").map((link) => link.querySelector(".mywork-also__title").textContent);
    expect(titles).toEqual(["Reply to Ana", "Office hours", "Contract survey", "Overtime denied", "Workplace issue report"]);
    expect(block.textContent).toContain("Form · Returned to you");
    fireEvent.click(within(block).getByText("Contract survey"));
    expect(onOpen).toHaveBeenLastCalledWith("/m/voting");
  });

  // #9300: a form is named after the template it was filed under, in the
  // organization's own words, not after the built-in one with its key.
  it("names a form after its own template", async () => {
    const own = (version, titleKey) => ({ key: "grievance", version, source: "db", titleKey });
    await show({ data: { ...data, cases: [], planItems: [], appointments: [],
      formTemplates: [own(2_004_217, "Our second report")], formTemplateVersions: [own(1_004_217, "Our first report"), own(2_004_217, "Our second report")],
      forms: [{ id: "f1", status: "returned", templateKey: "grievance", templateVersion: 1_004_217 }, { id: "f2", status: "draft", templateKey: "grievance", templateVersion: 2_004_217 }] } });
    expect(screen.getAllByRole("link").map((link) => link.querySelector(".mywork-also__title").textContent).sort()).toEqual(["Our first report", "Our second report"]);
  });

  // #15765: with the registry unread, a form on a shared default is still named,
  // from the built-in list. An organization's own form is not: its name is
  // theirs, and the built-in one with the same key may be another form.
  it.each([
    ["en", "Workplace issue report", "Form name unavailable"],
    ["es", "Reporte de asunto laboral", "Nombre del formulario no disponible"],
  ])("names a form on a shared default when no template was read (%s)", async (lang, name, unavailable) => {
    const form = (id, templateScope) => ({ id, status: "draft", templateKey: "grievance", templateVersion: 1, templateScope });
    await show({ lang, data: { ...data, cases: [], planItems: [], appointments: [], formTemplates: [], formTemplateVersions: [],
      forms: [form("f1", "platform"), form("f2", "org-a")] } });
    expect(screen.getAllByRole("link").map((link) => link.querySelector(".mywork-also__title").textContent).sort()).toEqual([name, unavailable].sort());
  });

  it("filters by kind with chips, and folds", async () => {
    await show();
    const chips = screen.getByRole("group", { name: "Kinds of work" });
    expect(within(chips).getAllByRole("button").map((button) => button.textContent)).toEqual(["All", "Issues", "Forms", "Votes", "One-on-ones"]);
    fireEvent.click(within(chips).getByText("Votes"));
    expect(screen.getAllByRole("link")).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: /Also needs you/ }));
    expect(screen.queryAllByRole("link")).toHaveLength(0);
  });

  it("names a failed reminder read and still shows everything else", async () => {
    await show({ loadReminders: async () => { throw new Error("offline"); } });
    expect(screen.getByText(SPOKEN).textContent).toBe("Your reminders could not be loaded. Everything else is shown.");
    expect(screen.getAllByRole("link")).toHaveLength(4);
  });

  it("is not drawn when nothing else needs the person", async () => {
    render(<LanguageProvider lang="en"><Block data={{ member: data.member }} /></LanguageProvider>);
    expect(screen.queryByRole("region")).toBeNull();
  });

  it("reads in Spanish", async () => {
    await show({ lang: "es" });
    expect(screen.getByRole("region", { name: "También te necesita" })).toBeTruthy();
    expect(screen.getByText("Formulario · Devuelto a ti")).toBeTruthy();
  });
});

// #16584: a law source that cannot be read withholds the filing date. The row
// keeps the ordinary date and the block says the filing dates did not load.
it.each([["en", "Legal filing deadlines could not be loaded.", "Try again", "Dec 17", "Estimated filing deadline Dec 11"],
  ["es", "No se pudieron cargar los plazos legales de presentación.", "Reintentar", "17 dic", "Plazo de presentación estimado 11 dic"]])(
  "never passes a withheld filing date off as the ordinary one (%s)", async (lang, failed, again, ordinary, filing) => {
  const retrySnapshot = vi.fn().mockResolvedValue(true);
  const page = (answer, status = "active") => <LanguageProvider lang={lang}><Block retrySnapshot={retrySnapshot} data={{ cases:
    mergeCaseUlpSummary([{ ...data.cases[0], status }], [{ caseId: "c1", ulpDeadline: "2026-12-11", ...answer }]), forms: data.forms }} /></LanguageProvider>;
  const view = render(page({}));
  const due = () => view.container.querySelector(".mywork-also__due").textContent;
  expect(due()).toBe(filing);
  expect(screen.queryByText(failed)).toBeNull();
  view.rerender(page({ ulpSource: {} }));
  expect(due()).toBe(ordinary);
  expect(screen.getByText(failed)).toBeTruthy();
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: again })); });
  expect(retrySnapshot).toHaveBeenCalledExactlyOnceWith("rpc:get_my_case_ulp_summary");
  view.rerender(page({ ulpSource: {} }, "resolved")); // a settled case has no row here
  expect(screen.queryByText(failed)).toBeNull();
  view.rerender(page({ ulpSource: null }));
  expect(due()).toBe(filing);
  expect(screen.queryByText(failed)).toBeNull();
});

// #16584, answer 1A: the case row says when its
// date is only the earliest possible filing date. The block gets no new group.
it.each([["en", "Earliest filing date Jan 12", "Jan 12", "Sep 1", "Estimated filing deadline Jan 12"], ["es", "Fecha más temprana de presentación 12 ene", "12 ene", "1 sept", "Plazo de presentación estimado 12 ene"]])(
  "qualifies an earliest filing date through same-day replacements (%s)", (lang, qualified, plain, ordinary, estimated) => {
  vi.setSystemTime(new Date("2027-01-15T17:00:00Z"));
  const source = {
    provenance_id: "prov-" + "a".repeat(64), content_sha256: "1".repeat(64),
    source: { publisher: "Test publisher", url: "https://example.org/source" },
    capture: { method: "http-get" }, review: { status: "unreviewed" },
    retrieved_at: "2026-01-01T12:00:00Z", as_of: "2026-01-01",
  };
  const page = (ulpSource, deadlineValue = "2027-09-01") => <LanguageProvider lang={lang}><Block data={{ cases: mergeCaseUlpSummary(
    [{ ...data.cases[0], deadlineValue }], [{ caseId: "c1", ulpDeadline: "2027-01-12", ulpSource }]) }} /></LanguageProvider>;
  const view = render(page(source));
  const due = () => view.container.querySelector(".mywork-also__due").textContent;
  expect(due()).toBe(qualified);
  expect(screen.getByRole("link").textContent).toContain(qualified);
  const confirm = lang === "es" ? "Estimación. Confírmala hoy con tu miembro del comité." : "Estimate. Confirm it with your committee member today.";
  expect(screen.getByRole("link").textContent).toContain(confirm); // #16888
  expect(screen.getByRole("button", { name: /1$/ }).textContent).toMatch(/1$/); // one block, one count
  view.rerender(page(null)); // #16888: without a law source the date is an estimate
  expect(due()).toBe(estimated);
  expect(screen.getByRole("link").textContent).not.toContain(confirm);
  view.rerender(page({ ...source, as_of: "2026-02-30" }));
  expect(due()).toBe(ordinary);
  view.rerender(page({ ...source, provenance_id: "prov-" + "b".repeat(64) }));
  expect(due()).toBe(qualified);
  view.rerender(page(source, "2027-01-12")); // an ordinary tie stays definite
  expect(due()).toBe(plain);
  view.rerender(page(source, "2027-01-13")); // both past (10d): only the earlier one, still qualified
  expect(due()).toBe(qualified);
  expect(screen.getByRole("link").textContent).not.toMatch(/13/);
});

// #16584: the block has no heading, so its own title button takes the focus of
// a Try again that worked and left.
it.each([["en", "Try again"], ["es", "Reintentar"]])("keeps focus on the block's title when a good retry removes its button (%s)", async (lang, again) => {
  const page = (ulpSource) => <LanguageProvider lang={lang}><Block retrySnapshot={retrySnapshot} data={{ cases:
    mergeCaseUlpSummary([data.cases[0]], [{ caseId: "c1", ulpDeadline: "2026-12-11", ulpSource }]) }} /></LanguageProvider>;
  const retrySnapshot = vi.fn(async () => { view.rerender(page(null)); });
  const view = render(page({}));
  screen.getByRole("button", { name: again }).focus();
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: again })); });
  expect(screen.queryByRole("button", { name: again })).toBeNull();
  expect(document.activeElement).toBe(view.container.querySelector(".mywork-also__toggle"));
});

// #15912: with the step deadlines unread, the row's date may not be the first one.
it.each([["en", "The deadlines of your issue steps could not be loaded. An issue may be due sooner than shown here.", "Try again", "Dec 17"],
  ["es", "No se pudieron cargar los plazos de los pasos de tus asuntos. Un asunto puede vencer antes de lo que se muestra aquí.", "Reintentar", "17 dic"]])(
  "says so when the deadlines of case steps could not be read (%s)", async (lang, failed, again, ordinary) => {
  const retrySnapshot = vi.fn().mockResolvedValue(true);
  const page = (answer) => <LanguageProvider lang={lang}><Block retrySnapshot={retrySnapshot} data={{ ...data, ...answer }} /></LanguageProvider>;
  const view = render(page({ stepDeadlinesUnavailable: true }));
  expect(screen.getByRole("alert").textContent).toBe(failed);
  expect(screen.getByRole("link", { name: /Overtime denied/ }).textContent).toContain(ordinary);
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: again })); });
  expect(retrySnapshot).toHaveBeenCalledExactlyOnceWith("table:casework_deadlines");
  view.rerender(page({ stepDeadlinesUnavailable: false }));
  expect(screen.queryByText(failed)).toBeNull();
  // Only a case has step deadlines: without a case row there is nothing to doubt.
  view.rerender(page({ stepDeadlinesUnavailable: true, cases: [{ ...data.cases[0], status: "resolved" }] }));
  expect(screen.getAllByRole("link").length).toBeGreaterThan(0);
  expect(screen.queryByText(failed)).toBeNull();
});
