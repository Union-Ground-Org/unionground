// REQ-UG-PAY-PRACTICE-RIGHTS-CARDS-20261214 (#14373): the "Pay and
// proof" section on RightsView renders only behind
// features.rights.pay_practice_cards (and only for US organizations), renders
// all eight cards in English and Spanish with resolved SourceLines and a "not
// legal advice" line, and provides working links to Messages and Cases while
// respecting steward availability.
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { fallbackData } from "./fixtures/retired-pre-bot/src/data/fallback.js";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { RightsView } from "../src/views/RightsView.jsx";
import { PayPracticeRights } from "../src/features/payPracticeRights/PayPracticeRights.jsx";
import { PAY_PRACTICE_CARDS_SWITCH, assertPayPracticeCards, payPracticeCardsEnabled } from "../src/features/payPracticeRights/payPracticeRights.js";
import { STEWARD_PRESENCE } from "../src/lib/stewardConversations.js";
import { WorkspaceThemeContext } from "../src/lib/workspaceTheme.js";
import { setDisclosureOpen } from "./helpers/disclosure.js";

const plainLook = ({ children }) => <WorkspaceThemeContext.Provider value={null}>{children}</WorkspaceThemeContext.Provider>;
const renderPlain = (ui, options = {}) => render(ui, { wrapper: plainLook, ...options });

function renderRights({
  on = false,
  desktop = true,
  alt = false,
  fern = false,
  lang = "en",
  bundledLessonsUnavailable = false,
  stewardPresence = null,
  onMessageSteward = vi.fn(),
  onStartCase = vi.fn(),
} = {}) {
  const data = {
    ...fallbackData,
    rights: { ...fallbackData.rights, bundledLessonsUnavailable },
    organizationConfiguration: { switches: { [PAY_PRACTICE_CARDS_SWITCH]: on } },
  };
  const wrapper = fern
    ? ({ children }) => <WorkspaceThemeContext.Provider value="union-ground">{children}</WorkspaceThemeContext.Provider>
    : plainLook;
  return render(
    <LanguageProvider lang={lang}>
      <RightsView
        data={data}
        desktop={desktop}
        alt={alt}
        stewardRequests={[]}
        stewardPresence={stewardPresence}
        onAssistant={vi.fn()}
        onMessageSteward={onMessageSteward}
        onStartCase={onStartCase}
        onSaveProgress={vi.fn().mockResolvedValue(undefined)}
        onRequestSteward={vi.fn().mockResolvedValue(undefined)}
      />
    </LanguageProvider>,
    { wrapper },
  );
}

describe("pay practice rights cards switch and shape", () => {
  it("reads only an explicit true from the member configuration", () => {
    expect(payPracticeCardsEnabled(null)).toBe(false);
    expect(payPracticeCardsEnabled({ switches: {} })).toBe(false);
    expect(payPracticeCardsEnabled({ switches: { [PAY_PRACTICE_CARDS_SWITCH]: "true" } })).toBe(false);
    expect(payPracticeCardsEnabled({ switches: { [PAY_PRACTICE_CARDS_SWITCH]: false } })).toBe(false);
    expect(payPracticeCardsEnabled({ switches: { [PAY_PRACTICE_CARDS_SWITCH]: true } })).toBe(true);
  });

  it("refuses an unexpected file shape", () => {
    expect(() => assertPayPracticeCards(null)).toThrow(/unexpected file shape/);
    expect(() => assertPayPracticeCards({ schema: "wrong", cards: [], source_records: [] })).toThrow(/unexpected file shape/);
  });

  it.each([
    { label: "classic desktop", desktop: true, alt: false, fern: false },
    { label: "classic phone", desktop: false, alt: false, fern: false },
    { label: "fern desktop", desktop: true, alt: false, fern: true },
    { label: "alt shell", desktop: true, alt: true, fern: false },
  ])("renders nothing while the switch is off ($label)", ({ desktop, alt, fern }) => {
    renderRights({ on: false, desktop, alt, fern });
    expect(screen.queryByRole("heading", { name: "Pay and proof" })).not.toBeInTheDocument();
    expect(screen.queryByText(/Loading Pay and proof/)).not.toBeInTheDocument();
  });

  it("does not render US federal cards for non-US organizations even when the switch is on", () => {
    renderRights({ on: true, bundledLessonsUnavailable: true });
    expect(screen.queryByRole("heading", { name: "Pay and proof" })).not.toBeInTheDocument();
  });
});

