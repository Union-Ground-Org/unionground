import { fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { clearDeviceParityState } from "../src/lib/deviceParity.js";
import { WorkspaceThemeContext } from "../src/lib/workspaceTheme.js";
import { VotingView } from "../src/views/VotingView.jsx";

const first = {
  id: "ballot-coverage",
  kind: "ballot",
  title: "Coverage proposal",
  body: "Set the next coverage schedule.",
  closesAt: "2090-07-20T02:30:00Z",
  timeZone: "America/Los_Angeles",
  options: [{ id: "adopt", label: "Adopt" }, { id: "defer", label: "Defer" }, { id: "abstain", label: "Abstain" }],
  quorum: { totalVotes: 9, quorumTarget: 20 },
};
const voted = {
  ...first,
  id: "ballot-safety",
  title: "Safety proposal",
  selectedOption: "adopt",
  receiptCode: "SG-ABCD-EFGH",
  options: [{ id: "adopt", label: "Private safety option" }],
  quorum: { totalVotes: 27, quorumTarget: 20 },
};
const noCode = { id: "ballot-participated", kind: "ballot", title: "Past submission", participated: true };
const past = { ...first, id: "ballot-budget", title: "Closed budget proposal", closed: true, results: [{ optionId: "adopt", label: "Adopt", votes: 3 }] };

function setup({ theme = "union-ground", desktop = true, alt = false, lang = "en", data, ...props } = {}) {
  const onPlanAction = vi.fn();
  const ui = (snapshot) => (
    <LanguageProvider lang={lang}>
      <WorkspaceThemeContext.Provider value={theme}>
        <VotingView desktop={desktop} alt={alt} onPlanAction={onPlanAction} data={snapshot} {...props} />
      </WorkspaceThemeContext.Provider>
    </LanguageProvider>
  );
  const result = render(ui(data ?? {
    planItems: [first, voted, noCode, past],
  }));
  return { ...result, onPlanAction, update: (snapshot) => result.rerender(ui(snapshot)) };
}

afterEach(() => clearDeviceParityState());

it.each([{ desktop: true }, { desktop: false }, { alt: true }])("uses the same real Fern ballots in %j", (layout) => {
  const { onPlanAction } = setup(layout);
  const firstCard = within(screen.getByRole("article", { name: first.title }));
  const receiptCard = within(screen.getByRole("article", { name: voted.title }));
  expect(screen.getByRole("region", { name: "Voting progress" })).toHaveTextContent("2 of 3 open ballots cast");
  expect(firstCard.getByText(first.body)).toBeVisible();
  expect(firstCard.getByText(/Jul 19, 2090.*7:30 PM PDT/)).toBeVisible();
  expect(firstCard.getByText("45%")).toBeVisible();
  expect(firstCard.getByText("Quorum not reached yet")).toBeVisible();
  expect(receiptCard.getByText("100%")).toBeVisible();
  expect(receiptCard.getByText("Quorum reached", { exact: true })).toBeVisible();
  const noTurnoutCard = within(screen.getByRole("article", { name: noCode.title }));
  expect(noTurnoutCard.getByText("Turnout for this ballot isn't available yet.")).toBeVisible();
  expect(noTurnoutCard.queryByRole("button", { name: /Campaign quorum/i })).not.toBeInTheDocument();
  expect(receiptCard.getByText(/SG-ABCD-EFGH/)).toBeVisible();
  expect(receiptCard.queryByText("Private safety option")).not.toBeInTheDocument();
  expect(receiptCard.queryByRole("radio")).not.toBeInTheDocument();
  expect(noTurnoutCard.queryByRole("radio")).not.toBeInTheDocument();
  const submit = firstCard.getByRole("button", { name: "Review & submit" });
  expect(submit).toBeDisabled();
  const radios = firstCard.getAllByRole("radio");
  radios[0].focus();
  fireEvent.keyDown(radios[0], { key: "End" });
  expect(radios[2]).toHaveFocus();
  expect(radios[2]).toBeChecked();
  expect(onPlanAction).not.toHaveBeenCalled();
  fireEvent.click(submit);
  expect(onPlanAction).toHaveBeenCalledWith(expect.objectContaining({ id: first.id, selectedOption: "abstain" }));
  fireEvent.click(firstCard.getByRole("button", { name: /Campaign quorum/i }));
  expect(screen.getByRole("dialog")).toHaveTextContent("45%");
});

it("filters the current ballot list without masking the past route", () => {
  setup();
  const filters = within(screen.getByRole("group", { name: "Filter open ballots" }));
  fireEvent.click(filters.getByRole("button", { name: "To vote · 1" }));
  expect(screen.getByRole("article", { name: first.title })).toBeVisible();
  expect(screen.queryByRole("article", { name: voted.title })).not.toBeInTheDocument();
  fireEvent.click(filters.getByRole("button", { name: "Voted · 2" }));
  expect(screen.queryByRole("article", { name: first.title })).not.toBeInTheDocument();
  expect(screen.getByRole("article", { name: voted.title })).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Past votes" }));
  fireEvent.click(screen.getByRole("button", { name: /Closed budget proposal/ }));
  expect(screen.getByRole("dialog")).toHaveTextContent("Adopt");
});

it("renders localized choices, no invented reward and a named empty filter", () => {
  setup({ lang: "es", data: { planItems: [{ ...first, options: [{ id: "defer", label: "Aplazar" }] }] } });
  expect(screen.getByRole("region", { name: "Tu avance en las votaciones" })).toHaveTextContent("Votaste en 0 de 1 votación abierta");
  expect(screen.getByRole("radio", { name: "Aplazar" })).toBeVisible();
  expect(screen.getByText("Aún no hay quórum")).toBeVisible();
  expect(screen.queryByText(/pts/)).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Revisar y enviar" })).toBeDisabled();
  fireEvent.click(screen.getByRole("button", { name: "Votadas · 0" }));
  expect(screen.getByText("Aún no has votado en ninguna de estas votaciones.")).toBeVisible();
});

it("uses the existing confirmation even for a ballot with no loaded options", () => {
  const { onPlanAction } = setup({ data: { planItems: [{ ...first, options: [], quorum: null }] } });
  fireEvent.click(screen.getByRole("button", { name: "Cast my vote" }));
  expect(onPlanAction).toHaveBeenCalledWith(expect.objectContaining({ id: first.id }));
  expect(screen.queryByRole("button", { name: /Campaign quorum/i })).not.toBeInTheDocument();
});

it.each([false, true])("keeps the receipt failure and retry in Fern (alternate: %s)", (alt) => {
  const retrySnapshot = vi.fn();
  setup({ alt, retrySnapshot, data: { planItems: [], ballotReceiptsUnavailable: true } });
  expect(screen.getByRole("alert")).toHaveTextContent("Ballot receipts could not be loaded.");
  expect(screen.queryByRole("region", { name: "Voting progress" })).not.toBeInTheDocument();
  expect(screen.queryByRole("heading", { name: "No open votes" })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Try again" }));
  expect(retrySnapshot).toHaveBeenCalledWith("table:member_ballot_receipts");
});

it("labels demo receipt codes as samples and gives Union green the Fern vote layout", () => {
  const sample = setup({ demo: true, data: { planItems: [voted] } });
  expect(screen.getByText(/preview receipt SG-ABCD-EFGH/i)).toBeVisible();
  expect(screen.queryByRole("link", { name: "Verify my receipt" })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "To vote · 0" }));
  expect(screen.getByText("You’ve voted on every open ballot.")).toBeVisible();
  sample.unmount();

  // #12758 area 4: Proxy (Union green) takes the Fern ballots; Abstain is one of the choices.
  setup({ theme: "union-ground", desktop: false });
  expect(screen.getByRole("region", { name: "Voting progress" })).toBeVisible();
  expect(screen.getAllByRole("radio", { name: /Abstain/ }).length).toBeGreaterThan(0);
});
