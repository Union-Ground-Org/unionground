import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { StewardMessage } from "../src/components/StewardMessage.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { createStewardMessageKeys, loadStewardMessageRecipients, sendStewardMessage, STEWARD_MESSAGE_WORDS, StewardMessageNotSent, stewardMessageRefusal, stewardMessageWords } from "../src/lib/stewardMessages.js";
import { createStewardMessageApi } from "../src/lib/stewardMessageSession.js";

// #14158: the shared message from a Steward.
const dana = { userId: "u-dana", name: "Dana Ortiz", initials: "DO", named: true };
const rae = { userId: "u-rae", name: "Rae Kim", initials: "RK", named: false };
const person = (row) => ({ id: row.userId, name: row.name, initials: row.initials, named: row.named });
const answer = (data, error = null) => vi.fn(async () => ({ data, error }));
const clientOf = (data, error) => ({ rpc: answer(data, error) });

describe("the calls", () => {
  it("reads who can receive it, an empty list as nobody, and no such message or function as null", async () => {
    const rpc = answer({ recipients: [dana, { userId: "", name: "X" }] });
    expect(await loadStewardMessageRecipients({ rpc }, "case_help", "c1")).toEqual([person(dana)]);
    expect(rpc).toHaveBeenCalledWith("list_steward_message_recipients", { p_purpose: "case_help", p_case_id: "c1" });
    expect(await loadStewardMessageRecipients(clientOf({ recipients: [] }), "group_proposal")).toEqual([]);
    for (const error of [{ code: "PGRST202" }, { code: "42883" }, { code: "42501", details: "steward_message_unavailable" }]) {
      expect(await loadStewardMessageRecipients(clientOf(null, error), "case_help", "c1")).toBeNull();
    }
    await expect(loadStewardMessageRecipients(clientOf(null, { code: "57014" }), "case_help", "c1")).rejects.toMatchObject({ code: "57014" });
  });

  it("says on a failed read whether the function has ever answered, so a screen that never had it stays as it was", async () => {
    vi.resetModules();
    const fresh = await import("../src/lib/stewardMessages.js");
    const offline = { rpc: vi.fn(async () => { throw new Error("offline"); }) };
    await expect(fresh.loadStewardMessageRecipients(offline, "case_help", "c1")).rejects.toMatchObject({ offered: false });
    expect(await fresh.loadStewardMessageRecipients(clientOf(null, { code: "PGRST202" }), "case_help", "c1")).toBeNull();
    await expect(fresh.loadStewardMessageRecipients(clientOf(null, { code: "57014" }), "case_help", "c1")).rejects.toMatchObject({ code: "57014", offered: false });
    expect(await fresh.loadStewardMessageRecipients(clientOf(null, { code: "42501", details: "steward_message_unavailable" }), "group_proposal")).toBeNull();
    await expect(fresh.loadStewardMessageRecipients(offline, "case_help", "c1")).rejects.toMatchObject({ offered: true });
  });

  it("sends the trimmed words once under its key and names each refusal", async () => {
    const rpc = answer({ via: "peer", conversationId: "conv-1", messageId: "m-1" });
    const message = { purpose: "case_help", caseId: "c1", recipientId: "u-dana", body: "  Hello  ", operationId: "op-1" };
    expect(await sendStewardMessage({ rpc }, message)).toEqual({ via: "peer", conversationId: "conv-1", messageId: "m-1" });
    expect(rpc).toHaveBeenCalledWith("send_steward_message", { p_purpose: "case_help", p_case_id: "c1", p_recipient_user_id: "u-dana", p_body: "Hello", p_operation_id: "op-1" });
    for (const [error, reason] of [
      [{ code: "42501", details: "steward_message_recipient_unavailable" }, "recipient"], [{ code: "22023", details: "steward_message_contact_limit" }, "limit"],
      [{ code: "42501", hint: "shared-demo-practice-only" }, "practice"], [{ code: "57014" }, "unconfirmed"], [{ code: "42501", message: "step-up required" }, "stepUp"], [{ code: "PGRST202" }, "recipient"],
    ]) await expect(sendStewardMessage(clientOf(null, error), message)).rejects.toMatchObject({ reason });
    await expect(sendStewardMessage(clientOf({}), message)).rejects.toMatchObject({ reason: "unconfirmed" });
    await expect(sendStewardMessage({ rpc: vi.fn(async () => { throw new Error("offline"); }) }, message)).rejects.toMatchObject({ reason: "unconfirmed" });
    const never = answer({});
    for (const body of [" ", "x".repeat(4001)]) await expect(sendStewardMessage({ rpc: never }, { ...message, body })).rejects.toMatchObject({ reason: "words" });
    expect(never).not.toHaveBeenCalled();
    expect(stewardMessageRefusal({ hint: "shared-demo-practice-only" })).toBe("practice");
  });

  it("has every word in both languages, with the same names in it", () => {
    expect(Object.keys(STEWARD_MESSAGE_WORDS.es)).toEqual(Object.keys(STEWARD_MESSAGE_WORDS.en));
    for (const key of Object.keys(STEWARD_MESSAGE_WORDS.en)) {
      expect(STEWARD_MESSAGE_WORDS.es[key].includes("{name}"), key).toBe(STEWARD_MESSAGE_WORDS.en[key].includes("{name}"));
    }
  });
});

