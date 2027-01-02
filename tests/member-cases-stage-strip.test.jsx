// BUG-UG-MY-CASES-STEPPER-PRINTS-CASE-NOTES-AS-STEPS-20261122 (#9569,
// site audit B-8): My issues on a wide screen once printed every note in full
// as if it were a step. The stage strip is gone; an open issue is a card now.
// It says "Open", shows the newest note as the latest one, and draws no stage,
// because this edition has no grievance stages. The whole history stays in the
// issue's window.
import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { CasesView } from "../src/views/CasesView.jsx";

const INTAKE_NOTE = "Intake call with Marcus. Marcus reported the AC failure on van T-14 to the garage three times.";
const LETTER_NOTE = "Got the letter from HR today. Do I need to sign it?";

function memberCase(id, step, updates = []) {
  return { id, reference: `GR-${id}`, title: `Case ${id}`, type: "Grievance", status: "active", step, deadline: "Nov 13", deadlineValue: "2026-11-13", overdue: false, updates, files: [] };
}

const notes = [
  { id: "n1", body: INTAKE_NOTE, created_at: "2026-09-15T14:00:00Z" },
  { id: "n2", body: LETTER_NOTE, created_at: "2026-09-18T14:00:00Z" },
];

function cards(view) {
  return [...view.container.querySelectorAll(".fern-case")].map((card) => ({
    state: card.querySelector(".fern-case__step").textContent,
    notes: [...card.querySelectorAll(".fern-case__note")].map((note) => note.textContent),
    text: card.textContent,
  }));
}

afterEach(() => cleanup());

describe("an open issue on a wide screen (#9569)", () => {
  it("says only that an issue is open, never a case note or a stage, and keeps the latest note in the Latest block", () => {
    const view = render(<LanguageProvider lang="en"><CasesView desktop data={{ cases: [memberCase("step2", "Step 2", notes), memberCase("intake", "Intake", notes)] }} /></LanguageProvider>);
    const shown = cards(view);
    expect(shown.map((card) => card.state)).toEqual(["Open", "Open"]);
    for (const card of shown) {
      expect(card.text).not.toMatch(/Step 2|Intake|✓/u);
      // The older note is in the issue's history, not on the card.
      expect(card.text).not.toContain(INTAKE_NOTE.slice(0, 24));
      expect(card.notes).toHaveLength(1);
      expect(card.notes[0]).toMatch(/^Latest/u);
      expect(card.notes[0]).toContain(LETTER_NOTE);
    }
  });

  it("names the state in Spanish and draws no stage for any stored step", () => {
    const view = render(<LanguageProvider lang="es"><CasesView desktop data={{ cases: [memberCase("s3", "Step 3", notes), memberCase("arb", "Arbitration", notes), memberCase("custom", "Hearing prep")] }} /></LanguageProvider>);
    const shown = cards(view);
    expect(shown.map((card) => card.state)).toEqual(["Abierto", "Abierto", "Abierto"]);
    for (const card of shown) expect(card.text).not.toMatch(/Step 3|Paso 3|Arbitra|Hearing prep|Resolución/u);
  });


  // A note that is no longer drawn in the strip is still
  // reachable from the card, in the Full case history.
});
