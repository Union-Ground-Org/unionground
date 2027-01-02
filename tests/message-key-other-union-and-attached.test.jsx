// #16428, left by the last review of #16693: a send's key must not reach a
// message it was not made for, and a repeated scheduled send shows what the
// server holds. The server double keeps the rule of 20261221067124: a key it
// knows is answered with the first message, and nothing is stored.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fallbackData } from "./fixtures/retired-pre-bot/src/data/fallback.js";
import { clearDeviceParityState } from "../src/lib/deviceParity.js";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { t } from "../src/lib/i18n.js";
import * as memberApi from "../src/lib/memberApi.js";
import { endMessageDraftSession } from "../src/lib/messageDrafts.js";
import { MessagesView } from "../src/views/MessagesView.jsx";
import { StewardView } from "../src/views/StewardView.jsx";
import { VotingView } from "../src/views/VotingView.jsx";

const lostAnswer = () => ({ data: null, error: { message: "TypeError: Failed to fetch", details: "", hint: "", code: "" } });
const reset = () => { cleanup(); endMessageDraftSession(); clearDeviceParityState(); localStorage.clear(); window.history.replaceState({}, "", "/"); };
beforeEach(reset);
afterEach(reset);
const type = (box, value) => fireEvent.change(box, { target: { value } });

