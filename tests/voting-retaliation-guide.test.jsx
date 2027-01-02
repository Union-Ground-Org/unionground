// #14158: before a secret ballot, under its secrecy line,
// the member can open what the rights guide says about retaliation, in every
// web look. The line is absent once the member has voted, on a closed ballot,
// and wherever the US-only guide is not offered (no opener).
import { fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { clearDeviceParityState } from "../src/lib/deviceParity.js";
import { WorkspaceThemeContext } from "../src/lib/workspaceTheme.js";
import { VotingView } from "../src/views/VotingView.jsx";

const open = {
  id: "ballot-open",
  kind: "ballot",
  title: "Coverage proposal",
  body: "Set the next coverage schedule.",
  closesAt: "2090-07-20T02:30:00Z",
  timeZone: "America/Los_Angeles",
  options: [{ id: "adopt", label: "Adopt" }, { id: "defer", label: "Defer" }],
};
const voted = { ...open, id: "ballot-voted", title: "Safety proposal", selectedOption: "adopt", receiptCode: "SG-ABCD-EFGH" };
const closed = { ...open, id: "ballot-closed", title: "Closed budget proposal", closed: true, results: [{ optionId: "adopt", label: "Adopt", votes: 3 }] };

const copy = {
  en: { note: "The rights guide is general information, not legal advice.", link: "Read what the rights guide says about retaliation" },
  es: { note: "La guía de derechos es información general, no asesoría legal.", link: "Lee lo que dice la guía de derechos sobre las represalias" },
};

function setup({ theme, alt = false, lang = "en", planItems = [open, voted, closed], onOpenRetaliationGuide }) {
  return render(
    <LanguageProvider lang={lang}>
      <WorkspaceThemeContext.Provider value={theme}>
        <VotingView desktop alt={alt} onPlanAction={vi.fn()} data={{ planItems }} onOpenRetaliationGuide={onOpenRetaliationGuide} />
      </WorkspaceThemeContext.Provider>
    </LanguageProvider>,
  );
}

afterEach(() => clearDeviceParityState());

const looks = [
  { name: "Workspace layout", theme: "union-ground" },
  { name: "alternate shell", theme: "union-ground", alt: true },
];

it.each(looks.flatMap((look) => ["en", "es"].map((lang) => ({ ...look, lang }))))(
  "$name ($lang): the guide link sits under an open ballot's secrecy line and opens the guide",
  ({ theme, alt, lang }) => {
    const opener = vi.fn();
    const { container } = setup({ theme, alt, lang, onOpenRetaliationGuide: opener });
    const links = screen.getAllByRole("link", { name: copy[lang].link });
    expect(links.length).toBeGreaterThan(0);
    for (const note of container.querySelectorAll("[data-ballot-retaliation-note]")) {
      expect(note).toHaveTextContent(copy[lang].note);
    }
    expect(opener).not.toHaveBeenCalled();
    fireEvent.click(links[0]);
    expect(opener).toHaveBeenCalledOnce();
  },
);

it.each(looks)("$name: no guide line once the member has voted or the ballot has closed", ({ theme, alt }) => {
  setup({ theme, alt, planItems: [voted, closed], onOpenRetaliationGuide: vi.fn() });
  expect(screen.queryByRole("link", { name: copy.en.link })).not.toBeInTheDocument();
});

it.each(looks)("$name: no guide line where the guide is not offered", ({ theme, alt }) => {
  setup({ theme, alt, onOpenRetaliationGuide: null });
  expect(screen.queryByText(copy.en.note)).not.toBeInTheDocument();
  expect(screen.queryByRole("link", { name: copy.en.link })).not.toBeInTheDocument();
});

it("Fern: the voted ballot's card carries no guide line", () => {
  setup({ theme: "union-ground", onOpenRetaliationGuide: vi.fn() });
  const votedCard = within(screen.getByRole("article", { name: voted.title }));
  expect(votedCard.queryByRole("link", { name: copy.en.link })).not.toBeInTheDocument();
  const openCard = within(screen.getByRole("article", { name: open.title }));
  expect(openCard.getByRole("link", { name: copy.en.link })).toBeVisible();
});
