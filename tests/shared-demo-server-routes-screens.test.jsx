// #16388. A server route that answers "practice" for a shared demo visitor
// (tests/shared-demo-server-routes.test.js): each screen says so in the
// person's language, in place of a general error, and keeps what was typed.
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { answerPracticeOnly } from "../api/_lib/sharedDemo.js";
import { ChapterBindingCard } from "../src/components/ChapterLifecycleAdmin.jsx";
import { StewardAppointmentsPanel } from "../src/components/StewardAppointmentsPanel.jsx";
import { startCalendarOAuth } from "../src/lib/calendarOAuthClient.js";
import { verifyChapterConnectionSetup } from "../src/lib/chapterLifecycleApi.js";
import { t as translate } from "../src/lib/i18n.js";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
const SAID = { en: "Practice only. The demo did not keep this.", es: "Solo para practicar. La demostración no guardó esto." };
// The routes' own answer, over the network.
function practiceAnswer() {
  const out = {};
  answerPracticeOnly({ status(code) { out.status = code; return this; }, setHeader() { return this; }, end(text) { out.text = text; } });
  return new Response(out.text, { status: out.status, headers: { "Content-Type": "application/json" } });
}
const network = () => vi.fn(async () => practiceAnswer());
const client = { auth: { getSession: async () => ({ data: { session: { access_token: "demo-token" } }, error: null }) } };
const show = (lang, node) => render(<LanguageProvider lang={lang}>{node}</LanguageProvider>);
const step = (action) => act(async () => { action(); await new Promise((resolve) => setTimeout(resolve, 0)); });

describe.each(["en", "es"])("the screen says it was practice (%s)", (lang) => {
  const t = (key, vars) => translate(lang, key, vars);

  it.each([["asking for a calendar", [], "appt.requestConnection"], ["connecting one that was asked for", [{ provider: "google", status: "pending" }], "appt.reconnect"]])(
    "%s", async (_, connections, button) => {
      const fetcher = network();
      const desk = { schedule: { timezone: "America/New_York", minNoticeMinutes: 240, bufferBeforeMinutes: 10, bufferAfterMinutes: 10, maxPerDay: 6, accepting: true },
        windows: [{ id: "w1", weekday: 2, startMinute: 540, endMinute: 720 }], blackouts: [], connections, upcoming: [], recent: [], stats: { noShows30d: 0, completed30d: 0 } };
      const assignOAuthUrl = vi.fn();
      show(lang, <StewardAppointmentsPanel onNotice={vi.fn()} api={{ loadAppointments: vi.fn(async () => desk), requestConnection: vi.fn(async () => ({})), removeConnection: vi.fn(),
        loadOAuthStatus: vi.fn(async () => ({ ok: true, providers: { google: { configured: true }, microsoft: { configured: false } } })),
        startOAuth: (provider) => startCalendarOAuth(client, provider, fetcher), assignOAuthUrl }} />);
      fireEvent.click(await screen.findByRole("button", { name: t("appt.editAvailability") }));
      const dialog = within(screen.getByRole("dialog"));
      await step(() => {});
      await step(() => fireEvent.click(dialog.getAllByRole("button", { name: t(button) })[0]));
      expect(await dialog.findByRole("alert")).toHaveTextContent(SAID[lang]);
      expect(fetcher).toHaveBeenCalledTimes(1);
      expect(assignOAuthUrl).not.toHaveBeenCalled();
    });

  it("the public note on a chapter's connection", async () => {
    vi.stubGlobal("fetch", network());
    const onNotice = vi.fn();
    const lifecycle = { chapterId: "lab-north", binding: null, connections: [{ capability: "cba", status: "active" }], handshakes: [], documents: [], events: [], sharedDocuments: [], latestHealth: null };
    const organization = { scope: "organization", chapterId: null, canCreateChapter: true, chapters: [{ id: "lab-north", name: "Lab North", region: "Central" }] };
    try {
      show(lang, <ChapterBindingCard lifecycle={lifecycle} railChapter={null} organization={organization} reload={vi.fn()} onNotice={onNotice}
        api={{ verifyConnectionSetup: (fields) => verifyChapterConnectionSetup({ access_token: "demo-token" }, fields) }} />);
      const note = screen.getByLabelText(t("admin.chapterLifecycle.verificationMessage"));
      fireEvent.change(note, { target: { value: "Ask Fictional Colleague" } });
      await step(() => fireEvent.click(within(note.closest(".xus-form")).getAllByRole("button")[0]));
      expect(fetch).toHaveBeenCalledTimes(1);
      expect(await screen.findByText(SAID[lang])).toBeVisible();
      expect(note).toHaveValue("Ask Fictional Colleague");
      expect(onNotice).not.toHaveBeenCalled();
    } finally { vi.unstubAllGlobals(); }
  });

});
