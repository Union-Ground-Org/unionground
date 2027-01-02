import { fireEvent, screen, within } from "@testing-library/react";

// Answers yes to the shared question (ConfirmActionDialog), whose confirm
// button is its last one, and returns that button.
export function confirmButton() {
  return within(screen.getByTestId("confirm-action")).getAllByRole("button").at(-1);
}
export function confirmChange() {
  fireEvent.click(confirmButton());
}
