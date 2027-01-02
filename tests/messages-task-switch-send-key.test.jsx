import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { endMessageDraftSession, retireMessageDraftOperations } from "../src/lib/messageDrafts.js";
import { MessagesView } from "../src/views/MessagesView.jsx";
import { catalogue } from "../src/lib/i18n.js";

vi.mock("../src/lib/messageDrafts.js", async (original) => {
  const drafts = await original();
  return { ...drafts, retireMessageDraftOperations: vi.fn(drafts.retireMessageDraftOperations) };
});

// #9537 (#12198): a task link that switches an open
// Messages reader to another task used to keep the same dialog, so the old
// task's unsent draft stayed in the composer of the new task and its send key
// stayed in the page store until the session ended. The reader now opens a
// new dialog per task: the old draft is closed and its key retired, and the
// same words in the new task get a new key.
const data = {
  member: { id: "member-1" }, conversations: [], broadcasts: [], product: { spaces: [], documents: [] },
  tasks: [
    { id: "task-1", title: "Translate member notice", status: "in_progress" },
    { id: "task-2", title: "Book the meeting room", status: "in_progress" },
  ],
  taskMessages: [],
};

function view(onSendTaskMessage) {
  return <LanguageProvider lang="en"><MessagesView data={data} desktop onSendMessage={vi.fn()} onSendTaskMessage={onSendTaskMessage} onReadConversation={vi.fn().mockResolvedValue(null)} onReadBroadcast={vi.fn()} onOpenTopics={vi.fn()} /></LanguageProvider>;
}

async function sendFrom(title, text) {
  const dialog = await screen.findByRole("dialog", { name: title });
  const box = within(dialog).getByRole("textbox");
  fireEvent.change(box, { target: { value: text } });
  await act(async () => { fireEvent.submit(box.closest("form")); });
  return box;
}

afterEach(() => { cleanup(); endMessageDraftSession(); window.history.replaceState({}, "", "/m"); });