describe.each(["en", "es"])("a reply on the Steward desk with a form attached (%s)", (lang) => {
  const copy = (key) => t(lang, key);
  const at = "2026-08-12T19:30:00.000Z";
  const item = { kind: "form", id: "form-a", title: "Shared service request", status: "submitted" };
  const otherItem = { ...item, id: "form-b", title: "Overtime request" };
  const refused = { data: null, error: { message: "refused", code: "42501" } };
  async function desk(answers, onSend = null, listScheduled = async () => []) {
    const stored = [];
    const rpc = async (_name, args) => {
      const answer = answers.shift() ?? "ok";
      if (answer === "refused") return refused;
      let row = stored.find((one) => one.key === args.p_operation_id);
      if (!row) { row = { key: args.p_operation_id, id: `saved-${stored.length + 1}`, body: args.p_body }; stored.push(row); }
      return answer === "lost" ? lostAnswer() : { data: { messageId: row.id }, error: null };
    };
    const messages = [{ id: "m-new", conversation_id: "conv-1", sender_kind: "member", sender_name: "Renata Cole", body: "Newest from Renata", created_at: at }];
    const api = {
      loadDesk: vi.fn(async () => ({ queue: [], broadcasts: [], formsInbox: [], kpis: { openRequests: 0, membersCovered: 1, awaitingReply: 1, broadcasts30d: 0 },
        threads: [{ id: "conv-1", memberName: "Renata Cole", memberInitials: "RC", preview: "Newest from Renata", updatedAt: at, awaitingReply: true, messages }] })),
      loadThreadMessages: vi.fn(async () => ({ messages, earlierCursor: null, total: 1 })),
      listScheduled: vi.fn(listScheduled),
      cancelScheduled: vi.fn(async () => null),
      reply: (id, body, key) => memberApi.sendStewardReply({ rpc }, id, body, key),
    };
    const attachedSend = vi.fn(onSend ?? (async () => { throw new TypeError("Failed to fetch"); }));
    const itemsApi = { scopeKey: "scope", cards: vi.fn(async () => ({ cards: [] })), items: vi.fn(async () => ({ items: [item, otherItem], nextCursor: null })), send: attachedSend };
    render(<LanguageProvider lang={lang}><StewardView conversationItemsApi={itemsApi} data={{ member: { id: "steward-1", initials: "SO" }, product: { documents: [] } }} api={api} onNotice={vi.fn()} /></LanguageProvider>);
    fireEvent.click(await screen.findByText("Newest from Renata"));
    const dialog = await screen.findByRole("dialog", { name: "Renata Cole" });
    const box = within(dialog).getByPlaceholderText(copy("steward.threadPlaceholder"));
    const button = (name) => within(box.form).getByRole("button", { name });
    return { stored, attachedSend, box, api, dialog,
      line: () => document.querySelector(".composer-not-sent")?.textContent ?? "",
      send: async () => { await act(async () => { fireEvent.submit(box.form); }); await waitFor(() => expect(box).toBeEnabled()); },
      attach: async (title = /Shared service request/) => { fireEvent.click(button(lang === "es" ? "Adjuntar una tarea o formulario" : "Attach a task or form")); fireEvent.click(await screen.findByRole("button", { name: title })); await waitFor(() => button(lang === "es" ? "Quitar elemento adjunto" : "Remove attached item")); },
      detach: () => fireEvent.click(button(lang === "es" ? "Quitar elemento adjunto" : "Remove attached item")) };
  }

  it("does not keep the key of the plain words past an emptied box", async () => {
    const page = await desk(["lost"]);
    type(page.box, "On my way");
    await page.send();
    await page.attach();
    await page.send();
    expect(page.attachedSend).toHaveBeenCalledTimes(1);
    page.detach();
    type(page.box, "");
    type(page.box, "On my way");
    await page.send();
    await waitFor(() => expect(page.stored.map((row) => row.body)).toEqual(["On my way", "On my way"]));
  });

  // Both answers are lost: the plain words may never have arrived, and the ones with the form may have.
  it("does not promise that the plain words are not sent twice after they went with a form", async () => {
    const page = await desk(["lost", "lost"]);
    type(page.box, "On my way");
    await page.send();
    await waitFor(() => expect(page.line()).toContain(copy("offline.unconfirmedMessage")));
    await page.attach();
    await page.send();
    expect(page.attachedSend).toHaveBeenCalledTimes(1);
    page.detach();
    expect(page.line()).toContain(copy("offline.unconfirmed"));
    expect(page.line()).not.toContain(copy("offline.unconfirmedMessage"));
    expect(screen.queryByRole("button", { name: copy("inbox.notSentRetry") })).toBeNull();
    // The next reply starts clean: the promise is back with its own key.
    type(page.box, "");
    type(page.box, "See you there");
    await page.send();
    await waitFor(() => expect(page.stored.map((row) => row.body)).toContain("See you there"));
    expect(page.line()).toContain(copy("offline.unconfirmedMessage"));
    expect(screen.getByRole("button", { name: copy("inbox.notSentRetry") })).toBeTruthy();
  });

  // The box stays open while a reply is sent: emptied then, that reply is over before its answer is lost.
  it("keeps the promise for a reply written after the box was emptied during an attached send", async () => {
    let lose;
    const page = await desk(["lost"], () => new Promise((_resolve, reject) => { lose = () => reject(new TypeError("Failed to fetch")); }));
    type(page.box, "On my way");
    await page.attach();
    await act(async () => { fireEvent.submit(page.box.form); });
    expect(page.attachedSend).toHaveBeenCalledTimes(1);
    type(page.box, "");
    type(page.box, "See you there");
    await act(async () => { lose(); });
    page.detach();
    await page.send();
    await waitFor(() => expect(page.line()).toContain(copy("offline.unconfirmedMessage")));
    expect(screen.getByRole("button", { name: copy("inbox.notSentRetry") })).toBeTruthy();
  });

  // The same words may have arrived with the form, also when the box was emptied in between.
  it("does not promise it for the same words written again during an attached send", async () => {
    let lose;
    const page = await desk(["lost"], () => new Promise((_resolve, reject) => { lose = () => reject(new TypeError("Failed to fetch")); }));
    type(page.box, "On my way");
    await page.attach();
    await act(async () => { fireEvent.submit(page.box.form); });
    type(page.box, "");
    type(page.box, "On my way");
    await act(async () => { lose(); });
    page.detach();
    await page.send();
    await waitFor(() => expect(page.line()).toContain(copy("offline.unconfirmed")));
    expect(page.line()).not.toContain(copy("offline.unconfirmedMessage"));
  });

  it("does not promise it for the same words written again after an attached send was lost with the box empty", async () => {
    let lose;
    const page = await desk(["lost"], () => new Promise((_resolve, reject) => { lose = () => reject(new TypeError("Failed to fetch")); }));
    type(page.box, "On my way");
    await page.attach();
    await act(async () => { fireEvent.submit(page.box.form); });
    type(page.box, "");
    await act(async () => { lose(); });
    page.detach();
    type(page.box, "On my way");
    await page.send();
    await waitFor(() => expect(page.line()).toContain(copy("offline.unconfirmed")));
    expect(page.line()).not.toContain(copy("offline.unconfirmedMessage"));
  });

  it("keeps the key of earlier words that are back in the box when a later reply arrives", async () => {
    const page = await desk(["lost"]);
    const reply = page.api.reply;
    let arrive;
    type(page.box, "On my way");
    await page.send();
    page.api.reply = async (...args) => { const result = await reply(...args); await new Promise((resolve) => { arrive = resolve; }); return result; };
    type(page.box, "See you there");
    await act(async () => { fireEvent.submit(page.box.form); });
    type(page.box, "On my way");
    await act(async () => { arrive(); });
    expect(page.box).toHaveValue("On my way");
    page.api.reply = reply;
    await page.send();
    expect(page.stored.map((row) => row.body)).toEqual(["On my way", "See you there"]);
  });

  it("starts no new read of the scheduled replies when access was lost while a cancel was on its way", async () => {
    const row = { id: "row-1", body: "Bring the log", conversation_id: "conv-1", scheduled_for: "2099-01-03T12:00:00+00:00", status: "pending" };
    let slow = false;
    const page = await desk([], null, () => (slow ? new Promise(() => {}) : Promise.resolve([row])));
    const section = () => page.dialog.querySelector("section.inbox-scheduled");
    await waitFor(() => expect(section()?.textContent).toContain("Bring the log"));
    // A lost scheduled reply leaves a read open.
    slow = true;
    page.api.schedule = vi.fn(async () => { throw new TypeError("Failed to fetch"); });
    type(page.box, "Later");
    type(page.box.form.querySelector('input[type="datetime-local"]'), "2099-01-08T12:00");
    await page.send();
    let cancelled;
    page.api.cancelScheduled = vi.fn(() => new Promise((resolve) => { cancelled = resolve; }));
    const reads = page.api.listScheduled.mock.calls.length;
    await act(async () => { fireEvent.click(within(section()).getAllByRole("button", { name: copy("inbox.cancelScheduled") })[0]); });
    page.api.createContactNote = vi.fn(async () => { throw Object.assign(new Error("steward role required"), { code: "42501" }); });
    const note = within(page.dialog).getByPlaceholderText(copy("steward.contactNotePlaceholder"));
    type(note, "Called back");
    await act(async () => { fireEvent.submit(note.form); });
    expect(section()).toBeNull();
    expect(note).toHaveValue("Called back");
    expect(page.box).toHaveValue("Later");
    await act(async () => { cancelled(); });
    expect(page.api.listScheduled).toHaveBeenCalledTimes(reads);
  });

  it("is stored once without a form too, when the same words still stand in the box as the first one arrives", async () => {
    const page = await desk([]);
    const answers = [];
    const reply = page.api.reply;
    page.api.reply = async (...args) => { const result = await reply(...args); await new Promise((resolve) => { answers.push(resolve); }); return result; };
    const press = () => act(async () => { fireEvent.submit(page.box.form); });
    const answer = (index) => act(async () => { answers[index](); });
    type(page.box, "On my way");
    await press();
    type(page.box, "");
    type(page.box, "On my way");
    await answer(0);
    expect(page.box).toHaveValue("On my way");
    await press();
    await answer(1);
    expect(page.stored).toHaveLength(1);
    expect(page.box).toHaveValue("");
    // Written again after that, it is another reply.
    type(page.box, "On my way");
    await press();
    await answer(2);
    expect(page.stored).toHaveLength(2);
  });

  // The key that was kept for the words in the box ends with the next reply that arrives.
  it("is stored again when it is wanted again after another reply arrived", async () => {
    const page = await desk([]);
    const answers = [];
    const reply = page.api.reply;
    page.api.reply = async (...args) => { const result = await reply(...args); await new Promise((resolve) => { answers.push(resolve); }); return result; };
    const press = () => act(async () => { fireEvent.submit(page.box.form); });
    const answer = (index) => act(async () => { answers[index](); });
    type(page.box, "Yes");
    await press();
    type(page.box, "");
    type(page.box, "Yes");
    await answer(0);
    type(page.box, "At noon");
    await press();
    type(page.box, "Hm");
    await answer(1);
    type(page.box, "Yes");
    await press();
    await answer(2);
    expect(page.stored.map((row) => row.body)).toEqual(["Yes", "At noon", "Yes"]);
  });

  describe("goes under one key while no answer came, so the member gets it once", () => {
    // Sent with the form; the answer is given by hand.
    const sendWithForm = async () => {
      const answers = [];
      const page = await desk([], () => new Promise((resolve, reject) => { answers.push({ lose: () => reject(new TypeError("Failed to fetch")), arrive: () => resolve({ message: { id: "m-form", conversation_id: "conv-1", sender_kind: "steward", sender_name: "S", body: "On my way", created_at: at } }) }); }));
      const press = () => act(async () => { fireEvent.submit(page.box.form); });
      const answer = (index, how) => act(async () => { answers[index][how](); });
      const keys = () => page.attachedSend.mock.calls.map(([call]) => call.operationId);
      type(page.box, "On my way");
      await page.attach();
      await press();
      return { ...page, press, answer, keys };
    };
    const again = (page) => { type(page.box, ""); type(page.box, "On my way"); };

    it("for the same words and form written again during the send, when the answer is lost", async () => {
      const page = await sendWithForm();
      again(page);
      await page.answer(0, "lose");
      await page.press();
      expect(page.keys()[1]).toBe(page.keys()[0]);
    });

    it("for the same words and form still in the box when the first one arrives", async () => {
      const page = await sendWithForm();
      again(page);
      await page.answer(0, "arrive");
      expect(page.box).toHaveValue("On my way");
      await page.press();
      expect(page.keys()[1]).toBe(page.keys()[0]);
      await page.answer(1, "arrive");
      expect(page.box).toHaveValue("");
    });

    it("and is a new reply when it is wanted again after another reply arrived", async () => {
      const page = await sendWithForm();
      again(page);
      await page.answer(0, "arrive");
      type(page.box, "At noon");
      await page.press();
      type(page.box, "Hm");
      await page.answer(1, "arrive");
      type(page.box, "On my way");
      await page.press();
      expect(new Set(page.keys()).size).toBe(3);
    });

    it("but other words, or another form, are a new reply", async () => {
      const page = await sendWithForm();
      type(page.box, "On my way now");
      await page.answer(0, "lose");
      await page.press();
      await page.answer(1, "lose");
      page.detach();
      type(page.box, "On my way");
      await page.attach(/Overtime request/);
      await page.press();
      expect(new Set(page.keys()).size).toBe(3);
    });

    it("and so are the same words and form after the first one arrived, or after the box was emptied", async () => {
      const page = await sendWithForm();
      await page.answer(0, "arrive");
      expect(page.box).toHaveValue("");
      type(page.box, "On my way");
      await page.attach();
      await page.press();
      await page.answer(1, "lose");
      again(page);
      await page.press();
      expect(new Set(page.keys()).size).toBe(3);
    });
  });

  it("does not bring back a scheduled reply cancelled while the list was being read", async () => {
    const rows = [["row-1", "Bring the log"], ["row-2", "Room 4 at noon"]].map(([id, body]) => ({ id, body, conversation_id: "conv-1", scheduled_for: "2099-01-03T12:00:00+00:00", status: "pending" }));
    const answers = [];
    let live = rows;
    // The first read answers; the second, after a lost scheduled reply, waits.
    let slow = false;
    const page = await desk([], null, () => { const now = live; return slow ? new Promise((resolve) => { answers.push(() => resolve(now)); }) : Promise.resolve(now); });
    const list = () => page.dialog.querySelector("section.inbox-scheduled")?.textContent ?? "";
    await waitFor(() => expect(list()).toContain("Bring the log"));
    slow = true;
    page.api.schedule = vi.fn(async () => { throw new TypeError("Failed to fetch"); });
    type(page.box, "Later");
    type(page.box.form.querySelector('input[type="datetime-local"]'), "2099-01-08T12:00");
    await page.send();
    await waitFor(() => expect(answers).toHaveLength(1));
    live = rows.slice(1);
    await act(async () => { fireEvent.click(within(page.dialog.querySelector("section.inbox-scheduled")).getAllByRole("button", { name: copy("inbox.cancelScheduled") })[0]); });
    await waitFor(() => expect(list()).not.toContain("Bring the log"));
    await act(async () => { answers[0](); });
    expect(list()).not.toContain("Bring the log");
    expect(list()).toContain("Room 4 at noon");
    await act(async () => { answers[1]?.(); });
    expect(list()).not.toContain("Bring the log");
    expect(list()).toContain("Room 4 at noon");
  });

  it("does not promise that plain words the server refused are not sent twice", async () => {
    const page = await desk(["refused"]);
    type(page.box, "On my way");
    await page.send();
    await page.attach();
    await page.send();
    expect(page.attachedSend).toHaveBeenCalledTimes(1);
    page.detach();
    expect(page.line()).not.toContain(copy("offline.unconfirmedMessage"));
  });
});

