// #16621: a case with no open deadline (none entered, or each one met or
// waived) is not the same thing as a case whose date could not be read. Both staff desks and the intake board
// said "No deadline" for either. The readers already say which is which
// (stepDeadlinesUnread on the Steward desk, openStepDeadlines === null on the
// Grievance coordinator's), so the words follow that and never invent a date.
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { CoordinatorView } from "../src/views/CoordinatorView.jsx";
import { StewardView } from "../src/views/StewardView.jsx";
import { fallbackData } from "./fixtures/retired-pre-bot/src/data/fallback.js";

afterEach(() => {
  window.history.replaceState({}, "", "/m/steward");
});

const WORDS = {
  en: { entered: "No open deadline recorded", unreadable: "The date could not be read", board: "Board", facts: "Issue facts", earlier: "An earlier step date may exist. The step dates could not be read." },
  es: { entered: "Sin plazos abiertos registrados", unreadable: "No se pudo leer la fecha", board: "Tablero", facts: "Datos del asunto", earlier: "Puede haber una fecha de paso anterior. No se pudieron leer las fechas de los pasos." },
};

const stewardDesk = {
  caseloadUnavailable: false, caseloadTruncated: false, caseUpdatesUnavailable: false,
  queue: [], threads: [], broadcasts: [], formsInbox: [], formTemplateVersions: [],
  kpis: { openRequests: 0, membersCovered: 1, awaitingReply: 0, broadcasts30d: 0 },
};

function stewardCase(id, reference, unread) {
  return {
    id, subjectUserId: "member-1", memberName: "Fern Moss", memberInitials: "FM",
    reference, title: "Overtime", caseType: "Grievance", articles: "", step: "Step 1",
    status: "active", deadline: null, nextDeadline: null, updatedAt: "2026-11-20T12:00:00Z",
    assignedAt: "2026-11-01T12:00:00Z", coordinatorName: null, updates: [], updatesTotal: 0,
    ...(unread ? { stepDeadlinesUnread: true } : {}),
  };
}

function renderSteward(lang, cases) {
  const api = {
    loadDesk: vi.fn().mockResolvedValue({ ...stewardDesk, caseload: cases }),
    getCaseProcedure: vi.fn().mockResolvedValue(null),
  };
  return render(<LanguageProvider lang={lang}>
    <StewardView data={{ member: { initials: "SO" } }} api={api} onNotice={() => {}} />
  </LanguageProvider>);
}

function coordinatorCase(id, reference, unread) {
  const base = fallbackData.coordinatorDesk.cases[0];
  return { ...base, id, reference, deadline: "", deadlineLabel: "", nextDeadline: null, openStepDeadlines: unread ? null : [] };
}

function renderCoordinator(lang, cases) {
  const seed = structuredClone(fallbackData.coordinatorDesk);
  seed.cases = cases;
  const api = { loadDesk: vi.fn().mockResolvedValue(seed) };
  return render(<LanguageProvider lang={lang}><CoordinatorView data={{ member: fallbackData.member }} api={api} /></LanguageProvider>);
}

