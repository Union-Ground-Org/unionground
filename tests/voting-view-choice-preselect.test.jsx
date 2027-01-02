// Tapped-option preselection for the member Voice screen
// (UX-UG-VOTING-BALLOT-OPTION-BUTTONS-DROP-TAPPED-CHOICE-20260920).
// Every option surface — the primary ballot hero, additional ballot rows and
// pulse cards — must open the confirmation dialog with the exact tapped
// option already selected, every configured hero option (including a third
// choice such as Abstain) must be reachable from the hero row, and nothing
// may submit before the member explicitly activates the confirmation control.
// The hero row must also wrap its full option set at phone widths (up to 20
// configured choices) instead of squeezing them into one non-wrapping row.
import { readFileSync } from "node:fs";
import { useState } from "react";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../src/App.jsx";
import { ChoiceDialog } from "../src/components/Dialogs.jsx";
import { fallbackData } from "./fixtures/retired-pre-bot/src/data/fallback.js";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { applyDeviceParityState, clearDeviceParityState } from "../src/lib/deviceParity.js";
import { VotingView } from "../src/views/VotingView.jsx";
import { WorkspaceThemeContext } from "../src/lib/workspaceTheme.js";
import { primeDemoHat } from "./helpers/demoHat.js";

const primaryBallot = fallbackData.planItems.find((item) => item.kind === "ballot" && !item.closed);
const pulse = fallbackData.planItems.find((item) => item.kind === "pulse" && !item.closed);
// A second open ballot exercises the additional-ballot option row; the
// primary hero stays the first open ballot.
const additionalBallot = { ...primaryBallot, id: "ballot-extra", title: "Extra contract", receiptCode: null };

const data = {
  ...fallbackData,
  planItems: [...fallbackData.planItems, additionalBallot],
};

function renderVoting(onPlanAction) {
  return render(
    // #12758 area 4: Fern and Proxy both draw the Fern ballots (covered by the App
    // test below). These cases pin the plain surfaces, now reached only with no
    // workspace theme, until area 15 removes them.
    <WorkspaceThemeContext.Provider value={null}><LanguageProvider lang="en">
      <VotingView data={data} demo onPlanAction={onPlanAction} />
    </LanguageProvider></WorkspaceThemeContext.Provider>,
  );
}

function renderChoiceDialog(item, onSubmit = vi.fn()) {
  return {
    onSubmit,
    view: render(
      <LanguageProvider lang="en">
        <ChoiceDialog item={item} onClose={vi.fn()} onSubmit={onSubmit} />
      </LanguageProvider>,
    ),
  };
}

afterEach(() => {
  clearDeviceParityState();
});

describe("VotingView tapped-option surfaces", () => {
  it("renders every configured hero option, including the third choice", () => {
    const view = renderVoting(vi.fn());
    const hero = view.container.querySelector(".voting-hero");
    const buttons = [...hero.querySelectorAll("button")].filter((button) =>
      (primaryBallot.options || []).some((option) => option.label === button.textContent),
    );
    expect(buttons).toHaveLength(primaryBallot.options.length);
    for (const option of primaryBallot.options) {
      expect(buttons.some((button) => button.textContent === option.label)).toBe(true);
    }
    view.unmount();
  });

  it("names the question for options in the hero, extra ballot and pulse", () => {
    const { container } = renderVoting(vi.fn());
    for (const [selector, item] of [[".voting-hero", primaryBallot], [".voting-extra", additionalBallot], [`#survey-${pulse.id}`, pulse]]) {
      for (const option of item.options) {
        expect(within(container.querySelector(selector)).getByRole("button", { name: `${option.label}: ${item.title}` })).toHaveTextContent(option.label);
      }
    }
  });

  it("preselects the exact option tapped on the primary ballot hero", () => {
    const onPlanAction = vi.fn();
    const view = renderVoting(onPlanAction);
    const abstain = (primaryBallot.options || []).find((option) => /abstain/i.test(option.label));
    const button = [...view.container.querySelectorAll(".voting-hero__actions button")]
      .find((candidate) => candidate.textContent === abstain.label);
    fireEvent.click(button);
    expect(onPlanAction).toHaveBeenCalledTimes(1);
    const item = onPlanAction.mock.calls[0][0];
    expect(item.id).toBe(primaryBallot.id);
    expect(item.selectedOption).toBe(abstain.id);
    view.unmount();
  });

  it("carries the selected option into review from an additional ballot row", () => {
    const onPlanAction = vi.fn();
    const view = renderVoting(onPlanAction);
    const row = view.container.querySelector(".voting-extra");
    const option = (additionalBallot.options || [])[1];
    const button = [...row.querySelectorAll(".voting-option")].find((candidate) => candidate.textContent.includes(option.label));
    fireEvent.click(button);
    expect(onPlanAction).not.toHaveBeenCalled();
    fireEvent.click(within(row).getByRole("button", { name: "Review & submit" }));
    expect(onPlanAction).toHaveBeenCalledTimes(1);
    const item = onPlanAction.mock.calls[0][0];
    expect(item.id).toBe(additionalBallot.id);
    expect(item.selectedOption).toBe(option.id);
    view.unmount();
  });

  it("preselects the exact option tapped on a pulse card", () => {
    const onPlanAction = vi.fn();
    const view = renderVoting(onPlanAction);
    const card = view.container.querySelector(`#survey-${pulse.id}`);
    const option = (pulse.options || [])[2];
    const button = [...card.querySelectorAll(".voting-pulse__opt")].find((candidate) => candidate.textContent === option.label);
    fireEvent.click(button);
    expect(onPlanAction).toHaveBeenCalledTimes(1);
    const item = onPlanAction.mock.calls[0][0];
    expect(item.id).toBe(pulse.id);
    expect(item.selectedOption).toBe(option.id);
    view.unmount();
  });
});

