// BUG-UG-WEB-PEER-SEND-KEY-DROPPED-ON-EDIT-20261204 (#12245): a
// website private reply or first message to an officer whose answer was lost
// keeps its key when the text is edited and changed back, so Send again gets
// the first message back instead of a second copy (#9772). Emptying the field
// discards the draft ruling on the phone repair, #12236: the same
// words written again are a new message with a new key. A confirmed send
// settles only its own text's key. Each test opens the real Messages view on
// fixture data against a fake server that keeps one row per operation key and
// can lose an answer after saving.
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { t } from "../src/lib/i18n.js";
import { MessagesView } from "../src/views/MessagesView.jsx";

const tEn = (key, vars) => t("en", key, vars);
const unconfirmed = tEn("inbox.peerMessageUnconfirmed");

// The keyed server functions as Main applies them: a key this sender already
// used returns the first message and saves nothing new. `lose` answers are
// lost on the way back after the row is saved.
function keyedServer({ lose = 1 } = {}) {
  const rows = [];
  let lost = lose;
  const save = (target, body, key) => {
    const first = rows.find((row) => row.target === target && row.key === key);
    const row = first ?? { id: `m-${rows.length + 1}`, target, body, key };
    if (!first) rows.push(row);
    if (lost > 0) { lost -= 1; throw new Error("Network request failed"); }
    return row;
  };
  return { rows, save };
}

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

describe("a website private reply", () => {
  function openConversation(server) {
    const send = vi.fn(async (conversationId, body, key) => {
      const row = server.save(conversationId, body, key);
      return { message: { id: row.id, sentByMe: true, body: row.body, createdAt: "2026-12-04T13:00:00.000Z" } };
    });
    const data = {
      member: { id: `tamarack-member-${memberSeq}` }, conversations: [], broadcasts: [], product: { spaces: [], documents: [] },
      peerContact: { available: true, code: "UG-ABCD", canRequest: false, incoming: [], outgoing: [], conversations: [{ id: "peer-tamarack", peerName: "Rosa Delgado", peerInitials: "RD", state: "open", updatedAt: "2026-12-04T12:00:00.000Z", messages: [] }] },
    };
    render(<LanguageProvider lang="en"><MessagesView data={data} desktop focus={{ peerConversationId: "peer-tamarack" }}
      onReadConversation={vi.fn()} onReadBroadcast={vi.fn()} onSendMessage={vi.fn()} onOpenTopics={vi.fn()}
      peerContactApi={{ send, request: vi.fn(), respond: vi.fn() }} onPeerContactChange={vi.fn()} /></LanguageProvider>);
    return send;
  }
  async function composer() {
    if (!screen.queryByRole("textbox", { name: tEn("inbox.peerComposer") })) fireEvent.click(await screen.findByText("Rosa Delgado", { selector: ".inbox-row__name" }));
    const box = await screen.findByRole("textbox", { name: tEn("inbox.peerComposer") });
    const form = box.closest("form");
    return { box, submit: () => fireEvent.submit(form) };
  }
  const keys = (send) => send.mock.calls.map((call) => call[2]);

  // Tooling ledger 1123: a confirmed send empties the draft, so Send turns
  // natively disabled; a send pressed from Send moves focus to the composer
  // instead of the page. A failed send keeps the text and Send's focus.
  it("returns focus to the composer after a confirmed send pressed from Send, and keeps it on Send after a failure", async () => {
    const server = keyedServer({ lose: 1 });
    openConversation(server);
    const { box } = await composer();
    const send = screen.getByRole("button", { name: tEn("inbox.send") });
    fireEvent.change(box, { target: { value: "I can cover Thursday." } });
    send.focus();
    fireEvent.click(send);
    expect(await screen.findByText(unconfirmed)).toBeInTheDocument();
    expect(send).toHaveFocus();
    fireEvent.click(send);
    await waitFor(() => expect(box).toHaveValue(""));
    await waitFor(() => expect(box).toHaveFocus());
    expect(send).toHaveAttribute("aria-disabled", "true");
    expect(screen.getByText("Write a message before you send.")).toBeInTheDocument();
  });

  it("sends one message when a lost answer's text is edited, changed back and sent again", async () => {
    const server = keyedServer();
    const send = openConversation(server);
    const { box, submit } = await composer();
    fireEvent.change(box, { target: { value: "I can cover Thursday." } });
    submit();
    expect(await screen.findByText(unconfirmed)).toBeInTheDocument();
    expect(box).toHaveValue("I can cover Thursday.");
    fireEvent.change(box, { target: { value: "I can cover Friday." } });
    fireEvent.change(box, { target: { value: "I can cover Thursday." } });
    submit();
    await waitFor(() => expect(send).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(box).toHaveValue(""));
    expect(keys(send)[0]).toMatch(/^[\da-f-]{36}$/i);
    expect(keys(send)[1]).toBe(keys(send)[0]);
    expect(server.rows.filter((row) => row.body === "I can cover Thursday.")).toHaveLength(1);
  });

  it("keeps the key when part of the text is deleted and typed back", async () => {
    const server = keyedServer();
    const send = openConversation(server);
    const { box, submit } = await composer();
    fireEvent.change(box, { target: { value: "I can cover Thursday." } });
    submit();
    expect(await screen.findByText(unconfirmed)).toBeInTheDocument();
    fireEvent.change(box, { target: { value: "I can" } });
    fireEvent.change(box, { target: { value: "I can cover Thursday." } });
    submit();
    await waitFor(() => expect(send).toHaveBeenCalledTimes(2));
    expect(keys(send)[1]).toBe(keys(send)[0]);
    expect(server.rows).toHaveLength(1);
  });

  it.each(["", "   "])("treats a lost answer's draft emptied to %j as discarded, so the same words written again get a new key", async (emptied) => {
    const server = keyedServer();
    const send = openConversation(server);
    const { box, submit } = await composer();
    fireEvent.change(box, { target: { value: "I can cover Thursday." } });
    submit();
    expect(await screen.findByText(unconfirmed)).toBeInTheDocument();
    fireEvent.change(box, { target: { value: emptied } });
    fireEvent.change(box, { target: { value: "I can cover Thursday." } });
    submit();
    await waitFor(() => expect(send).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(box).toHaveValue(""));
    expect(keys(send)[1]).toMatch(/^[\da-f-]{36}$/i);
    expect(keys(send)[1]).not.toBe(keys(send)[0]);
    expect(server.rows.filter((row) => row.body === "I can cover Thursday.")).toHaveLength(2);
  });

  it("keeps a lost answer's key while another text is sent and confirmed, and gives that text its own key", async () => {
    const server = keyedServer();
    const send = openConversation(server);
    const { box, submit } = await composer();
    fireEvent.change(box, { target: { value: "I can cover Thursday." } });
    submit();
    expect(await screen.findByText(unconfirmed)).toBeInTheDocument();
    fireEvent.change(box, { target: { value: "A different note." } });
    submit();
    await waitFor(() => expect(box).toHaveValue(""));
    fireEvent.change(box, { target: { value: "I can cover Thursday." } });
    submit();
    await waitFor(() => expect(send).toHaveBeenCalledTimes(3));
    expect(keys(send)[1]).not.toBe(keys(send)[0]);
    expect(keys(send)[2]).toBe(keys(send)[0]);
    expect(server.rows.filter((row) => row.body === "I can cover Thursday.")).toHaveLength(1);
    expect(server.rows.filter((row) => row.body === "A different note.")).toHaveLength(1);
  });

  it("gives a deliberate second message with the same text, after a confirmed one, a new key", async () => {
    const server = keyedServer({ lose: 0 });
    const send = openConversation(server);
    const { box, submit } = await composer();
    fireEvent.change(box, { target: { value: "Thank you." } });
    submit();
    await waitFor(() => expect(box).toHaveValue(""));
    fireEvent.change(box, { target: { value: "Thank you." } });
    submit();
    await waitFor(() => expect(send).toHaveBeenCalledTimes(2));
    expect(keys(send)[1]).not.toBe(keys(send)[0]);
    expect(server.rows).toHaveLength(2);
  });
});

