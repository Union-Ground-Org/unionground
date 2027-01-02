import { within } from "@testing-library/react";

// The member's case window shows one of four tabs at a time: Status (shown
// first), Timeline, Evidence and Safety. A tab and its panel carry the same
// name, and the Status panel also holds a field called Status, so a test that
// means that field queries inside the panel.
export function caseTabPanel(dialog, name) {
  return within(within(dialog).getByRole("tabpanel", { name }));
}