describe("ChoiceDialog tapped-option preselection", () => {
  it("shows the tapped ballot answer as an accessible summary and submits only that answer", () => {
    const option = primaryBallot.options[2];
    const { onSubmit } = renderChoiceDialog({ ...primaryBallot, selectedOption: option.id });
    const dialog = screen.getByRole("dialog", { name: primaryBallot.title });
    expect(dialog).toHaveAccessibleDescription(`Your answer: ${option.label}`);
    expect(within(dialog).queryByRole("radio")).not.toBeInTheDocument();
    expect(within(dialog).queryByText("Choose one response")).not.toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Change answer" })).toBeInTheDocument();
    expect(onSubmit).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole("button", { name: "Submit vote" }));
    expect(onSubmit).toHaveBeenCalledExactlyOnceWith(option.id);
  });

  it("submits the shown answer even when the persisted draft holds a different option", () => {
    const tapped = primaryBallot.options[2];
    const stale = primaryBallot.options[0];
    applyDeviceParityState(`choice.${primaryBallot.id}.selected`, stale.id);
    const { onSubmit } = renderChoiceDialog({ ...primaryBallot, selectedOption: tapped.id });
    expect(screen.getByRole("dialog")).toHaveAccessibleDescription(`Your answer: ${tapped.label}`);
    fireEvent.click(screen.getByRole("button", { name: "Submit vote" }));
    expect(onSubmit).toHaveBeenCalledExactlyOnceWith(tapped.id);
  });

  it("asks the member to change an answer removed before review", () => {
    const { onSubmit } = renderChoiceDialog({ ...primaryBallot, selectedOption: "removed-option" });
    const dialog = screen.getByRole("dialog");
    expect(dialog).toHaveAccessibleDescription("This answer is no longer available.");
    const submit = within(dialog).getByRole("button", { name: "Submit vote" });
    expect(submit).toHaveAttribute("aria-disabled", "true");
    expect(submit).toHaveAccessibleDescription("Choose another answer to submit your vote.");
    fireEvent.click(submit);
    expect(onSubmit).not.toHaveBeenCalled();
    expect(within(dialog).getByRole("button", { name: "Change answer" })).toBeEnabled();
  });

  it("keeps the confirmation control disabled until a selection exists on an unpreselected open", () => {
    const { onSubmit, view } = renderChoiceDialog({ ...primaryBallot, selectedOption: "" });
    const confirm = view.container.querySelector(".dialog-primary");
    expect(confirm).toHaveAttribute("aria-disabled", "true");
    fireEvent.click(confirm);
    expect(onSubmit).not.toHaveBeenCalled();
    view.unmount();
  });
});

describe("review from an additional ballot card", () => {
  function ReviewFlow({ alt, lang, onSubmit }) {
    const [review, setReview] = useState(null);
    return (
      <LanguageProvider lang={lang}>
        <VotingView alt={alt} desktop data={data} onPlanAction={setReview} />
        {review && <ChoiceDialog item={review} onClose={() => setReview(null)} onSubmit={onSubmit} />}
      </LanguageProvider>
    );
  }

  it.each([
    [false, "en"], [true, "en"], [false, "es"], [true, "es"],
  ])("returns to the card and submits the updated answer (alt=%s, %s)", async (alt, lang) => {
    const spanish = lang === "es";
    const onSubmit = vi.fn().mockResolvedValue(true);
    render(<ReviewFlow alt={alt} lang={lang} onSubmit={onSubmit} />);
    // #12758 area 4: both looks and both shells draw the Fern ballot card: its
    // review button is disabled until an answer is chosen and says why below it.
    const card = within(screen.getByRole("article", { name: additionalBallot.title }));
    const review = card.getByRole("button", { name: spanish ? "Revisar y enviar" : "Review & submit" });
    expect(review).toBeDisabled();
    expect(review).toHaveAccessibleDescription(spanish ? /Elige una respuesta para revisar tu voto/ : /Choose an answer to review your vote/);
    fireEvent.click(review);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();

    const [first, second] = additionalBallot.options;
    const option = ({ label }) => card.getByRole("radio", { name: label });
    const answer = ({ label }) => `${spanish ? "Tu respuesta" : "Your answer"}: ${label}`;
    fireEvent.click(option(first));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    review.focus();
    fireEvent.click(review);
    const dialog = screen.getByRole("dialog", { name: additionalBallot.title });
    expect(dialog).toHaveAccessibleDescription(answer(first));
    expect(within(dialog).queryByRole("radio")).not.toBeInTheDocument();
    expect(within(dialog).getByText(spanish ? /tu voto es definitivo/i : /your vote is final/i)).toBeInTheDocument();

    fireEvent.click(within(dialog).getByRole("button", { name: spanish ? "Cambiar respuesta" : "Change answer" }));
    await waitFor(() => expect(review).toHaveFocus());
    expect(option(first)).toHaveAttribute("aria-checked", "true");
    expect(onSubmit).not.toHaveBeenCalled();

    fireEvent.click(option(second));
    fireEvent.click(review);
    const updated = screen.getByRole("dialog", { name: additionalBallot.title });
    expect(updated).toHaveAccessibleDescription(answer(second));
    fireEvent.click(within(updated).getByRole("button", { name: spanish ? "Enviar voto" : "Submit vote" }));
    expect(onSubmit).toHaveBeenCalledExactlyOnceWith(second.id);
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  });
});

