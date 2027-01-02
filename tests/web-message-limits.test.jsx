import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ConnectedRecordActions } from "../src/features/connectedWorkflows/ConnectedRecordActions.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { t } from "../src/lib/i18n.js";
import { endMessageDraftSession } from "../src/lib/messageDrafts.js";
import { MessagesView } from "../src/views/MessagesView.jsx";

// A SpokenMessage that says something now (#17086).
const SPOKEN = (_text, node) => node.matches('[aria-live="polite"][aria-atomic="true"]:not(:empty)');

const peerId = "6f1d2c3b-4a5e-4f60-8a7b-9c0d1e2f3a4b";
const routes = [
  ["first message", "", "inbox.firstMessageLabel", 4000],
  ["steward reply", "?conversation=conversation-1", "inbox.composerPlaceholder", 4000],
  ["member reply", `?peerConversation=${peerId}`, "inbox.peerComposerPlaceholder", 4000],
  ["task update", "?taskThread=task-1", "inbox.taskComposer", 2000],
];

const expected = {
  en: {
    before: (max) => `Up to ${max} characters.`,
    near: (count, max) => `${count} of ${max} characters`,
    reached: (max) => `Limit reached: ${max} characters.`,
    recipients: "Choose up to 12 recipients",
    selected: (count) => `${count} of 12 selected`,
    maxSelected: "12 of 12 selected. Deselect someone to choose another recipient.",
  },
  es: {
    before: (max) => `Hasta ${max} caracteres.`,
    near: (count, max) => `${count} de ${max} caracteres`,
    reached: (max) => `Llegaste al límite de ${max} caracteres.`,
    recipients: "Elige hasta 12 destinatarios",
    selected: (count) => `${count} de 12 seleccionados`,
    maxSelected: "12 de 12 seleccionados. Quita a alguien para elegir a otro destinatario.",
  },
};

function showMessages(lang, query, onSendTaskMessage = vi.fn(), onSendMessage = vi.fn()) {
  window.history.replaceState({}, "", `/m/messages${query}`);
  const updatedAt = "2026-11-18T22:00:00Z";
  const data = {
    member: { id: "member-1" },
    conversations: query ? [{
      id: "conversation-1", sender: "Chapter steward", preview: "A steward note", messages: [],
    }] : [],
    broadcasts: [],
    product: { spaces: [], documents: [] },
    peerContact: query.startsWith("?peerConversation") ? {
      available: true, canRequest: false, incoming: [], outgoing: [],
      conversations: [{ id: peerId, peerName: "Fictional Rowan", updatedAt, messages: [] }],
    } : undefined,
    tasks: query ? [{ id: "task-1", title: "Prepare the meeting notes" }] : [],
    taskMessages: query ? [{ id: "message-1", taskId: "task-1", senderId: "member-1", body: "Draft is ready", createdAt: updatedAt }] : [],
  };
  render(<LanguageProvider lang={lang}><MessagesView
    data={data} desktop={Boolean(query)}
    onStartConversation={vi.fn()} onSendMessage={onSendMessage} onSendTaskMessage={onSendTaskMessage}
    onReadConversation={vi.fn()} onReadBroadcast={vi.fn()}
    peerContactApi={{ send: vi.fn() }}
  /></LanguageProvider>);
}

function checkLengthHint(box, lang, max) {
  const format = new Intl.NumberFormat(lang);
  const copy = expected[lang];
  if (max === 2000) {
    expect(box).not.toHaveAttribute("maxlength");
    const pasted = "😀".repeat(max) + "x";
    fireEvent.change(box, { target: { value: pasted } });
    expect(box).toHaveValue(pasted);
    expect(box).toHaveAccessibleDescription(t(lang, "tasks.messageTooLong", { max, over: 1 }));
    expect(box.closest("form").querySelector('button[type="submit"], button:not([type])')).toHaveAttribute("aria-disabled", "true");
    fireEvent.change(box, { target: { value: "" } });
  } else expect(box).toHaveAttribute("maxlength", String(max));
  expect(box).toHaveAccessibleDescription(expect.stringContaining(copy.before(format.format(max))));
  const nearLimit = max * 0.9;
  fireEvent.change(box, { target: { value: "a".repeat(nearLimit) } });
  expect(within(box.closest("form")).getByText(copy.near(format.format(nearLimit), format.format(max)))).toBeVisible();
  fireEvent.change(box, { target: { value: "a".repeat(max) } });
  expect(within(box.closest("form")).getByText(copy.reached(format.format(max)))).toHaveAttribute("aria-live", "polite");
  fireEvent.change(box, { target: { value: "short again" } });
  expect(box).toHaveAccessibleDescription(expect.stringContaining(copy.before(format.format(max))));
}

beforeEach(() => {
  window.localStorage.clear();
  endMessageDraftSession();
});
afterEach(() => {
  cleanup();
  window.history.replaceState({}, "", "/");
});