describe.each([["en", "Suggest a poll", "Submit for review"], ["es", "Sugerir una encuesta rápida", "Enviar a revisión"]])("the key of a poll suggestion (%s)", (lang, field, submit) => {
  const page = (onSuggestPoll, organizationId, language = lang) => <LanguageProvider lang={language}><VotingView data={{ ...fallbackData, member: { ...fallbackData.member, organizationId } }} demo desktop onPlanAction={vi.fn()} onSuggestPoll={onSuggestPoll} /></LanguageProvider>;
  const suggest = async (onSuggestPoll, times, [box, button] = [field, submit]) => {
    type(screen.getByRole("textbox", { name: box }), "Parking survey");
    fireEvent.click(screen.getByRole("button", { name: button }));
    await waitFor(() => expect(onSuggestPoll).toHaveBeenCalledTimes(times));
    await waitFor(() => expect(screen.getByRole("button", { name: button })).not.toHaveAttribute("aria-busy", "true"));
  };
  const keys = (send) => send.mock.calls.map((call) => call[2]);
  const lost = () => vi.fn().mockRejectedValue(new TypeError("Failed to fetch"));

  it("belongs to one union", async () => {
    const send = lost();
    const view = render(page(send, "union-a"));
    await suggest(send, 1);
    view.rerender(page(send, "union-b"));
    await suggest(send, 2);
    expect(keys(send)[1]).not.toBe(keys(send)[0]);
  });

  it("ends with the words when the page closes, also while the first is being sent", async () => {
    let answer;
    const send = vi.fn().mockRejectedValueOnce(new TypeError("Failed to fetch")).mockImplementationOnce(() => new Promise((_resolve, reject) => { answer = reject; })).mockRejectedValue(new TypeError("Failed to fetch"));
    let view = render(page(send, "union-a"));
    await suggest(send, 1);
    view.unmount();
    view = render(page(send, "union-a"));
    type(screen.getByRole("textbox", { name: field }), "Parking survey");
    fireEvent.click(screen.getByRole("button", { name: submit }));
    await waitFor(() => expect(send).toHaveBeenCalledTimes(2));
    view.unmount();
    await act(async () => { answer(new TypeError("Failed to fetch")); });
    render(page(send, "union-a"));
    await suggest(send, 3);
    expect(new Set(keys(send)).size).toBe(3);
  });

  // The keys belong to one visit: the closed page's late failure ends nothing here.
  it("survives the late failure of a send from a page that was closed", async () => {
    let answer;
    const send = vi.fn().mockImplementationOnce(() => new Promise((_resolve, reject) => { answer = reject; })).mockRejectedValue(new TypeError("Failed to fetch"));
    let view = render(page(send, "union-a"));
    type(screen.getByRole("textbox", { name: field }), "First idea");
    fireEvent.click(screen.getByRole("button", { name: submit }));
    await waitFor(() => expect(send).toHaveBeenCalledTimes(1));
    view.unmount();
    // eslint-disable-next-line no-useless-assignment -- the last assignment documents the step
    view = render(page(send, "union-a"));
    await suggest(send, 2);
    await act(async () => { answer(new TypeError("Failed to fetch")); });
    await suggest(send, 3);
    expect(keys(send)[2]).toBe(keys(send)[1]);
  });

  it("is the same for words emptied and written again while the first try is still on its way", async () => {
    let answer;
    const send = vi.fn().mockImplementationOnce(() => new Promise((_resolve, reject) => { answer = reject; })).mockRejectedValue(new TypeError("Failed to fetch"));
    render(page(send, "union-a"));
    const box = () => screen.getByRole("textbox", { name: field });
    type(box(), "Parking survey");
    fireEvent.click(screen.getByRole("button", { name: submit }));
    await waitFor(() => expect(send).toHaveBeenCalledTimes(1));
    type(box(), "");
    type(box(), "Parking survey");
    await act(async () => { answer(new TypeError("Failed to fetch")); });
    fireEvent.click(screen.getByRole("button", { name: submit }));
    await waitFor(() => expect(send).toHaveBeenCalledTimes(2));
    expect(keys(send)[1]).toBe(keys(send)[0]);
  });

  it("leaves other words in the box when the suggestion sent before them arrives", async () => {
    let arrive;
    const send = vi.fn(() => new Promise((resolve) => { arrive = resolve; }));
    render(page(send, "union-a"));
    const box = () => screen.getByRole("textbox", { name: field });
    type(box(), "Parking survey");
    fireEvent.click(screen.getByRole("button", { name: submit }));
    await waitFor(() => expect(send).toHaveBeenCalledTimes(1));
    type(box(), "Lockers");
    await act(async () => { arrive({ messageId: "saved-1" }); });
    expect(box()).toHaveValue("Lockers");
    // Sent alone, they leave the box.
    fireEvent.click(screen.getByRole("button", { name: submit }));
    await waitFor(() => expect(send).toHaveBeenCalledTimes(2));
    await act(async () => { arrive({ messageId: "saved-2" }); });
    expect(screen.queryByRole("textbox", { name: field })?.value ?? "").toBe("");
  });

  it("is the same for earlier words that are back in the box when a later suggestion arrives", async () => {
    let arrive;
    const send = vi.fn().mockRejectedValueOnce(new TypeError("Failed to fetch")).mockImplementationOnce(() => new Promise((resolve) => { arrive = resolve; })).mockRejectedValue(new TypeError("Failed to fetch"));
    render(page(send, "union-a"));
    await suggest(send, 1);
    type(screen.getByRole("textbox", { name: field }), "Lockers");
    fireEvent.click(screen.getByRole("button", { name: submit }));
    await waitFor(() => expect(send).toHaveBeenCalledTimes(2));
    type(screen.getByRole("textbox", { name: field }), "Parking survey");
    await act(async () => { arrive({ messageId: "saved-2" }); });
    await suggest(send, 3);
    expect(keys(send)[2]).toBe(keys(send)[0]);
  });

  it.each([["had failed", true], ["was still on its way", false]])("is the same for words kept through another union and back, when the first try %s", async (_when, before) => {
    let answer;
    const send = vi.fn().mockImplementationOnce(() => new Promise((_resolve, reject) => { answer = reject; })).mockRejectedValue(new TypeError("Failed to fetch"));
    const view = render(page(send, "union-a"));
    type(screen.getByRole("textbox", { name: field }), "Parking survey");
    fireEvent.click(screen.getByRole("button", { name: submit }));
    await waitFor(() => expect(send).toHaveBeenCalledTimes(1));
    const fail = () => act(async () => { answer(new TypeError("Failed to fetch")); });
    if (before) await fail();
    view.rerender(page(send, "union-b"));
    if (!before) await fail();
    view.rerender(page(send, "union-a"));
    fireEvent.click(screen.getByRole("button", { name: submit }));
    await waitFor(() => expect(send).toHaveBeenCalledTimes(2));
    expect(keys(send)[1]).toBe(keys(send)[0]);
  });

  it("does not come back for words emptied in another union while it was being sent", async () => {
    let answer;
    const send = vi.fn().mockImplementationOnce(() => new Promise((_resolve, reject) => { answer = reject; })).mockRejectedValue(new TypeError("Failed to fetch"));
    const view = render(page(send, "union-a"));
    type(screen.getByRole("textbox", { name: field }), "Parking survey");
    fireEvent.click(screen.getByRole("button", { name: submit }));
    await waitFor(() => expect(send).toHaveBeenCalledTimes(1));
    view.rerender(page(send, "union-b"));
    await act(async () => { answer(new TypeError("Failed to fetch")); });
    type(screen.getByRole("textbox", { name: field }), "");
    view.rerender(page(send, "union-a"));
    await suggest(send, 2);
    expect(keys(send)[1]).not.toBe(keys(send)[0]);
  });

  it("is another one for the sentence in the other language, and the same in the same", async () => {
    const send = lost();
    const other = lang === "en" ? ["es", "Sugerir una encuesta rápida", "Enviar a revisión"] : ["en", "Suggest a poll", "Submit for review"];
    const view = render(page(send, "union-a"));
    await suggest(send, 1);
    await suggest(send, 2);
    view.rerender(page(send, "union-a", other[0]));
    await suggest(send, 3, other.slice(1));
    expect(keys(send)[1]).toBe(keys(send)[0]);
    expect(keys(send)[2]).not.toBe(keys(send)[0]);
  });
});