describe("hero option row phone layout contract", () => {
  // jsdom performs no layout, so the 390px multi-option behaviour is pinned
  // as a stylesheet contract (same pattern as task-templates-responsive).
  const styles = readFileSync("src/styles.css", "utf8");

  it("wraps the full hero option set at phone widths with touch-target floors", () => {
    expect(styles).toMatch(/\.voting-hero__actions \{[^}]*flex-wrap: wrap/s);
    expect(styles).toMatch(
      /\.voting-hero__approve, \.voting-hero__reject \{[^}]*flex: 1 1 140px; min-width: 96px; min-height: 50px/s,
    );
    expect(styles).not.toContain(".voting-hero__actions { display: flex; gap: 9px; margin-top: 12px; }");
  });

  it("feeds every configured option into the wrapping hero row", () => {
    // CampaignsView permits up to 20 options; a representative wide ballot
    // must render every choice inside the actions container so the wrapping
    // rule can lay them out at 390px.
    const wideOptions = Array.from({ length: 8 }, (_, index) => ({ id: `opt-${index}`, label: `Choice ${index + 1}` }));
    const wideData = {
      ...data,
      planItems: data.planItems.map((item) => (item.id === primaryBallot.id ? { ...item, options: wideOptions } : item)),
    };
    // #12758 area 4: the plain hero row is now reached only with no workspace
    // theme (Fern's cards list every option as a radio); kept until area 15.
    const view = render(
      <WorkspaceThemeContext.Provider value={null}><LanguageProvider lang="en">
        <VotingView data={wideData} demo onPlanAction={vi.fn()} />
      </LanguageProvider></WorkspaceThemeContext.Provider>,
    );
    const actions = view.container.querySelector(".voting-hero__actions");
    const buttons = [...actions.querySelectorAll("button")];
    expect(buttons).toHaveLength(wideOptions.length);
    for (const option of wideOptions) {
      expect(buttons.some((button) => button.textContent === option.label)).toBe(true);
    }
    view.unmount();
  });
});

describe("App voting route tapped-option wiring", () => {
  beforeEach(() => {
    window.scrollTo = vi.fn();
    global.fetch = vi.fn().mockRejectedValue(new Error("offline test"));
  });

  it("reviews a Fern card answer, returns focus to change it, and issues a preview receipt after confirmation", async () => {
    const abstain = (primaryBallot.options || []).find((option) => /abstain/i.test(option.label));
    primeDemoHat("member");
    window.history.replaceState({}, "", "/m/voting?demo=1");
    render(<App />);
    const card = await screen.findByRole("article", { name: primaryBallot.title });
    fireEvent.click(within(card).getByRole("radio", { name: abstain.label }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    const review = within(card).getByRole("button", { name: "Review & submit" });
    review.focus();
    fireEvent.click(review);
    const firstReview = await screen.findByRole("dialog");
    expect(firstReview).toHaveAccessibleDescription(`Your answer: ${abstain.label}`);
    fireEvent.click(within(firstReview).getByRole("button", { name: "Change answer" }));
    await waitFor(() => expect(review).toHaveFocus());

    const newOption = primaryBallot.options[0];
    fireEvent.click(within(card).getByRole("radio", { name: newOption.label }));
    fireEvent.click(review);
    const dialog = await screen.findByRole("dialog");
    expect(dialog).toHaveAccessibleDescription(`Your answer: ${newOption.label}`);
    expect(within(dialog).queryByRole("radio")).not.toBeInTheDocument();
    expect(screen.queryByText(/preview receipt/i)).not.toBeInTheDocument();
    const confirm = within(dialog).getByRole("button", { name: "Submit vote" });
    expect(confirm).toBeEnabled();
    fireEvent.click(confirm);
    expect(await screen.findByText(/Vote recorded — preview receipt/)).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  });
});