const show = (api, props = {}, lang = "en") => render(<LanguageProvider lang={lang}>
  <StewardMessage api={api} purpose="case_help" caseId="c1" heading="Ask for help" body="Please help with GR-1." {...props} /></LanguageProvider>);
const people = (rows) => ({ listStewardMessageRecipients: vi.fn(async () => rows), sendStewardMessage: vi.fn(async () => ({ via: "peer", conversationId: "conv 1", messageId: "m" })) });

describe("the part on the screen", () => {
  it("draws nothing without the calls, without such a message, or before the server has it", async () => {
    const { container, unmount } = show(null);
    expect(container).toBeEmptyDOMElement();
    unmount();
    const api = people(null);
    const second = show(api);
    await waitFor(() => expect(api.listStewardMessageRecipients).toHaveBeenCalledWith("case_help", "c1"));
    expect(second.container).toBeEmptyDOMElement();
  });

  it.each(["en", "es"])("sends a fixed text in one tap, after saying who gets it and what it says (%s)", async (lang) => {
    const api = people([person(dana)]);
    const words = stewardMessageWords(lang, "Dana Ortiz");
    show(api, { fixed: true, label: (name) => `Ask ${name}` }, lang);
    const region = within(await screen.findByRole("region", { name: "Ask for help" }));
    for (const line of [/Dana Ortiz · /, words.readers, /Please help with GR-1\./]) expect(region.getByText(line)).toBeVisible();
    expect(region.queryByRole("textbox")).toBeNull();
    fireEvent.click(region.getByRole("button", { name: "Ask Dana Ortiz" }));
    expect(await region.findByRole("status")).toHaveTextContent(words.sent);
    expect(api.sendStewardMessage).toHaveBeenCalledWith(expect.objectContaining({ purpose: "case_help", caseId: "c1", recipientId: "u-dana", body: "Please help with GR-1." }));
    expect(region.getByRole("link", { name: words.open })).toHaveAttribute("href", "/m/messages?peerConversation=conv%201");
  });

  it("lets the Steward choose the person and the words, and keeps both and the key when a send fails", async () => {
    const api = people([person(dana), person(rae)]);
    api.sendStewardMessage.mockRejectedValueOnce(new StewardMessageNotSent("unconfirmed"));
    show(api);
    const region = within(await screen.findByRole("region", { name: "Ask for help" }));
    fireEvent.change(region.getByRole("combobox"), { target: { value: "u-rae" } });
    fireEvent.change(region.getByRole("textbox"), { target: { value: "My own words" } });
    fireEvent.click(region.getByRole("button", { name: "Send to Rae Kim" }));
    expect(await region.findByRole("alert")).toHaveTextContent(stewardMessageWords("en").unconfirmed);
    expect(region.getByRole("textbox")).toHaveValue("My own words");
    fireEvent.click(region.getByRole("button", { name: "Send to Rae Kim" }));
    expect(await region.findByRole("status")).toHaveTextContent("Sent to Rae Kim.");
    const [first, second] = api.sendStewardMessage.mock.calls.map(([message]) => message);
    expect(first).toMatchObject({ recipientId: "u-rae", body: "My own words" });
    expect(second.operationId).toBe(first.operationId);
  });

  it("asks for words instead of sending none", async () => {
    const api = people([person(dana)]);
    show(api);
    const region = within(await screen.findByRole("region", { name: "Ask for help" }));
    fireEvent.change(region.getByRole("textbox"), { target: { value: "  " } });
    fireEvent.click(region.getByRole("button", { name: "Send to Dana Ortiz" }));
    expect(region.getByRole("alert")).toHaveTextContent(stewardMessageWords("en").words);
    expect(api.sendStewardMessage).not.toHaveBeenCalled();
  });

  it("says plainly that nobody can receive it, and offers another try when the read failed", async () => {
    const { unmount } = show(people([]));
    expect(await screen.findByText(stewardMessageWords("en").nobody)).toBeVisible();
    expect(screen.queryByRole("button")).toBeNull();
    unmount();
    const api = people([person(dana)]);
    api.listStewardMessageRecipients.mockRejectedValueOnce(new Error("offline"));
    show(api);
    fireEvent.click(await screen.findByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("button", { name: "Send to Dana Ortiz" })).toBeVisible();
  });

  it("stays away after a failed read where the function has never answered", async () => {
    const api = { ...people(null), listStewardMessageRecipients: vi.fn(async () => { throw Object.assign(new Error("offline"), { offered: false }); }) };
    const { container } = show(api);
    await waitFor(() => expect(api.listStewardMessageRecipients).toHaveBeenCalled());
    await waitFor(() => expect(container).toBeEmptyDOMElement());
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("keeps the key of an unconfirmed message when the part is closed, and says once that an answer came while it was away", async () => {
    const api = createStewardMessageApi({ rpc: vi.fn() });
    api.listStewardMessageRecipients = async () => [person(dana)];
    let answerLate;
    api.sendStewardMessage = vi.fn().mockRejectedValueOnce(new StewardMessageNotSent("unconfirmed"))
      .mockImplementationOnce(() => new Promise((resolve) => { answerLate = resolve; })).mockResolvedValue({ via: "peer", conversationId: "c2", messageId: "m2" });
    const press = async () => fireEvent.click(await screen.findByRole("button", { name: "Send to Dana Ortiz" }));
    const first = show(api, { fixed: true });
    await press();
    await screen.findByRole("alert");
    first.unmount();
    const second = show(api, { fixed: true });
    await press();
    second.unmount();
    await act(async () => { answerLate({ via: "peer", conversationId: "late", messageId: "m" }); });
    const third = show(api, { fixed: true });
    expect(await screen.findByRole("status")).toHaveTextContent("Sent to Dana Ortiz.");
    expect(screen.getByRole("link")).toHaveAttribute("href", "/m/messages?peerConversation=late");
    third.unmount();
    // Said once: a later request is a new message.
    show(api, { fixed: true });
    await press();
    await screen.findByRole("status");
    const keys = api.sendStewardMessage.mock.calls.map(([message]) => message.operationId);
    expect(keys[1]).toBe(keys[0]);
    expect(keys[2]).not.toBe(keys[0]);
  });

  it.each([["recipient", "unsure"], ["limit", "unsure"], ["stepUp", "unsureStepUp"]])("never reads a refused retry (%s) as proof that the first try did not arrive", async (reason, line) => {
    const api = people([person(dana)]);
    api.sendStewardMessage.mockRejectedValueOnce(new StewardMessageNotSent("unconfirmed")).mockRejectedValueOnce(new StewardMessageNotSent(reason));
    show(api);
    const press = async () => { const button = await screen.findByRole("button", { name: "Send to Dana Ortiz" }); await act(async () => { fireEvent.click(button); }); };
    await press();
    expect(screen.getByRole("alert")).toHaveTextContent(stewardMessageWords("en", "Dana Ortiz").unconfirmed);
    await press();
    expect(screen.getByRole("alert")).toHaveTextContent(stewardMessageWords("en", "Dana Ortiz")[line]);
    expect(screen.getByRole("alert")).not.toHaveTextContent(/nothing was sent|not sent/i);
    const keys = api.sendStewardMessage.mock.calls.map(([message]) => message.operationId);
    expect(keys[1]).toBe(keys[0]);
  });

  // The cases of #15894.
  const waiting = () => { let answer, fail; const promise = new Promise((resolve, reject) => { answer = resolve; fail = reject; }); return { promise, answer, fail }; };
  const desk = (rows) => ({ ...createStewardMessageApi({ rpc: vi.fn() }), listStewardMessageRecipients: async () => rows });
  const press = async (name) => { const button = await screen.findByRole("button", { name: `Send to ${name}` }); await act(async () => { fireEvent.click(button); }); };
  const reached = { via: "peer", conversationId: "x", messageId: "m" };
  const keysOf = (api) => api.sendStewardMessage.mock.calls.map(([message]) => message.operationId);

  it("says the late answer of the person it was sent to, also when that is not the first on the list or no longer on it", async () => {
    for (const rows of [[person(dana), person(rae)], [person(dana)], []]) {
      const api = desk([person(dana), person(rae)]);
      const slow = waiting();
      api.sendStewardMessage = vi.fn(() => slow.promise);
      const first = show(api, { fixed: true });
      fireEvent.change(await screen.findByRole("combobox"), { target: { value: "u-rae" } });
      await press("Rae Kim");
      first.unmount();
      await act(async () => { slow.answer(reached); });
      const again = show({ ...api, listStewardMessageRecipients: async () => rows }, { fixed: true });
      expect(await screen.findByRole("status")).toHaveTextContent("Sent to Rae Kim.");
      again.unmount();
    }
  });

  it("keeps the key while another try runs or was lost, whichever of them is refused last", async () => {
    for (const refusedFirst of [true, false]) {
      const api = desk([person(dana)]);
      const [one, two] = [waiting(), waiting()];
      api.sendStewardMessage = vi.fn().mockReturnValueOnce(one.promise).mockReturnValueOnce(two.promise).mockResolvedValue(reached);
      const refuse = () => act(async () => { one.fail(new StewardMessageNotSent("stepUp")); });
      const lose = () => act(async () => { two.fail(new StewardMessageNotSent("unconfirmed")); });
      const first = show(api, { fixed: true });
      await press("Dana Ortiz");
      first.unmount();
      const second = show(api, { fixed: true });
      await press("Dana Ortiz");
      if (refusedFirst) { await refuse(); await lose(); } else { await lose(); await refuse(); }
      expect(screen.getByRole("alert")).toHaveTextContent("Sending again will not send it twice.");
      await press("Dana Ortiz");
      expect(new Set(keysOf(api)).size).toBe(1);
      second.unmount();
    }
  });

  it("says one message once when both tries are answered, and says it when only the lost one's twin was", async () => {
    for (const second of ["answer", "lose"]) {
      const api = desk([person(dana)]);
      const [one, two] = [waiting(), waiting()];
      api.sendStewardMessage = vi.fn().mockReturnValueOnce(one.promise).mockReturnValueOnce(two.promise);
      const away = show(api, { fixed: true });
      await press("Dana Ortiz");
      away.unmount();
      const open = show(api, { fixed: true });
      await press("Dana Ortiz");
      await act(async () => { one.answer(reached); });
      await act(async () => { if (second === "answer") two.answer(reached); else two.fail(new StewardMessageNotSent("unconfirmed")); });
      expect(screen.getByRole("status")).toHaveTextContent("Sent to Dana Ortiz.");
      open.unmount();
      const later = show(api, { fixed: true });
      await screen.findByRole("button", { name: "Send to Dana Ortiz" });
      expect(screen.queryByRole("status")).toBeNull();
      later.unmount();
    }
  });

  it("says one message once when its two tries are answered one after the other, both while the part was closed", async () => {
    const api = desk([person(dana)]);
    const [one, two] = [waiting(), waiting()];
    api.sendStewardMessage = vi.fn().mockReturnValueOnce(one.promise).mockReturnValueOnce(two.promise);
    for (let turn = 0; turn < 2; turn += 1) { const open = show(api, { fixed: true }); await press("Dana Ortiz"); open.unmount(); }
    await act(async () => { one.answer(reached); });
    const third = show(api, { fixed: true });
    expect(await screen.findByRole("status")).toHaveTextContent("Sent to Dana Ortiz.");
    third.unmount();
    await act(async () => { two.answer(reached); });
    show(api, { fixed: true });
    await screen.findByRole("button", { name: "Send to Dana Ortiz" });
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("does not send the same words to a second person when the first one's answer came in meanwhile", async () => {
    const api = desk([person(dana), person(rae)]);
    const slow = waiting();
    api.sendStewardMessage = vi.fn(() => slow.promise);
    const first = show(api, { fixed: true });
    fireEvent.change(await screen.findByRole("combobox"), { target: { value: "u-rae" } });
    await press("Rae Kim");
    first.unmount();
    show(api, { fixed: true });
    await screen.findByRole("button", { name: "Send to Dana Ortiz" });
    await act(async () => { slow.answer(reached); });
    await press("Dana Ortiz");
    expect(screen.getByRole("status")).toHaveTextContent("Sent to Rae Kim.");
    expect(api.sendStewardMessage).toHaveBeenCalledTimes(1);
  });

  it("does not send typed words again that arrived while the part was closed", async () => {
    const api = desk([person(dana)]);
    const slow = waiting();
    api.sendStewardMessage = vi.fn(() => slow.promise);
    const write = async () => { fireEvent.change(await screen.findByRole("textbox"), { target: { value: "My words" } }); await press("Dana Ortiz"); };
    const first = show(api);
    await write();
    first.unmount();
    await act(async () => { slow.answer(reached); });
    show(api);
    await write();
    expect(screen.getByRole("status")).toHaveTextContent("Sent to Dana Ortiz.");
    expect(api.sendStewardMessage).toHaveBeenCalledTimes(1);
  });

  it("drops the key once every try was refused, and an unseen answer or a lost try after a day", () => {
    let now = 0;
    let serial = 0;
    const keys = createStewardMessageKeys(() => `op-${++serial}`, () => now);
    const message = { purpose: "case_help", caseId: "c1", recipientId: "u-dana", body: "Help", name: "Dana Ortiz" };
    const refused = new StewardMessageNotSent("recipient");
    const [one, two] = [keys.start("me", message), keys.start("me", { ...message, body: " Help " })];
    expect([one.failed(refused, true).reason, two.failed(refused, true).reason]).toEqual(["unsure", "recipient"]);
    const three = keys.start("me", message);
    expect([one.operationId, two.operationId, three.operationId]).toEqual(["op-1", "op-1", "op-2"]);
    three.answered(reached, false);
    expect(keys.takeLate("someone else", message)).toBeNull();
    now = 24 * 60 * 60_000;
    expect(keys.takeLate("me", message)).toBeNull();
    keys.start("me", message).failed(new StewardMessageNotSent("unconfirmed"), true);
    expect(keys.start("me", message).operationId).toBe("op-3");
    now *= 2;
    expect(keys.start("me", message).operationId).toBe("op-4");
  });

  it("asks again who can receive it when the person no longer can, and keeps the words", async () => {
    const api = people([person(dana)]);
    api.listStewardMessageRecipients.mockResolvedValueOnce([person(dana)]).mockResolvedValue([person(rae)]);
    api.sendStewardMessage.mockRejectedValueOnce(new StewardMessageNotSent("recipient"));
    show(api);
    fireEvent.change(await screen.findByRole("textbox"), { target: { value: "My own words" } });
    fireEvent.click(screen.getByRole("button", { name: "Send to Dana Ortiz" }));
    const rest = await screen.findByRole("button", { name: "Send to Rae Kim" });
    expect(screen.getByRole("alert")).toHaveTextContent("Dana Ortiz cannot receive it any more, so nothing was sent.");
    fireEvent.click(rest);
    await screen.findByRole("status");
    expect(api.sendStewardMessage).toHaveBeenLastCalledWith(expect.objectContaining({ recipientId: "u-rae", body: "My own words" }));
  });
});
