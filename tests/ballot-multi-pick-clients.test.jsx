// REQ-UNIONGROUND-BALLOTS-ALLOW-ONE-CHOICE-PER-VOTER-20261122 (#9504): a ballot
// can let each voter choose up to its max_selections options. The vote dialog
// says the limit before it is reached, holds back a choice past it, and sends
// every choice in one final vote; one-choice ballots keep the radio and the
// single-choice call.
import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ChoiceDialog } from "../src/components/Dialogs.jsx";
import { clearDeviceParityState } from "../src/lib/deviceParity.js";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { ballotMaxSelections, ballotPlanForDialog, ballotSelectionLimit } from "../src/lib/campaignOptions.js";
import { VotingView } from "../src/views/VotingView.jsx";
import { fallbackData } from "./fixtures/retired-pre-bot/src/data/fallback.js";
import { submitBallot } from "../src/lib/memberApi.js";

// A SpokenMessage that says something now (#17086).
const SPOKEN = (_text, node) => node.matches('[aria-live="polite"][aria-atomic="true"]:not(:empty)');

const ELECTION = {
  id: "trustees",
  kind: "ballot",
  title: "Trustees",
  maxSelections: 2,
  options: [
    { id: "ana", label: "Ana" },
    { id: "ben", label: "Ben" },
    { id: "cy", label: "Cy" },
  ],
};

function renderDialog(item, onSubmit, lang = "en") {
  return render(
    <LanguageProvider lang={lang}>
      <ChoiceDialog item={item} onClose={vi.fn()} onSubmit={onSubmit} />
    </LanguageProvider>,
  );
}

afterEach(() => {
  clearDeviceParityState();
});