describe.each(["en", "es"])("web message limits in %s", (lang) => {
  it.each(routes)("explains the %s limit before entry, near it and at it", async (_name, query, fieldKey, max) => {
    showMessages(lang, query);
    const box = await screen.findByPlaceholderText(t(lang, fieldKey === "inbox.firstMessageLabel" ? "inbox.firstMessagePlaceholder" : fieldKey));
    checkLengthHint(box, lang, max);
  });

  it("explains an empty steward reply and allows a corrected send", async () => {
    const send = vi.fn().mockResolvedValue({});
    const message = lang === "en" ? "Write a message before you send." : "Escribe un mensaje antes de enviarlo.";
    showMessages(lang, "?conversation=conversation-1", undefined, send);
    const box = await screen.findByPlaceholderText(t(lang, "inbox.composerPlaceholder"));
    const form = box.closest("form");
    const submit = within(form).getByRole("button", { name: t(lang, "inbox.send") });
    fireEvent.click(submit);
    const firstAlert = screen.getByRole("alert");
    expect(firstAlert).toHaveTextContent(message);
    expect(box).toHaveFocus();
    expect(box).toHaveAccessibleDescription(expect.stringContaining(message));
    expect(send).not.toHaveBeenCalled();

    fireEvent.change(box, { target: { value: "  " } });
    fireEvent.submit(form);
    expect(box).toHaveValue("  ");
    const secondAlert = screen.getByRole("alert");
    expect(secondAlert).not.toBe(firstAlert);
    expect(secondAlert).toHaveTextContent(message);
    expect(box).toHaveAccessibleDescription(expect.stringContaining(message));
    expect(send).not.toHaveBeenCalled();

    fireEvent.change(box, { target: { value: "Can we talk tomorrow?" } });
    expect(screen.queryByText(message)).not.toBeInTheDocument();
    fireEvent.submit(form);
    await waitFor(() => expect(send).toHaveBeenCalledWith("conversation-1", "Can we talk tomorrow?", false, null, expect.any(String)));
  });

  it("explains a read-only task conversation even with a valid draft", async () => {
    showMessages(lang, "?taskThread=task-1", null);
    const box = await screen.findByPlaceholderText(t(lang, "inbox.taskComposer"));
    const form = within(box.closest("form"));
    const send = form.getByRole("button", { name: t(lang, "inbox.send") });
    const reason = t(lang, "inbox.taskSendUnavailable");
    expect(send).toHaveAccessibleDescription(reason);
    fireEvent.change(box, { target: { value: "Ready for review" } });
    expect(send).toHaveAttribute("aria-disabled", "true");
    expect(send).toHaveAccessibleDescription(reason);
    fireEvent.click(send);
    expect(form.getByRole("alert")).toHaveTextContent(reason);
    expect(box).toHaveValue("Ready for review");
  });

  it("keeps the task count on a failed send and resets it after success", async () => {
    const send = vi.fn().mockRejectedValueOnce(new Error("Connection lost")).mockResolvedValueOnce({ id: "sent" });
    showMessages(lang, "?taskThread=task-1", send);
    const box = await screen.findByPlaceholderText(t(lang, "inbox.taskComposer"));
    fireEvent.change(box, { target: { value: "a".repeat(2000) } });
    const submit = within(box.closest("form")).getByRole("button", { name: t(lang, "inbox.send") });
    fireEvent.click(submit);
    await screen.findByRole("alert");
    expect(box).toHaveValue("a".repeat(2000));
    expect(box).toHaveAccessibleDescription(expected[lang].reached(new Intl.NumberFormat(lang).format(2000)));
    fireEvent.click(submit);
    await waitFor(() => expect(box).toHaveValue(""));
    expect(box).toHaveAccessibleDescription(expected[lang].before(new Intl.NumberFormat(lang).format(2000)));
  });

  it("counts selected record recipients, explains the cap and lets someone deselect", async () => {
    const recipients = Array.from({ length: 13 }, (_, i) => ({ id: `person-${i + 1}`, label: `Person ${i + 1}` }));
    const reference = { kind: "task", id: "task-1", chapterId: "chapter-1" };
    const api = {
      context: vi.fn().mockResolvedValue({ available: true, canMessage: true }),
      recipients: vi.fn().mockResolvedValue({ items: recipients, nextCursor: null }),
      send: vi.fn(),
    };
    render(<LanguageProvider lang={lang}><ConnectedRecordActions reference={reference} api={api} /></LanguageProvider>);
    fireEvent.click(screen.getByRole("button", { name: t(lang, "connectedWorkflows.actions.actions") }));
    fireEvent.click(await screen.findByRole("button", { name: t(lang, "connectedWorkflows.actions.message") }));

    const group = await screen.findByRole("group", { name: expected[lang].recipients });
    expect(within(group).getByText(SPOKEN)).toHaveTextContent(expected[lang].selected(0));
    const choices = within(group).getAllByRole("checkbox");
    choices.slice(0, 12).forEach((choice) => fireEvent.click(choice));
    expect(within(group).getByText(SPOKEN)).toHaveTextContent(expected[lang].maxSelected);
    expect(choices[12]).toBeDisabled();
    fireEvent.click(choices[0]);
    expect(within(group).getByText(SPOKEN)).toHaveTextContent(expected[lang].selected(11));
    expect(choices[12]).toBeEnabled();
    fireEvent.click(choices[12]);
    expect(choices[12]).toBeChecked();
    expect(api.send).not.toHaveBeenCalled();

    const body = screen.getByRole("textbox", { name: t(lang, "connectedWorkflows.actions.messageBody") });
    checkLengthHint(body, lang, 2000);
  });
});
