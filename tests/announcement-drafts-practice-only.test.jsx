// #16055: in the shared demo the database refuses to dismiss a prepared
// announcement (42501, hint shared-demo-practice-only). The list says Practice
// only and keeps the draft; any other failure keeps its own words.
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { AnnouncementDrafts } from "../src/components/AnnouncementDrafts.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { t } from "../src/lib/i18n.js";
import { resolveAnnouncementDraft } from "../src/lib/memberApi.js";

const draft = { id: "d1", title: "Town hall", body: "Noon at the hall." };
const demo = { code: "42501", message: "practice only", hint: "shared-demo-practice-only" };

it.each([
  ["en", demo, "Practice only. The demo did not keep this."],
  ["es", demo, "Solo para practicar. La demostración no guardó esto."],
  ["en", { code: "22023", message: "draft unavailable" }, t("en", "steward.draftDismissUnconfirmed")],
])("answers a refused dismissal in %s", async (lang, error, words) => {
  // Through the real client function, so the hint has to survive it.
  const client = { rpc: vi.fn(async () => ({ data: null, error })) };
  const api = { listDrafts: async () => [draft], resolveDraft: (id, state) => resolveAnnouncementDraft(client, id, state) };
  render(<LanguageProvider lang={lang}><AnnouncementDrafts api={api} onUse={vi.fn()} /></LanguageProvider>);
  fireEvent.click(await screen.findByRole("button", { name: `${t(lang, "steward.draftDismiss")}: Town hall` }));
  expect(await screen.findByText(words)).toHaveAttribute("role", "alert");
  expect(client.rpc).toHaveBeenCalledWith("resolve_announcement_draft", { p_draft_id: "d1", p_state: "dismissed" });
  expect(screen.getByText("Town hall")).toBeInTheDocument();
});

// #16067: the list looks up a draft that waits in the composer but is no longer
// open, and tells the composer what became of it. A lookup that fails says
// nothing: the draft is looked up again before it is published.
it("tells the composer when the draft in it was used by somebody else", async () => {
  const used = { state: "published", resolvedByYou: false };
  const onGone = vi.fn();
  const api = { listDrafts: async () => [draft], loadDraft: vi.fn(async () => used) };
  render(<LanguageProvider lang="en"><AnnouncementDrafts api={api} onUse={vi.fn()} inUse="d2" onGone={onGone} /></LanguageProvider>);
  await waitFor(() => expect(onGone).toHaveBeenCalledWith(used));
  expect(api.loadDraft).toHaveBeenCalledWith("d2");
});

it("keeps the composer's draft when its lookup fails, and never looks up one still listed", async () => {
  const onGone = vi.fn();
  const api = { listDrafts: async () => [draft], loadDraft: vi.fn(async () => { throw new Error("offline"); }) };
  const show = (inUse) => <LanguageProvider lang="en"><AnnouncementDrafts api={api} onUse={vi.fn()} inUse={inUse} onGone={onGone} refreshKey={inUse} /></LanguageProvider>;
  const view = render(show("d1"));
  expect(await screen.findByText("Town hall")).toBeInTheDocument();
  expect(api.loadDraft).not.toHaveBeenCalled();
  view.rerender(show("d2"));
  await waitFor(() => expect(api.loadDraft).toHaveBeenCalledWith("d2"));
  await act(async () => {});
  expect(onGone).not.toHaveBeenCalled();
  expect(screen.getByText("Town hall")).toBeInTheDocument();
});