describe("multi-pick ballots", () => {
  it.each([
    ["en", "Choose up to 2 options", "You have chosen 2, the most this ballot allows. Clear one to choose another."],
    ["es", "Elige hasta 2 opciones", "Elegiste 2, el máximo que permite esta votación. Quita una para elegir otra."],
  ])("says the limit first, holds back a choice past it and sends every choice (%s)", async (lang, prompt, full) => {
    const onSubmit = vi.fn().mockResolvedValue(true);
    renderDialog(ELECTION, onSubmit, lang);
    expect(screen.getByRole("group", { name: prompt })).toBeVisible();
    expect(screen.queryByRole("radio")).toBeNull();
    fireEvent.click(screen.getByRole("checkbox", { name: "Ana" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "Cy" }));
    expect(screen.getByText(SPOKEN)).toHaveTextContent(full);
    expect(screen.getByRole("checkbox", { name: "Ben" })).toBeDisabled();
    // Clearing one frees a place.
    fireEvent.click(screen.getByRole("checkbox", { name: "Cy" }));
    expect(screen.getByRole("checkbox", { name: "Ben" })).toBeEnabled();
    fireEvent.click(screen.getByRole("checkbox", { name: "Ben" }));
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: lang === "es" ? /Emitir|Enviar/ : /Submit vote|Cast/ }));
    });
    expect(onSubmit).toHaveBeenCalledExactlyOnceWith(["ana", "ben"]);
  });

  it("reviews several chosen answers and sends them as chosen", async () => {
    const onSubmit = vi.fn().mockResolvedValue(true);
    renderDialog({ ...ELECTION, selectedOptions: ["cy", "ana"] }, onSubmit);
    expect(screen.getByText("Your answers: Ana, Cy")).toBeVisible();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /Submit vote|Cast/ }));
    });
    expect(onSubmit).toHaveBeenCalledExactlyOnceWith(["cy", "ana"]);
  });

  it("keeps a one-choice ballot on its radio", () => {
    renderDialog({ ...ELECTION, maxSelections: 1 }, vi.fn());
    expect(screen.getAllByRole("radio")).toHaveLength(3);
    expect(screen.queryByRole("checkbox")).toBeNull();
  });

  // #11542: a one-choice cast on a multi-pick ballot still goes
  // through submit_ballot_choices (the list), never the single-choice call.
  it("sends every multi-pick vote, even one choice, through submit_ballot_choices", async () => {
    const calls = [];
    const client = { rpc: vi.fn(async (name, args) => { calls.push([name, args]); return { data: { receiptCode: "R-1" }, error: null }; }) };
    expect(await submitBallot(client, "trustees", ["ana", "ben"])).toBe("R-1");
    expect(await submitBallot(client, "contract", "yes")).toBe("R-1");
    expect(await submitBallot(client, "contract", ["no"])).toBe("R-1");
    expect(calls).toEqual([
      ["submit_ballot_choices", { p_ballot_id: "trustees", p_option_ids: ["ana", "ben"] }],
      ["submit_ballot_vote", { p_ballot_id: "contract", p_option_id: "yes" }],
      ["submit_ballot_choices", { p_ballot_id: "contract", p_option_ids: ["no"] }],
    ]);
  });

  it("carries the list's several choices into the review dialog with the live row", () => {
    const live = { ...ELECTION, receiptCode: null, closed: false };
    expect(ballotPlanForDialog(live, { kind: "ballot", id: "trustees", selectedOptions: ["ana", "cy"] })).toEqual({ ...live, selectedOption: undefined, selectedOptions: ["ana", "cy"] });
    expect(ballotPlanForDialog(null, { selectedOptions: ["ana"] })).toBeNull();
  });

  it("shows one share for a multi-pick result in the Past votes list and its detail, and fallback copy that does not say pick one", () => {
    const closed = fallbackData.planItems.find((item) => item.kind === "ballot" && item.closed);
    const [first, second, third] = closed.results;
    const multi = {
      ...closed,
      maxSelections: 2,
      quorum: { ...closed.quorum, totalVotes: 10 },
      results: [{ ...first, votes: 6 }, { ...second, votes: 5 }, { ...third, votes: 5 }],
    };
    const open = fallbackData.planItems.find((item) => item.kind === "ballot" && !item.closed);
    const secondOpen = { ...open, id: "ballot-trustees", title: "Trustees", body: "", maxSelections: 2 };
    const data = { ...fallbackData, planItems: [...fallbackData.planItems.map((item) => (item.id === closed.id ? multi : item)), secondOpen] };
    const view = render(
      <LanguageProvider lang="en">
        <VotingView data={data} demo onPlanAction={vi.fn()} onMessageSteward={vi.fn()} onSuggestPoll={vi.fn()} />
      </LanguageProvider>,
    );
    // The secondary multi-pick ballot with no description does not say "Pick one option".
    // #12758 area 4: both looks show the Fern ballot cards; a multi-pick card
    // states its limit and never says "Pick one option".
    const trustees = [...view.container.querySelectorAll(".fern-ballot h2")].find((node) => node.textContent === "Trustees").closest(".fern-ballot");
    expect(trustees.textContent).toContain("Choose up to 2");
    expect(trustees.textContent).not.toContain("Pick one option");
    fireEvent.click([...view.container.querySelectorAll(".voting-tab")][1]);
    const row = view.container.querySelector(".voting-past-row");
    expect(row.textContent).toContain(`${first.label} 60%`);
    fireEvent.click(row);
    const rows = [...view.container.querySelectorAll(".voting-result-row")].map((node) => node.textContent);
    expect(rows[0]).toBe(`${first.label}6 votes · 60%`);
    expect(screen.getByText("Percentages are of voters; each voter could choose up to 2 options.")).toBeVisible();
    view.unmount();
  });

  it("reads the limit from a ballot row and bounds an editor value by the options", () => {
    expect(ballotMaxSelections({ max_selections: 3 })).toBe(3);
    expect(ballotMaxSelections({ maxSelections: 1 })).toBe(1);
    expect(ballotMaxSelections({})).toBe(1);
    expect(ballotSelectionLimit("2", 4)).toBe(2);
    expect(ballotSelectionLimit(9, 4)).toBe(4);
    expect(ballotSelectionLimit(0, 4)).toBe(1);
    expect(ballotSelectionLimit("x", 4)).toBe(1);
  });
});