describe("a missing deadline is told apart from one that could not be read", () => {
  it.each([["en", "Deadline window", "No deadline (1)"], ["es", "Ventana de plazo", "Sin plazo (1)"]])(
    "counts only the confirmed case under the %s No deadline filter", async (lang, name, option) => {
      renderSteward(lang, [stewardCase("entered", "GR-ENTERED", false), stewardCase("unread", "GR-UNREAD", true)]);
      const filter = await screen.findByRole("combobox", { name });
      expect(within(filter).getByRole("option", { name: option })).toBeInTheDocument();
      fireEvent.change(filter, { target: { value: "none" } });
      await waitFor(() => expect(screen.queryByRole("button", { name: /GR-UNREAD/ })).toBeNull());
      expect(screen.getByRole("button", { name: /GR-ENTERED/ })).toBeVisible();
    });

  it.each(["en", "es"].flatMap((lang) => ["2026-02-30", "not a date"].map((deadline) => [lang, deadline])))(
    "puts a malformed date under no deadline window (%s, %s)", async (lang, deadline) => {
      renderSteward(lang, [{ ...stewardCase("bad", "GR-BAD", false), deadline }, stewardCase("none", "GR-NONE", false)]);
      const row = (await screen.findByRole("button", { name: /GR-BAD/ })).closest("tr");
      expect(row.querySelector(".gq-due")).toHaveTextContent(WORDS[lang].unreadable);
      expect(row.querySelector(".gq-due--over")).toBeNull();
      const filter = screen.getByRole("combobox", { name: lang === "es" ? "Ventana de plazo" : "Deadline window" });
      expect(within(filter).getAllByRole("option").slice(1).map((option) => option.textContent)).toEqual([lang === "es" ? "Sin plazo (1)" : "No deadline (1)"]);
    });

  it("does not turn an impossible Steward date into another day", async () => {
    renderSteward("en", [{ ...stewardCase("bad", "GR-BAD", false), deadline: "2026-02-30" }]);
    const row = (await screen.findByRole("button", { name: /GR-BAD/ })).closest("tr");
    expect(row.querySelector(".gq-due")).toHaveTextContent(WORDS.en.unreadable);
  });

  it("requires a complete step result before confirming the coordinator has no date", async () => {
    renderCoordinator("en", [{ ...coordinatorCase("partial", "GR-PARTIAL", false), openStepDeadlines: undefined }]);
    const row = (await screen.findByRole("button", { name: / GR-PARTIAL / })).closest("tr");
    expect(row.querySelector(".gq-due")).toHaveTextContent(WORDS.en.unreadable);
  });

  it.each(["en", "es"])("on the campaign lead desk in %s", async (lang) => {
    const words = WORDS[lang];
    renderCoordinator(lang, [coordinatorCase("entered", "GR-ENTERED", false), coordinatorCase("unread", "GR-UNREAD", true)]);
    const row = async (reference) => (await screen.findByRole("button", { name: new RegExp(` ${reference} `) })).closest("tr");
    const entered = await row("GR-ENTERED");
    const unread = await row("GR-UNREAD");
    expect(entered.querySelector(".gq-due")).toHaveTextContent(words.entered);
    expect(unread.querySelector(".gq-due")).toHaveTextContent(words.unreadable);
    expect(unread.querySelector(".gq-due")).not.toHaveTextContent(words.entered);

    fireEvent.click(unread.querySelector("button"));
    const facts = within(await screen.findByRole("group", { name: "GR-UNREAD" })).getByText(words.facts).closest(".gq-panel");
    expect(within(facts).getByText(words.unreadable)).toBeVisible();
    expect(within(facts).queryByText(words.entered)).toBeNull();
  });

  // The case has its own later date, and a step may be due before it.
  const DAY = { en: "Dec 30, 2036", es: "30 dic 2036" };
  const dated = { deadline: "2036-12-30", nextDeadline: { kind: "case", label: null, dueOn: "2036-12-30", missed: false, timeZone: "America/New_York" } };

  it.each(["en", "es"])("warns beside the case's own date on the campaign lead desk in %s", async (lang) => {
    const words = WORDS[lang];
    renderCoordinator(lang, [{ ...coordinatorCase("read", "GR-READ", false), ...dated }, { ...coordinatorCase("unread", "GR-UNREAD", true), ...dated }]);
    const row = async (reference) => (await screen.findAllByRole("button", { name: new RegExp(` ${reference} `) })).map((node) => node.closest("tr")).find(Boolean);
    const read = await row("GR-READ");
    const unread = await row("GR-UNREAD");
    expect(read.querySelector(".gq-due")).toHaveTextContent(DAY[lang]);
    expect(read.querySelector(".gq-due")).not.toHaveTextContent(words.earlier);
    expect(unread.querySelector(".gq-due")).toHaveTextContent(DAY[lang]);
    expect(unread.querySelector(".gq-due")).toHaveTextContent(words.earlier);
    const docket = [...document.querySelectorAll(".gq-docket__case")];
    if (docket.length) expect(docket.filter((node) => node.textContent.includes(words.earlier))).toHaveLength(1);

    fireEvent.click(unread.querySelector("button"));
    const facts = within(await screen.findByRole("group", { name: "GR-UNREAD" })).getByText(words.facts).closest(".gq-panel");
    expect(facts).toHaveTextContent(`${DAY[lang]}. ${words.earlier}`);
  });
});