it("retires the old task's draft key when a link switches the open reader to another task", async () => {
  const onSendTaskMessage = vi.fn().mockRejectedValue(Object.assign(new TypeError("Failed to fetch"), { details: "unconfirmed" }));
  window.history.replaceState({}, "", "/m/messages?taskThread=task-1");
  const { rerender } = render(view(onSendTaskMessage));
  await sendFrom("Translate member notice", "Same words");
  expect(onSendTaskMessage).toHaveBeenCalledTimes(1);
  const [firstTask, , firstKey] = onSendTaskMessage.mock.calls[0];
  expect(firstTask).toBe("task-1");
  expect(firstKey).toMatch(/^[0-9a-f-]{36}$/);
  retireMessageDraftOperations.mockClear();

  window.history.replaceState({}, "", "/m/messages?taskThread=task-2");
  rerender(view(onSendTaskMessage));
  const next = within(await screen.findByRole("dialog", { name: "Book the meeting room" })).getByRole("textbox");
  // The old task's draft is closed: its key is retired, its text stays out.
  expect(retireMessageDraftOperations.mock.calls.map(([key]) => JSON.parse(key)))
    .toContainEqual(["member-1", "task", expect.stringMatching(/^task-1#draft-/)]);
  expect(next).toHaveValue("");

  await sendFrom("Book the meeting room", "Same words");
  const [secondTask, , secondKey] = onSendTaskMessage.mock.calls[1];
  expect(secondTask).toBe("task-2");
  expect(secondKey).not.toBe(firstKey);
});

// #12248: the link must not close a dialog whose send is still
// pending, or a refusal or an unconfirmed answer lands in a dialog that is
// gone, with its text and retry key. The dialog stays until the send ends; a
// refusal keeps it with its alert, and the link is followed after a
// confirmed send or when the member closes the conversation.
function deferredSend() {
  let settle;
  const onSendTaskMessage = vi.fn().mockImplementationOnce(() => new Promise((resolve, reject) => { settle = { resolve, reject }; }));
  return { onSendTaskMessage, refuse: async () => { await act(async () => { settle.reject(Object.assign(new TypeError("Failed to fetch"), { details: "unconfirmed" })); }); } };
}

async function followLinkDuringSend(onSendTaskMessage) {
  window.history.replaceState({}, "", "/m/messages?taskThread=task-1");
  const { rerender } = render(view(onSendTaskMessage));
  await sendFrom("Translate member notice", "Same words");
  window.history.replaceState({}, "", "/m/messages?taskThread=task-2");
  rerender(view(onSendTaskMessage));
  expect(screen.getByRole("dialog", { name: "Translate member notice" })).toBeInTheDocument();
  expect(screen.queryByRole("dialog", { name: "Book the meeting room" })).toBeNull();
}

it("keeps a pending task send's dialog, text and refusal when a link to another task arrives, and follows the link after a confirmed retry", async () => {
  const { onSendTaskMessage, refuse } = deferredSend();
  await followLinkDuringSend(onSendTaskMessage);
  await refuse();
  const dialog = screen.getByRole("dialog", { name: "Translate member notice" });
  expect(within(dialog).getByRole("alert")).toHaveTextContent(catalogue.en["offline.unconfirmed"]);
  expect(within(dialog).getByRole("textbox")).toHaveValue("Same words");
  expect(screen.queryByRole("dialog", { name: "Book the meeting room" })).toBeNull();

  onSendTaskMessage.mockResolvedValueOnce({ id: "task-message-9", taskId: "task-1", body: "Same words" });
  await act(async () => { fireEvent.submit(within(dialog).getByRole("textbox").closest("form")); });
  expect(onSendTaskMessage.mock.calls[1][0]).toBe("task-1");
  expect(onSendTaskMessage.mock.calls[1][2]).toBe(onSendTaskMessage.mock.calls[0][2]);
  const next = await screen.findByRole("dialog", { name: "Book the meeting room" });
  expect(within(next).getByRole("textbox")).toHaveValue("");
});

it("follows a link held for a refused task send once the member closes that conversation", async () => {
  const { onSendTaskMessage, refuse } = deferredSend();
  await followLinkDuringSend(onSendTaskMessage);
  await refuse();
  fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
  fireEvent.click(await screen.findByRole("button", { name: "Discard and close" }));
  expect(await screen.findByRole("dialog", { name: "Book the meeting room" })).toBeInTheDocument();
  expect(screen.queryByRole("dialog", { name: "Translate member notice" })).toBeNull();
});

// #12248: the wait belongs to the dialog whose send it
// is. A send from a dialog that was closed cannot release a newer dialog's
// held link, and a newer link that applies replaces the held one.
function deferredSends(count) {
  const settles = [];
  const onSendTaskMessage = vi.fn();
  for (let index = 0; index < count; index += 1) {
    onSendTaskMessage.mockImplementationOnce(() => new Promise((resolve, reject) => { settles.push({ resolve, reject }); }));
  }
  return { onSendTaskMessage, settles };
}
const unconfirmed = () => Object.assign(new TypeError("Failed to fetch"), { details: "unconfirmed" });

it("lets only the open dialog's own send release its held link", async () => {
  const { onSendTaskMessage, settles } = deferredSends(2);
  window.history.replaceState({}, "", "/m/messages?taskThread=task-1");
  const { rerender } = render(view(onSendTaskMessage));
  await sendFrom("Translate member notice", "First words");
  window.history.replaceState({}, "", "/m/messages?taskThread=task-2");
  rerender(view(onSendTaskMessage));
  // The first dialog holds while its message is on its way (#15727); its own
  // confirmed send follows the held link.
  fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
  expect(await screen.findByText(/^Still being sent or saved\./)).toBeInTheDocument();
  expect(screen.getByRole("dialog", { name: "Translate member notice" })).toBeInTheDocument();
  await act(async () => { settles[0].resolve({ id: "task-message-1", taskId: "task-1", body: "First words" }); });
  await sendFrom("Book the meeting room", "Second words");
  window.history.replaceState({}, "", "/m/messages?taskThread=task-1");
  rerender(view(onSendTaskMessage));
  expect(screen.getByRole("dialog", { name: "Book the meeting room" })).toBeInTheDocument();

  // Only the second dialog's own send can release the link it holds.
  expect(screen.getByRole("dialog", { name: "Book the meeting room" })).toBeInTheDocument();
  expect(screen.queryByRole("dialog", { name: "Translate member notice" })).toBeNull();

  // Its own send is refused: its text, key and alert are still there.
  await act(async () => { settles[1].reject(unconfirmed()); });
  const dialog = screen.getByRole("dialog", { name: "Book the meeting room" });
  expect(within(dialog).getByRole("alert")).toHaveTextContent(catalogue.en["offline.unconfirmed"]);
  expect(within(dialog).getByRole("textbox")).toHaveValue("Second words");
});

it("lets a newer link replace a link held for a refused send", async () => {
  const { onSendTaskMessage, settles } = deferredSends(1);
  window.history.replaceState({}, "", "/m/messages?taskThread=task-1");
  const { rerender } = render(view(onSendTaskMessage));
  await sendFrom("Translate member notice", "First words");
  window.history.replaceState({}, "", "/m/messages?taskThread=task-2");
  rerender(view(onSendTaskMessage));
  await act(async () => { settles[0].reject(unconfirmed()); });

  // A newer link to a message in the second task applies at once.
  window.history.replaceState({}, "", "/m/messages?taskThread=task-2&message=task-message-x");
  rerender(view(onSendTaskMessage));
  const opened = await screen.findByRole("dialog", { name: "Book the meeting room" });
  // Closing it closes it: the replaced link does not open the task again.
  fireEvent.click(within(opened).getByRole("button", { name: /close/i }));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  await act(async () => {});
  expect(screen.queryByRole("dialog")).toBeNull();
});

// Tooling ledger 1025: the task composer stays editable while a send waits. A
// confirmed send clears only the text it sent; text typed meanwhile stays, as
// a new draft with a new key.
it("keeps task text typed while a send was pending, as a new draft with a new key", async () => {
  let settle;
  const onSendTaskMessage = vi.fn().mockImplementationOnce(() => new Promise((resolve) => { settle = resolve; })).mockRejectedValue(Object.assign(new TypeError("Failed to fetch"), { details: "unconfirmed" }));
  window.history.replaceState({}, "", "/m/messages?taskThread=task-1");
  render(view(onSendTaskMessage));
  const box = await sendFrom("Translate member notice", "First words");
  fireEvent.change(box, { target: { value: "First words, and more" } });
  await act(async () => { settle({ id: "task-message-9", taskId: "task-1", body: "First words" }); });
  expect(box).toHaveValue("First words, and more");
  await act(async () => { fireEvent.submit(box.closest("form")); });
  expect(onSendTaskMessage.mock.calls[1][1]).toBe("First words, and more");
  expect(onSendTaskMessage.mock.calls[1][2]).not.toBe(onSendTaskMessage.mock.calls[0][2]);
});