// The answer is lost, the message is changed in another window, and the same
// draft is sent again: the server answers with the first one's id only.
describe.each(["en", "es"])("a scheduled message sent again after it was changed elsewhere (%s)", (lang) => {
  const copy = (key) => t(lang, key);
  async function sendTwice(listScheduled, before = []) {
    const server = [];
    let lose = true;
    const rpc = async (_name, args) => {
      if (!server.length) server.push({ key: args.p_operation_id, id: "saved-1", conversation_id: "conversation-1", body: args.p_body, scheduled_for: args.p_scheduled_for, status: "pending" });
      if (lose) { lose = false; return lostAnswer(); }
      const known = server.find((row) => row.key === args.p_operation_id);
      if (known) return { data: { id: known.id, status: "pending" }, error: null };
      server.push({ key: args.p_operation_id, id: `saved-${server.length + 1}`, conversation_id: "conversation-1", body: args.p_body, scheduled_for: args.p_scheduled_for, status: "pending" });
      return { data: { id: server.at(-1).id, status: "pending" }, error: null };
    };
    const messagingApi = {
      reloadConversations: vi.fn(async () => null),
      schedule: (...args) => memberApi.scheduleMemberMessage({ rpc }, ...args),
      listScheduled: vi.fn(async () => listScheduled(server)),
      cancelScheduled: vi.fn(async (id) => { const row = [...before, ...server].find((one) => one.id === id); row.status = "cancelled"; }),
    };
    window.history.replaceState({}, "", "/m/messages?conversation=conversation-1");
    render(<LanguageProvider lang={lang}><MessagesView desktop messagingApi={messagingApi} onNotice={vi.fn()} onReadConversation={vi.fn(async () => null)} onReadBroadcast={vi.fn()} onOpenTopics={vi.fn()} onSendMessage={vi.fn()}
      data={{ member: { id: "member-1" }, conversations: [{ id: "conversation-1", counterpartRole: "steward", sender: "Example Steward", initials: "ES", preview: "", dateLabel: "", unread: 0, messages: [], scheduled: before.map((row) => ({ ...row })) }], broadcasts: [], product: { spaces: [], documents: [] } }} /></LanguageProvider>);
    const box = await screen.findByPlaceholderText(copy("inbox.composerPlaceholder"));
    const submit = async () => { await act(async () => { fireEvent.submit(box.form); }); await waitFor(() => expect(box).toBeEnabled()); };
    type(box, "Meet at noon");
    type(box.form.querySelector('input[type="datetime-local"]'), "2099-01-04T12:00");
    await submit();
    expect(box).toHaveValue("Meet at noon");
    Object.assign(server[0], { body: "Meet at two instead", scheduled_for: "2099-01-05T19:00:00+00:00" });
    await submit();
    return { server, messagingApi, box, submit, list: () => [...document.querySelectorAll(".inbox-scheduled")].map((node) => node.textContent).join(" ") };
  }

  it("shows the words and the time the server holds", async () => {
    const page = await sendTwice((server) => server.map(({ key: _key, ...row }) => row));
    await waitFor(() => expect(page.list()).toContain("Meet at two instead"));
    expect(page.list()).not.toContain("Meet at noon");
    expect(page.server).toHaveLength(1);
    expect(page.messagingApi.listScheduled).toHaveBeenCalledWith("conversation-1");
  });

  // The list is still being read when something in it changes.
  const slowly = () => {
    const answers = [];
    return { answers, read: (rows) => { const now = rows.filter((row) => row.status === "pending").map(({ key: _key, ...row }) => row); return new Promise((resolve) => { answers.push(() => resolve(now)); }); } };
  };
  it("does not bring back a message cancelled while the list was being read", async () => {
    const other = { id: "saved-0", conversation_id: "conversation-1", body: "Bring the log", scheduled_for: "2099-01-03T12:00:00+00:00", status: "pending" };
    const slow = slowly();
    const page = await sendTwice((server) => slow.read([other, ...server]), [other]);
    await waitFor(() => expect(slow.answers).toHaveLength(1));
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: copy("inbox.cancelScheduled") })); });
    await waitFor(() => expect(page.list()).not.toContain("Bring the log"));
    await waitFor(() => expect(slow.answers).toHaveLength(2));
    // Whichever answer comes last.
    await act(async () => { slow.answers[1](); });
    await act(async () => { slow.answers[0](); });
    expect(page.list()).toContain("Meet at two instead");
    expect(page.list()).not.toContain("Bring the log");
  });

  it("keeps a message scheduled while the list was being read", async () => {
    const slow = slowly();
    const page = await sendTwice((server) => slow.read(server));
    await waitFor(() => expect(slow.answers).toHaveLength(1));
    type(page.box, "See you Friday");
    type(page.box.form.querySelector('input[type="datetime-local"]'), "2099-01-08T12:00");
    await page.submit();
    await waitFor(() => expect(slow.answers).toHaveLength(2));
    await act(async () => { slow.answers[0](); });
    expect(page.list()).toContain("See you Friday");
    await act(async () => { slow.answers[1](); });
    expect(page.list()).toContain("See you Friday");
    expect(page.list()).toContain("Meet at two instead");
  });

  it("says the list could not be loaded when it cannot be read, and invents nothing", async () => {
    let fail = true;
    const page = await sendTwice((server) => { if (fail) throw new TypeError("Failed to fetch"); return server.map(({ key: _key, ...row }) => row); });
    await waitFor(() => expect(page.list()).toContain(copy("inbox.scheduledLoadFailed")));
    expect(page.list()).not.toMatch(/Meet at/);
    fail = false;
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: copy("inbox.scheduledRetry") })); });
    await waitFor(() => expect(page.list()).toContain("Meet at two instead"));
    expect(page.list()).not.toContain(copy("inbox.scheduledLoadFailed"));
  });
});