describe("a website first message to an officer", () => {
  const leadership = {
    chapterId: "tamarack-county",
    chapterName: "Tamarack County",
    people: [{ id: "u-marcus", name: "Marcus Webb", title: "Chapter President", president: true, administrator: false, organizationAdministrator: false, canMessage: true, contact: { email: null, phone: null } }],
  };
  function openOfficerForm(server) {
    const startOfficer = vi.fn(async (officerId, body, key) => {
      const row = server.save(officerId, body, key);
      return {
        created: true,
        message: { id: row.id, sentByMe: true, body: row.body, createdAt: "2026-12-04T13:00:00.000Z" },
        conversation: { id: `peer-${officerId}`, peerName: "Marcus Webb", peerInitials: "MW", updatedAt: "2026-12-04T13:00:00.000Z" },
      };
    });
    render(<LanguageProvider lang="en"><MessagesView
      data={{ member: { id: `tamarack-member-${memberSeq}` }, conversations: [], broadcasts: [], product: { spaces: [], documents: [] }, peerContact: { available: true, code: "UG-ABCD", canRequest: false, incoming: [], outgoing: [], conversations: [] } }}
      desktop focus={{ view: "messages", startOfficerUserId: "u-marcus", officerName: "Marcus Webb" }}
      onSendMessage={vi.fn().mockResolvedValue({})} onReadConversation={vi.fn().mockResolvedValue(null)} onReadBroadcast={vi.fn().mockResolvedValue(null)} onOpenTopics={vi.fn()}
      onStartConversation={vi.fn()} peerContactApi={{ request: vi.fn(), respond: vi.fn(), send: vi.fn() }} onPeerContactChange={vi.fn()}
      officerDirectoryApi={{ load: vi.fn(async () => leadership) }} onStartOfficerConversation={startOfficer} /></LanguageProvider>);
    return startOfficer;
  }
  async function form() {
    const section = (await screen.findByRole("heading", { name: "First message to Marcus Webb" })).closest("section");
    return {
      section,
      box: within(section).getByLabelText(tEn("inbox.firstMessageLabel")),
      submit: () => fireEvent.click(within(section).getByRole("button", { name: tEn("inbox.startConversation") })),
    };
  }
  const keys = (start) => start.mock.calls.map((call) => call[2]);
  const opened = () => screen.findByRole("textbox", { name: tEn("inbox.peerComposer") });

  it("sends one first message when a lost answer's text is edited, changed back and sent again", async () => {
    const server = keyedServer();
    const start = openOfficerForm(server);
    const { section, box, submit } = await form();
    fireEvent.change(box, { target: { value: "Can we talk about the overtime list?" } });
    submit();
    expect(await within(section).findByRole("alert")).toHaveTextContent(unconfirmed);
    expect(box).toHaveValue("Can we talk about the overtime list?");
    fireEvent.change(box, { target: { value: "Can we talk about the vacation list?" } });
    fireEvent.change(box, { target: { value: "Can we talk about the overtime list?" } });
    submit();
    expect(await opened()).toBeInTheDocument();
    expect(keys(start)).toHaveLength(2);
    expect(keys(start)[0]).toMatch(/^[\da-f-]{36}$/i);
    expect(keys(start)[1]).toBe(keys(start)[0]);
    expect(server.rows).toHaveLength(1);
  });

  // #12246: a confirmed different message ends the draft, so a
  // blank form opened for the same officer afterwards is a new draft; the
  // lost first words written there again are a new message, not a replay.
  it("gives the lost words a new key in a blank form opened after a different message was confirmed", async () => {
    const server = keyedServer();
    const first = openOfficerForm(server);
    const { section, box, submit } = await form();
    fireEvent.change(box, { target: { value: "Can we talk about the overtime list?" } });
    submit();
    expect(await within(section).findByRole("alert")).toHaveTextContent(unconfirmed);
    fireEvent.change(box, { target: { value: "A different question." } });
    submit();
    expect(await opened()).toBeInTheDocument();
    cleanup();
    // The ordinary Message action again, for the same member and officer.
    const again = openOfficerForm(server);
    const reopened = await form();
    expect(reopened.box).toHaveValue("");
    fireEvent.change(reopened.box, { target: { value: "Can we talk about the overtime list?" } });
    reopened.submit();
    expect(await opened()).toBeInTheDocument();
    const sent = [...keys(first), ...keys(again)];
    expect(sent).toHaveLength(3);
    expect(sent[1]).not.toBe(sent[0]);
    expect(sent[2]).toMatch(/^[\da-f-]{36}$/i);
    expect(sent[2]).not.toBe(sent[0]);
    expect(server.rows).toHaveLength(3);
  });

  it("keeps a retained draft's key when its form is closed and opened again", async () => {
    const server = keyedServer();
    const first = openOfficerForm(server);
    const { section, box, submit } = await form();
    fireEvent.change(box, { target: { value: "Can we talk about the overtime list?" } });
    submit();
    expect(await within(section).findByRole("alert")).toHaveTextContent(unconfirmed);
    cleanup();
    const again = openOfficerForm(server);
    const reopened = await form();
    expect(reopened.box).toHaveValue("Can we talk about the overtime list?");
    reopened.submit();
    expect(await opened()).toBeInTheDocument();
    const sent = [...keys(first), ...keys(again)];
    expect(sent).toHaveLength(2);
    expect(sent[1]).toBe(sent[0]);
    expect(server.rows).toHaveLength(1);
  });

  it("keeps the key when part of the first message is deleted and typed back", async () => {
    const server = keyedServer();
    const start = openOfficerForm(server);
    const { section, box, submit } = await form();
    fireEvent.change(box, { target: { value: "Can we talk about the overtime list?" } });
    submit();
    expect(await within(section).findByRole("alert")).toHaveTextContent(unconfirmed);
    fireEvent.change(box, { target: { value: "Can we" } });
    fireEvent.change(box, { target: { value: "Can we talk about the overtime list?" } });
    submit();
    expect(await opened()).toBeInTheDocument();
    expect(keys(start)[1]).toBe(keys(start)[0]);
    expect(server.rows).toHaveLength(1);
  });

  it.each(["", "   "])("treats a lost answer's first message emptied to %j as discarded, so the same words written again get a new key", async (emptied) => {
    const server = keyedServer();
    const start = openOfficerForm(server);
    const { section, box, submit } = await form();
    fireEvent.change(box, { target: { value: "Can we talk about the overtime list?" } });
    submit();
    expect(await within(section).findByRole("alert")).toHaveTextContent(unconfirmed);
    fireEvent.change(box, { target: { value: emptied } });
    fireEvent.change(box, { target: { value: "Can we talk about the overtime list?" } });
    submit();
    expect(await opened()).toBeInTheDocument();
    expect(keys(start)).toHaveLength(2);
    expect(keys(start)[1]).toMatch(/^[\da-f-]{36}$/i);
    expect(keys(start)[1]).not.toBe(keys(start)[0]);
    expect(server.rows).toHaveLength(2);
  });
});
