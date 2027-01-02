// #14107: full Compass opened from a
// known page offers only the supported suggestions that fit that page, in
// English and Spanish, and none when nothing fits, whether or not page help is
// on. Home (today) and the role desks are known pages with no subject, so
// they offer none; only a Compass with no originating page keeps the role's
// suggestions. Quick chat offers none. These run the real suggestion path (suggestedQuestionsFor, the real
// useGroundedSuggestions hook and its check request) into the real panel, with
// /api/guide answered locally.
import { primeDemoHat } from "./helpers/demoHat.js";
import { App } from "../src/App.jsx";
import { waitFor } from "@testing-library/react";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Assistant } from "../src/components/FloatingControls.jsx";
import { suggestedQuestionsFor } from "../src/features/compass/suggestedQuestions.js";
import { useGroundedSuggestions } from "../src/features/compass/useGroundedSuggestions.js";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { t } from "../src/lib/i18n.js";

const realFetch = global.fetch;
let checks;
let grounds;

beforeEach(() => {
  checks = [];
  grounds = () => [];
  global.fetch = vi.fn(async (url, init) => {
    if (url !== "/api/guide") throw new Error(`unexpected request ${url}`);
    const body = JSON.parse(init.body);
    checks.push(body);
    return new Response(JSON.stringify({ grounded: body.questions.filter((question) => grounds(question)) }), { status: 200 });
  });
});
afterEach(() => { global.fetch = realFetch; });

function Panel({ lang, hat, page, pageHelp = false, staffDataAvailable = false, onSend = vi.fn(), threads = [] }) {
  const tr = (key, vars) => t(lang, key, vars);
  const suggestions = useGroundedSuggestions(suggestedQuestionsFor({}, hat, tr), {
    session: { access_token: "fixture" }, scopeKey: JSON.stringify(["org-a", "chapter-a", hat]), staffDataAvailable,
  });
  return (
    <LanguageProvider lang={lang}>
      <Assistant hat={hat} threads={threads} onClose={vi.fn()} onSend={onSend} suggestions={suggestions}
        staffDataAvailable={staffDataAvailable} originPage={page}
        pageHelp={pageHelp && page ? { key: page, label: tr(`compass.page.${page}`) } : null} />
    </LanguageProvider>
  );
}

const q = (lang, role, n) => t(lang, `compass.suggested.${role}.${n}`);
const suggested = (lang) => screen.queryByRole("group", { name: t(lang, "compass.chipsLabel") });
const offered = (lang) => suggested(lang) ? within(suggested(lang)).getAllByRole("button").map((button) => button.textContent.trim()) : [];
const openFull = (lang) => fireEvent.click(screen.getByRole("button", { name: t(lang, "compass.fullPage") }));
const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });

describe("Compass page fit #14107 2A", () => {
  describe.each(["en", "es"])("%s", (lang) => {

    it("filters follow-ups after an answer the same way, without the asked question", async () => {
      grounds = () => true;
      const asked = q(lang, "member", 1);
      render(<Panel lang={lang} hat="member" page="memberSupport" threads={[{ id: "chat", title: "Rights", messages: [
        { id: "u", role: "user", body: asked },
        { id: "a", role: "assistant", body: "An answer with a verified source.", sources: [] },
      ] }]} />);
      await settle();
      openFull(lang);
      expect(offered(lang)).toEqual([q(lang, "member", 2), q(lang, "member", 6)]);
    });

    it("leaves no stale suggestion after a page or role change", async () => {
      grounds = () => true;
      const view = render(<Panel lang={lang} hat="admin" page={null} staffDataAvailable />);
      await settle();
      openFull(lang);
      expect(offered(lang)).toContain(q(lang, "admin", 1));
      view.rerender(<Panel lang={lang} hat="admin" page="voting" staffDataAvailable />);
      expect(offered(lang)).toEqual([q(lang, "admin", 5)]);
      view.rerender(<Panel lang={lang} hat="admin" page="today" staffDataAvailable />);
      expect(offered(lang)).toEqual([]);
      view.rerender(<Panel lang={lang} hat="member" page="rights" />);
      // The new role's list is not offered before its own check answers.
      expect(offered(lang)).toEqual([]);
      await waitFor(() => expect(offered(lang)).toEqual([1, 2, 3, 4, 5].map((n) => q(lang, "member", n))));
      expect(screen.queryByRole("button", { name: q(lang, "member", 6) })).toBeNull();
      view.rerender(<Panel lang={lang} hat="member" page="cases" />);
      expect(offered(lang)).toEqual([2, 4].map((n) => q(lang, "member", n)));
      view.rerender(<Panel lang={lang} hat="member" page="memberSupport" />);
      expect(offered(lang)).toEqual([2, 6].map((n) => q(lang, "member", n)));
    });

    it("offers none on a page nothing fits, Home and every role desk included, and the role list only with no page", async () => {
      grounds = () => true;
      const view = render(<Panel lang={lang} hat="admin" page="pay" staffDataAvailable />);
      await settle();
      openFull(lang);
      expect(suggested(lang)).toBeNull();
      for (const page of ["today", "steward", "coordinator", "advisor", "admin", "vp"]) {
        view.rerender(<Panel lang={lang} hat="admin" page={page} staffDataAvailable />);
        expect(offered(lang)).toEqual([]);
      }
      view.rerender(<Panel lang={lang} hat="admin" page={null} staffDataAvailable />);
      expect(offered(lang)).toEqual([1, 2, 3, 4, 5].map((n) => q(lang, "admin", n)));
      view.rerender(<Panel lang={lang} hat="admin" page="numbers" staffDataAvailable />);
      expect(offered(lang)).toEqual([1, 2, 3, 4].map((n) => q(lang, "admin", n)));
      view.rerender(<Panel lang={lang} hat="admin" page="voting" staffDataAvailable />);
      expect(offered(lang)).toEqual([q(lang, "admin", 5)]);
    });
});
});

  it.each([
    ["/m?demo=1", "member", []],
    ["/m/rights?demo=1", "member", ["compass.chipDiscipline"]],
    ["/m/steward/qa?demo=1", "steward", []],
  ])("offers the fitting demo starters from %s", async (path, hat, keys) => {
    window.matchMedia = vi.fn().mockImplementation((query) => ({ matches: true, media: query, addEventListener: () => {}, removeEventListener: () => {}, addListener: () => {}, removeListener: () => {} }));
    window.scrollTo = vi.fn();
    primeDemoHat(hat);
    window.history.replaceState({}, "", path);
    global.fetch = vi.fn().mockRejectedValue(new Error("offline test"));
    render(<App />);
    const rail = await waitFor(() => { const element = document.querySelector(".desktop-rail"); if (!element) throw new Error("no rail yet"); return element; });
    fireEvent.click(within(rail).getByRole("button", { name: /Union Ground Guide/ }));
    await screen.findByRole("dialog", { name: "Union Ground Guide" });
    // A nested staff route stays on its page (the Steward desk's Q&A).
    expect(window.location.pathname).toBe(path.split("?")[0]);
    expect(suggested("en")).toBeNull();
    openFull("en");
    expect(offered("en")).toEqual(keys.map((key) => t("en", key)));
  });
