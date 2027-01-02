// Ledger 1024 (#12246): the first message to
// an officer kept its draft, its send keys and its pending start for the life
// of the page, while the session reset (App's beginSessionGeneration, which
// calls endMessageDraftSession) cleared reply drafts only. After a sign-out
// and a new sign-in as the same account in the same tab, the officer form
// reopened with the earlier text, an unchanged retry reused its key, and a
// start still running from the earlier session could settle into the new
// session's form. These open the real Messages view on fixture data, end the
// session as App does, and sign the same member in again.
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { t } from "../src/lib/i18n.js";
import { endMessageDraftSession } from "../src/lib/messageDrafts.js";
import { MessagesView } from "../src/views/MessagesView.jsx";

const tEn = (key, vars) => t("en", key, vars);
const words = "Can we talk about the overtime list?";
const leadership = {
  chapterId: "tamarack-county",
  chapterName: "Tamarack County",
  people: [{ id: "u-marcus", name: "Marcus Webb", title: "Chapter President", president: true, administrator: false, organizationAdministrator: false, canMessage: true, contact: { email: null, phone: null } }],
};

let memberSeq = 0;
beforeEach(() => {
  window.localStorage.clear();
  window.history.replaceState({}, "", "/m/messages");
  memberSeq += 1;
});
afterEach(() => {
  cleanup();
  window.history.replaceState({}, "", "/");
});

function openOfficerForm(startOfficer) {
  render(<LanguageProvider lang="en"><MessagesView
    data={{ member: { id: `tamarack-member-${memberSeq}` }, conversations: [], broadcasts: [], product: { spaces: [], documents: [] }, peerContact: { available: true, code: "UG-ABCD", canRequest: false, incoming: [], outgoing: [], conversations: [] } }}
    desktop focus={{ view: "messages", startOfficerUserId: "u-marcus", officerName: "Marcus Webb" }}
    onSendMessage={vi.fn().mockResolvedValue({})} onReadConversation={vi.fn().mockResolvedValue(null)} onReadBroadcast={vi.fn().mockResolvedValue(null)} onOpenTopics={vi.fn()}
    onStartConversation={vi.fn()} peerContactApi={{ request: vi.fn(), respond: vi.fn(), send: vi.fn() }} onPeerContactChange={vi.fn()}
    officerDirectoryApi={{ load: vi.fn(async () => leadership) }} onStartOfficerConversation={startOfficer} /></LanguageProvider>);
}
async function form() {
  const section = (await screen.findByRole("heading", { name: "First message to Marcus Webb" })).closest("section");
  return {
    section,
    box: within(section).getByLabelText(tEn("inbox.firstMessageLabel")),
    button: () => within(section).getByRole("button", { name: /^(Start conversation|Starting)/ }),
  };
}
// What App does on sign-out and on the next sign-in: the route unmounts and
// the session reset ends the Messages draft session.
function signOutAndBackIn() {
  cleanup();
  endMessageDraftSession();
}

describe("a first message to an officer across a sign-out and a new sign-in as the same member", () => {
  it("reopens blank, and the same words written again get a new key", async () => {
    const rows = [];
    let lose = 1;
    const startOfficer = vi.fn(async (officerId, body, key) => {
      if (!rows.some((row) => row.key === key)) rows.push({ officerId, body, key });
      if (lose > 0) { lose -= 1; throw new Error("Network request failed"); }
      return { created: true, message: { id: `m-${rows.length}`, sentByMe: true, body, createdAt: "2026-12-04T13:00:00Z" },
        conversation: { id: "peer-u-marcus", peerName: "Marcus Webb", peerInitials: "MW", updatedAt: "2026-12-04T13:00:00Z" } };
    });
    openOfficerForm(startOfficer);
    const first = await form();
    fireEvent.change(first.box, { target: { value: words } });
    fireEvent.click(first.button());
    expect(await within(first.section).findByRole("alert")).toHaveTextContent(tEn("inbox.peerMessageUnconfirmed"));
    expect(first.box).toHaveValue(words);

    signOutAndBackIn();
    openOfficerForm(startOfficer);
    const again = await form();
    expect(again.box).toHaveValue("");
    fireEvent.change(again.box, { target: { value: words } });
    fireEvent.click(again.button());
    expect(await screen.findByRole("textbox", { name: tEn("inbox.peerComposer") })).toBeInTheDocument();
    const keys = startOfficer.mock.calls.map((call) => call[2]);
    expect(keys).toHaveLength(2);
    expect(keys[1]).toMatch(/^[\da-f-]{36}$/i);
    expect(keys[1]).not.toBe(keys[0]);
    expect(rows).toHaveLength(2);
  });

  it("never lets a start from the earlier session hold or settle into the new session's form", async () => {
    let finish;
    // App's member session guard resolves a start superseded by the session
    // change to nothing.
    const startOfficer = vi.fn(() => new Promise((resolve) => { finish = () => resolve(undefined); }));
    openOfficerForm(startOfficer);
    const first = await form();
    fireEvent.change(first.box, { target: { value: words } });
    fireEvent.click(first.button());
    expect(startOfficer).toHaveBeenCalledTimes(1);

    signOutAndBackIn();
    openOfficerForm(startOfficer);
    const again = await form();
    expect(again.box).toHaveValue("");
    expect(again.button()).toHaveAccessibleName(tEn("inbox.startConversation"));
    expect(again.button()).not.toHaveAttribute("aria-disabled", "true");
    await act(async () => { finish(); });
    await act(async () => {});
    expect(within(again.section).queryByRole("alert")).toBeNull();
    expect(again.button()).not.toHaveAttribute("aria-disabled", "true");
    // Reopened in the same new session, after the earlier start settled: the
    // form is still blank and idle, and no outcome of that start waits for it
    // (#12253).
    cleanup();
    openOfficerForm(startOfficer);
    const reopened = await form();
    expect(reopened.box).toHaveValue("");
    expect(reopened.button()).not.toHaveAttribute("aria-disabled", "true");
    expect(within(reopened.section).queryByRole("alert")).toBeNull();
    expect(startOfficer).toHaveBeenCalledTimes(1);
  });
});
