import { render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { GoalBreakdown } from "../src/features/organizationIntelligence/GoalBreakdown.jsx";

async function open(payload, lang = "en") {
  render(<GoalBreakdown actionId="action" load={vi.fn(async () => payload)} lang={lang} />);
  const details = screen.getByText(lang === "es" ? "Avance por turno y clasificación" : "Progress by shift and classification").closest("details");
  details.open = true;
  await waitFor(() => expect(within(details).getAllByRole("list")).toHaveLength(2));
  return details;
}

describe("collective action goal breakdown privacy (#13865)", () => {
  it.each([
    ["en", "Hidden", "This breakdown is hidden to protect small groups. Each group needs at least 25 people."],
    ["es", "Oculto", "Este desglose se oculta para proteger a los grupos pequeños. Cada grupo necesita al menos 25 personas."],
  ])("keeps server-withheld groups and their reason visible in %s, with the exact joined total", async (lang, hidden, reason) => {
    const details = await open({ targetCount: 100, participantCount: 24,
      byShift: [{ label: "Night", count: null, suppressed: true }],
      byClassification: [{ label: null, count: null, suppressed: true }],
    }, lang);
    expect(within(details).getAllByRole("listitem").map((row) => row.textContent)).toEqual([
      `Night${hidden}`, `${lang === "es" ? "No compartido" : "Not shared"}${hidden}`,
    ]);
    expect(within(details).getAllByText(reason)).toHaveLength(2);
    expect(within(details).getByText(lang === "es" ? "24 de 100 hacia la meta" : "24 of 100 toward the goal")).toBeVisible();
  });

  it("fails closed on an older raw response and withholds the rest of that dimension to prevent subtraction", async () => {
    const details = await open({ targetCount: 100, participantCount: 49,
      byShift: [{ label: "Day", count: 25 }, { label: "Night", count: 24 }],
      byClassification: [{ label: "Driver", count: 49 }],
    });
    expect(within(details).getAllByRole("listitem").map((row) => row.textContent)).toEqual([
      "DayHidden", "NightHidden", "Driver49",
    ]);
  });

  it("shows counts at and above 25 when the whole dimension meets the floor", async () => {
    const details = await open({ targetCount: 100, participantCount: 51,
      byShift: [{ label: "Day", count: 25 }, { label: "Night", count: 26 }],
      byClassification: [{ label: "Driver", count: 51 }],
    });
    expect(within(details).getAllByRole("listitem").map((row) => row.textContent)).toEqual(["Day25", "Night26", "Driver51"]);
    expect(within(details).queryByText("Hidden")).toBeNull();
  });
});
