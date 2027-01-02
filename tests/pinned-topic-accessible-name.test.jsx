// BUG-UG-PINNED-CHIP-JOINS-TOPIC-TITLE-IN-ACCESSIBLE-NAME-20261202
// (#11688): the pinned chip is an inline span before the topic title. Without
// a space between them the row button's accessible name read
// "PinnedDoor lock broken at Larkspur Residence" (Spanish "FijadoDoor …").
import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { t as translate } from "../src/lib/i18n.js";
import { OrganizeSpace } from "../src/views/ProductHubView.jsx";

const SPACE = {
  id: "space-1",
  name: "Safety",
  visibility: "chapter",
  threads: [
    { id: "thread-1", title: "Door lock broken at Larkspur Residence", kind: "issue", status: "open", pinned_at: "2026-12-01T12:00:00Z", posts: [] },
    { id: "thread-2", title: "Ice on the back steps", kind: "issue", status: "open", pinned_at: null, posts: [] },
  ],
};
const CONTROLS = { switches: { channelPinning: true }, spaces: {} };

function renderSpace(lang) {
  const t = (key, vars) => translate(lang, key, vars);
  return render(
    <LanguageProvider lang={lang}>
      <OrganizeSpace space={SPACE} canStaff={false} canCreateThread={false} t={t} onOpen={vi.fn()} channelControls={CONTROLS} />
    </LanguageProvider>,
  );
}

describe("pinned topic row accessible name (#11688)", () => {
  it.each([
    ["en", "Pinned"],
    ["es", translate("es", "channelControls.pinnedChip")],
  ])("separates the pinned chip from the title (%s)", (lang, chip) => {
    renderSpace(lang);
    const row = screen.getByRole("button", { name: new RegExp(`^${chip} Door lock broken at Larkspur Residence`) });
    expect(row).toBeVisible();
    expect(screen.queryByRole("button", { name: new RegExp(`${chip}Door`) })).toBeNull();
    // An unpinned topic has no chip and no leading space.
    expect(screen.getByRole("button", { name: /^Ice on the back steps/ })).toBeVisible();
  });
});