describe("pay practice rights cards view", () => {
  it.each([
    ["en", "Pay and proof", "Algorithmic pay (app-set pay)", "Tell a committee member", "Start an issue", /not legal advice/i],
    ["es", "Pago y pruebas", "Pago algorítmico (pago fijado por una aplicación)", "Avisa a tu miembro del comité", "Inicia un asunto", /no asesoría legal/i],
  ])("renders all eight cards, resolved sources, disclaimer, and working next-step links in %s", async (lang, heading, cardTitle, tellLabel, caseLabel, disclaimerRe) => {
    const onMessageSteward = vi.fn();
    const onStartCase = vi.fn();
    renderRights({ on: true, fern: true, lang, onMessageSteward, onStartCase });

    const sectionHeading = await screen.findByRole("heading", { name: heading });
    const section = sectionHeading.closest("section");
    expect(section).not.toBeNull();
    const cards = section.querySelectorAll("details.pay-practice__card");
    expect(cards).toHaveLength(8);
    expect(within(section).getAllByRole("note")[0].textContent).toMatch(disclaimerRe);

    const card = within(section).getByText(cardTitle).closest("details");
    await setDisclosureOpen(card, true);
    expect(card.textContent).not.toContain("Source record missing");
    expect(card.querySelectorAll("ol li")).toHaveLength(3);
    expect(card.querySelectorAll(".source-line a").length).toBeGreaterThan(0);

    fireEvent.click(within(card).getByRole("link", { name: tellLabel }));
    expect(onMessageSteward).toHaveBeenCalledTimes(1);

    fireEvent.click(within(card).getByRole("link", { name: caseLabel }));
    expect(onStartCase).toHaveBeenCalledTimes(1);
  });

  it("hides Tell a Steward with an honest fallback when no steward can receive messages", async () => {
    const onMessageSteward = vi.fn();
    const onStartCase = vi.fn();
    renderRights({ on: true, stewardPresence: STEWARD_PRESENCE.paused, onMessageSteward, onStartCase });

    const section = (await screen.findByRole("heading", { name: "Pay and proof" })).closest("section");
    const card = within(section).getByText("Wage theft (unpaid wages)").closest("details");
    await setDisclosureOpen(card, true);

    expect(within(card).queryByRole("link", { name: "Tell a committee member" })).not.toBeInTheDocument();
    expect(card.textContent).toContain("No committee member is currently able to receive messages for your campaign.");

    fireEvent.click(within(card).getByRole("link", { name: "Start an issue" }));
    expect(onStartCase).toHaveBeenCalledTimes(1);
  });

  it("filters Pay and proof cards with the page search and suppresses the guide No matches state when a card matches", async () => {
    renderRights({ on: true, fern: true, lang: "en" });

    const section = (await screen.findByRole("heading", { name: "Pay and proof" })).closest("section");
    const searchInput = screen.getByRole("textbox", { name: /Search/i });

    fireEvent.change(searchInput, { target: { value: "overtime" } });
    await waitFor(() => expect(section.querySelectorAll("details.pay-practice__card").length).toBeGreaterThan(0));
    expect(within(section).getByText("Unpaid overtime")).toBeInTheDocument();
    expect(screen.queryByText(/No guides match/i)).not.toBeInTheDocument();

    fireEvent.change(searchInput, { target: { value: "zzzzzz-no-match" } });
    await waitFor(() => expect(within(section).getByText("No Pay and proof guides match your search.")).toBeInTheDocument());
    expect(screen.getByText(/No guides match/i)).toBeInTheDocument();
  });

  it("shows a recovery alert and retries when loading fails", async () => {
    const load = vi.fn()
      .mockRejectedValueOnce(new Error("boom"))
      .mockResolvedValueOnce({
        schema: "union-ground/pay-practice-rights-cards/v1",
        as_of: "2026-12-14",
        disclaimer: { en: "General information, not legal advice.", es: "Información general, no asesoría legal." },
        cards: [{
          id: "wage-theft",
          title: { en: "Wage theft", es: "Robo de salarios" },
          what_it_is: { en: "Unpaid wages.", es: "Salarios no pagados." },
          signs: { en: ["A", "B", "C"], es: ["A", "B", "C"] },
          record_now: { en: ["Save stubs."], es: ["Guarda talones."] },
          filing_window: {
            federal: { en: "2 years (3 if willful).", es: "2 años (3 si fue intencional)." },
            state_and_contract: { en: "Your state may have its own deadline.", es: "Tu estado puede tener su propio plazo." },
          },
          next_steps: {
            tell_steward: { en: "message your committee contact.", es: "Escribe a tu delegado." },
            start_case: { en: "Start an issue.", es: "Inicia un asunto." },
          },
          provenance: null,
        }],
        source_records: [],
      });

    renderPlain(
      <LanguageProvider lang="en">
        <PayPracticeRights load={load} />
      </LanguageProvider>,
    );

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("Pay and proof guides could not be loaded.");
    fireEvent.click(within(alert).getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(screen.getByText("Wage theft")).toBeInTheDocument());
    expect(load).toHaveBeenCalledTimes(2);
  });
});
