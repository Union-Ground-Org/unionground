// REQ-UG-NAVIGATION-HELP-AND-SETUP-COPY-20261030, findings 85 and 99:
// Compass, Be heard and Member support carry a plain one-line explanation where
// the menu lists them, and the unexplained terms on Workload log and Messages
// (PER time, Attention Queue, "Choose how Messages works", the direct-contact
// reward) read plainly. Feature names themselves do not change.
import { render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { DesktopRail } from "../src/components/DesktopRail.jsx";
import { MobileCardNav } from "../src/components/MobileCardNav.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { NAV_HINT_KEYS } from "../src/lib/mobileNav.js";
import { catalogue, t as translate } from "../src/lib/i18n.js";
import { keepKeyboardShortcutsOn } from "./helpers/keyboardShortcuts.js";

keepKeyboardShortcutsOn();

const en = (key, vars) => translate("en", key, vars);
const es = (key, vars) => translate("es", key, vars);

function rail(props = {}, lang = "en") {
  return render(<LanguageProvider lang={lang}><DesktopRail renderMode="desktop" active="today" onNavigate={vi.fn()} onAsk={vi.fn()} {...props} /></LanguageProvider>);
}

describe("menu explanations", () => {
  it("has an English and Spanish line for each explained entry, and keeps the names", () => {
    expect(Object.keys(NAV_HINT_KEYS)).toEqual(["compass", "voice", "member-support", "voting"]);
    for (const key of Object.values(NAV_HINT_KEYS)) {
      expect(catalogue.en[key], key).toEqual(expect.any(String));
      expect(catalogue.es[key], key).toEqual(expect.any(String));
      expect(catalogue.es[key]).not.toBe(catalogue.en[key]);
    }
    expect(en("nav.compass")).toBe("Union Ground Guide");
    expect(en("morehub.beHeard")).toBe("Be heard");
    expect(en("nav.memberSupport")).toBe("Worker support");
  });


  it("uses the Spanish lines in the Spanish rail", () => {
    rail({}, "es");
    const nav = screen.getByRole("navigation", { name: es("nav.primary") });
    expect(within(nav).getByRole("link", { name: es("morehub.beHeard") })).toHaveAccessibleDescription(es("nav.hint.voice"));
  });

  it("shows the line under each entry on the phone All features card, without renaming it", () => {
    render(<LanguageProvider lang="en"><MobileCardNav onNavigate={vi.fn()} onAsk={vi.fn()} onNotifications={vi.fn()} onProfile={vi.fn()} shortcutKeys={["today"]}><p>feed</p></MobileCardNav></LanguageProvider>);
    const card = document.getElementById("card-nav-panel-features");
    const support = within(card).getByRole("link", { name: "Worker support" });
    expect(support).toHaveAccessibleDescription(en("nav.hint.memberSupport"));
    expect(within(support).getByText(en("nav.hint.memberSupport"))).toBeInTheDocument();
    expect(within(card).getByRole("link", { name: "Be heard" })).toHaveAccessibleDescription(en("nav.hint.voice"));
    const compassRows = within(card).getAllByRole("button", { name: "Union Ground Guide" });
    expect(compassRows.some((row) => row.getAttribute("aria-describedby"))).toBe(true);
  });

});

describe("plain terms on Workload log and Messages", () => {
  // BUG-UG-WORKLOAD-SHOWS-ONE-OFFICES-PERFORMANCE-STANDARDS-TO-EVERY-UNION-20261122
  // (#9497): "PER" was one office's rating system; the line now says
  // performance review in plain words that fit every union.

  // #13571 retired the first-visit chooser and the three workflows, the To-do
  // inbox among them; the Messages layout is Sections or Newest first, in
  // plain words that promise only a change of order.
  it("names the Messages layouts in plain words", () => {
    expect(en("inbox.workflow.settingsBody")).toContain("in sections, or newest first");
    expect(en("inbox.workflow.settingsBody")).not.toMatch(/organization changes|workflow/i);
    expect(es("inbox.workflow.settingsBody")).not.toMatch(/organización|flujo/i);
    expect([en("inbox.workflow.sections.title"), en("inbox.workflow.newest.title")]).toEqual(["Sections", "Newest first"]);
    expect([es("inbox.workflow.sections.title"), es("inbox.workflow.newest.title")]).toEqual(["Secciones", "Lo más reciente primero"]);
  });

});
