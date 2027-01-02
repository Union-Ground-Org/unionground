import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import AltNowPage from "../src/alt/AltNowPage.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { loadMemberApp } from "../src/lib/memberApi.js";
import { RewardsView } from "../src/views/RewardsView.jsx";
import { TodayView } from "../src/views/TodayView.jsx";
import { VotingView } from "../src/views/VotingView.jsx";
import { createMemberBackendHarness } from "./helpers/memberBackendHarness.js";

const receipts = "table:member_ballot_receipts";
const points = "rpc:get_member_rewards_summary";
const day = 86400000;
const ballot = (id, close) => ({
  id, title: id, closes_at: new Date(Date.now() + close * day).toISOString(), active: close > 0,
  member_ballot_options: [{ id: "option-1", label: "First", order_index: 1 }],
});

function setup(failed, rows = {}) {
  const { state, user, scopedClient } = createMemberBackendHarness();
  const member = user("member-1");
  const client = scopedClient(member, () => null);
  state.fail = failed;
  Object.assign(state.rows, rows);
  return { state, read: () => loadMemberApp(client, member) };
}

it.each([
  ["en", false, "Ballot receipts could not be loaded.", "Try again", "Cast my vote", "No open votes"],
  ["es", true, "No se pudieron cargar los comprobantes de voto.", "Reintentar", "Emitir mi voto", "No hay votos abiertos"],
])("does not present a voted ballot as unvoted while receipts fail (%s)", async (lang, alt, message, retryText, cast, empty) => {
  const { state, read } = setup(receipts, {
    "table:member_ballots": [ballot("Fictional open ballot", 5), ballot("Fictional past ballot", -30)],
    [receipts]: [
      { ballot_id: "Fictional open ballot", receipt_code: "SG-ABCD-EFGH" },
      { ballot_id: "Fictional past ballot", receipt_code: "SG-IJKL-MNOP" },
    ],
  });
  const vote = vi.fn();
  const Home = alt ? AltNowPage : TodayView;
  const retry = vi.fn(async () => {
    state.fail = null;
    view.rerender(ui(await read()));
  });
  const ui = (data) => <LanguageProvider lang={lang}>
    <div data-testid="home"><Home data={data} onPlanAction={vote} desktop retrySnapshot={retry} /></div>
    <div data-testid="voting"><VotingView data={data} onPlanAction={vote} desktop alt={alt} retrySnapshot={retry} /></div>
  </LanguageProvider>;
  const view = render(ui(await read()));
  for (const id of ["home", "voting"]) {
    const region = within(screen.getByTestId(id));
    expect(region.getByText(message)).toHaveAttribute("role", "alert");
    expect(region.queryByRole("button", { name: cast })).not.toBeInTheDocument();
    expect(region.queryByText(empty)).not.toBeInTheDocument();
  }
  fireEvent.click(within(screen.getByTestId("voting")).getByRole("button", { name: retryText }));
  expect(retry).toHaveBeenCalledWith(receipts);
  expect((await screen.findAllByText(/SG-ABCD-EFGH/)).length).toBeGreaterThan(0);
  expect((await read()).planItems.find((item) => item.id === "Fictional past ballot")?.receiptCode).toBe("SG-IJKL-MNOP");
  expect(vote).not.toHaveBeenCalled();
});
