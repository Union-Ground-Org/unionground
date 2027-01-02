import { fireEvent, screen, waitFor, within } from "@testing-library/react";

export const MOVE_OUTCOME = "Management answered in writing";

// Answers the question a case board asks before it moves a case.
export async function answerCaseMove(outcome = MOVE_OUTCOME, { confirm = "Move case" } = {}) {
  const dialog = await waitFor(() => {
    const open = screen.getAllByRole("dialog").find((node) => within(node).queryByRole("button", { name: confirm }));
    if (!open) throw new Error("the board has not asked");
    return open;
  });
  fireEvent.change(within(dialog).getByRole("textbox"), { target: { value: outcome } });
  fireEvent.click(within(dialog).getByRole("button", { name: confirm }));
}
