// #15727: a Steward's typed reply or private note, a task message and a
// message to other chapters are kept nowhere else, so their windows ask before
// they drop the text, whichever way the person leaves.
import { useState } from "react";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useCaseDialogCloseGuard } from "../src/components/CaseDialogCloseGuard.jsx";
import { Dialog } from "../src/components/Dialog.jsx";
import { ConnectedRecordActions } from "../src/features/connectedWorkflows/ConnectedRecordActions.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { clearDeviceParityState } from "../src/lib/deviceParity.js";
import { t as translate } from "../src/lib/i18n.js";
import { agreeToSignOut, allowWorkspaceNavigation } from "../src/lib/navigationGuard.js";
import { MessagesView } from "../src/views/MessagesView.jsx";
import { StewardView } from "../src/views/StewardView.jsx";

beforeEach(() => { window.localStorage.clear(); });
afterEach(() => { cleanup(); clearDeviceParityState(); vi.restoreAllMocks(); window.history.replaceState({}, "", "/"); });

const WAYS = {
  "the close button": (dialog) => fireEvent.click(within(dialog).getByRole("button", { name: /^(Close|Cerrar)/ })),
  Escape: () => fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" }),
  "a press beside the window": (dialog) => fireEvent.mouseDown(dialog.parentElement),
};
const question = (lang) => screen.queryByRole("button", { name: translate(lang, "casework.workspace.discardAndClose") });
// The app's own question before a move, naming what would be lost.
const leaving = (lang, ...what) => screen.queryByRole("dialog", { name: translate(lang, "leave.title", { list: what.map((key) => translate(lang, key)).join(translate(lang, "leave.and")) }) });
const answer = (lang, key) => act(async () => { fireEvent.click(screen.getByRole("button", { name: translate(lang, key) })); });
const move = (path, options) => { let allowed; act(() => { allowed = allowWorkspaceNavigation(path, options); }); return allowed; };

async function desk(lang = "en", api = {}, props = {}) {
  const thread = { id: "conv-1", memberName: "Example Person", memberInitials: "EP", preview: "Newest", updatedAt: "2026-12-01T09:00:00Z", awaitingReply: true,
    messages: [{ id: "m-1", conversation_id: "conv-1", sender_kind: "member", sender_name: "Example Person", body: "Newest", created_at: "2026-12-01T09:00:00Z" }] };
  render(<LanguageProvider lang={lang}><StewardView data={{ member: { id: "steward-1", initials: "ES" } }} onNotice={vi.fn()} {...props} api={{
    loadDesk: async () => ({ queue: [], threads: [thread], broadcasts: [], formsInbox: [], kpis: { openRequests: 0, membersCovered: 1, awaitingReply: 1, broadcasts30d: 0 } }),
    listContactNotes: async () => [], createContactNote: vi.fn(async () => ({})), reply: vi.fn(async () => ({ practice: true })), ...api,
  }} /></LanguageProvider>);
  fireEvent.click(await screen.findByText("Newest"));
  const dialog = await screen.findByRole("dialog", { name: "Example Person" });
  await within(dialog).findByText(translate(lang, "steward.contactNotesEmpty"));
  return dialog;
}

describe.each(["en", "es"])("the Steward's conversation window (%s)", (lang) => {
  const boxes = [["a typed reply", "steward.threadPlaceholder"], ["a typed private note", "steward.contactNotePlaceholder"]];

  it.each(boxes.flatMap(([what, key]) => Object.keys(WAYS).map((way) => [what, key, way])))("asks before %s is dropped (%s) by %s", async (_what, key, way) => {
    const dialog = await desk(lang);
    const box = within(dialog).getByPlaceholderText(translate(lang, key));
    fireEvent.change(box, { target: { value: "Words worth keeping" } });
    WAYS[way](dialog);
    await waitFor(() => expect(question(lang)).toBeVisible());
    expect(screen.getByRole("dialog", { name: "Example Person" })).toBe(dialog);
    fireEvent.click(screen.getByRole("button", { name: translate(lang, "casework.workspace.keepEditing") }));
    expect(question(lang)).toBeNull();
    expect(box).toHaveValue("Words worth keeping");
    expect(box).toHaveFocus();
    WAYS[way](dialog);
    await waitFor(() => expect(question(lang)).toBeVisible());
    fireEvent.click(question(lang));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("asks once, in the app, before a link, Back, another hat or chapter leaves the page", async () => {
    const dialog = await desk(lang);
    const confirm = vi.spyOn(window, "confirm");
    expect(move("/m/steward/messages?thread=conv-2")).toBe(true);
    const box = within(dialog).getByPlaceholderText(translate(lang, "steward.threadPlaceholder"));
    fireEvent.change(box, { target: { value: "Words worth keeping" } });
    box.focus();
    const go = vi.fn();
    expect(move("/m/steward/requests", { retry: go })).toBe(false);
    expect(leaving(lang, "leave.message")).toBeVisible();
    expect(question(lang)).toBeNull();
    await answer(lang, "confirmAction.cancel");
    await waitFor(() => expect(leaving(lang, "leave.message")).toBeNull());
    expect(go).not.toHaveBeenCalled();
    expect(box).toHaveValue("Words worth keeping");
    await waitFor(() => expect(box).toHaveFocus());
    expect(fireEvent(window, new Event("beforeunload", { cancelable: true }))).toBe(false);
    // A yes is the answer for the window too: it asks once.
    expect(move("/m/steward/requests", { retry: go })).toBe(false);
    await answer(lang, "leave.discard");
    expect(go).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(move("/m/steward/requests")).toBe(true);
    expect(confirm).not.toHaveBeenCalled();
  });

  it("asks before a Sign out the person presses, and names a reply and a private note together", async () => {
    const dialog = await desk(lang);
    fireEvent.change(within(dialog).getByPlaceholderText(translate(lang, "steward.threadPlaceholder")), { target: { value: "A reply" } });
    fireEvent.change(within(dialog).getByPlaceholderText(translate(lang, "steward.contactNotePlaceholder")), { target: { value: "A note" } });
    let out;
    act(() => { out = agreeToSignOut(); });
    await waitFor(() => expect(leaving(lang, "leave.message", "leave.privateNote")).toBeVisible());
    await answer(lang, "confirmAction.cancel");
    expect(await out).toBe(false);
    expect(within(dialog).getByPlaceholderText(translate(lang, "steward.contactNotePlaceholder"))).toHaveValue("A note");
    act(() => { out = agreeToSignOut(); });
    await answer(lang, "leave.discard");
    expect(await out).toBe(true);
  });

  it("leaves the question to the screen that held the move first, and is named in it", async () => {
    const other = { ask: vi.fn() };
    const first = (event) => event.detail.hold({ name: "Plan", ask: other.ask, by: other });
    window.addEventListener("sg:before-navigate", first);
    try {
      const dialog = await desk(lang);
      fireEvent.change(within(dialog).getByPlaceholderText(translate(lang, "steward.threadPlaceholder")), { target: { value: "A reply" } });
      expect(move("/m/steward/requests", { scopeChange: true })).toBe(false);
      expect(other.ask).toHaveBeenCalledTimes(1);
      expect(other.ask.mock.calls[0][0]).toEqual(["Plan", translate(lang, "leave.message")]);
      expect(leaving(lang, "leave.message")).toBeNull();
      expect(screen.getByRole("dialog", { name: "Example Person" })).toBe(dialog);
      // Its yes answers for this window too, which then closes.
      await act(async () => { other.ask.mock.calls[0][1](); });
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    } finally { window.removeEventListener("sg:before-navigate", first); }
  });

  it("keeps the window and the text, and asks nothing, when another guard stops the move", async () => {
    const dialog = await desk(lang);
    const box = within(dialog).getByPlaceholderText(translate(lang, "steward.threadPlaceholder"));
    fireEvent.change(box, { target: { value: "Words worth keeping" } });
    const stop = (event) => event.preventDefault();
    window.addEventListener("sg:before-navigate", stop);
    try { expect(move("/m/steward/requests")).toBe(false); } finally { window.removeEventListener("sg:before-navigate", stop); }
    expect(leaving(lang, "leave.message")).toBeNull();
    expect(box).toHaveValue("Words worth keeping");
    expect(screen.getByRole("dialog", { name: "Example Person" })).toBe(dialog);
  });

  const writes = [
    ["a reply", "steward.threadPlaceholder", "steward.threadSend", "reply"],
    ["a private note", "steward.contactNotePlaceholder", "steward.contactNoteSave", "createContactNote"],
  ];
  it.each(writes.flatMap((write) => Object.keys(WAYS).map((way) => [...write, way])))("never offers to discard %s that is on its way (%s, %s, %s) by %s", async (_what, key, button, method, way) => {
    const answer = Promise.withResolvers();
    const dialog = await desk(lang, { [method]: vi.fn(() => answer.promise) });
    const box = within(dialog).getByPlaceholderText(translate(lang, key));
    fireEvent.change(box, { target: { value: "Already on its way" } });
    fireEvent.click(within(dialog).getByRole("button", { name: translate(lang, button) }));
    WAYS[way](dialog);
    expect(await within(dialog).findByText(translate(lang, "casework.workspace.stillSending"))).toBeVisible();
    expect(question(lang)).toBeNull();
    expect(move("/m/organize")).toBe(false);
    let out;
    act(() => { out = agreeToSignOut(); });
    expect(await out).toBe(false);
    expect(leaving(lang, "leave.message") ?? leaving(lang, "leave.privateNote")).toBeNull();
    await act(async () => { answer.resolve({ practice: true }); });
    await waitFor(() => expect(box).toHaveValue(""));
    expect(within(dialog).queryByText(translate(lang, "casework.workspace.stillSending"))).toBeNull();
    WAYS[way](dialog);
    await waitFor(() => { fireEvent.transitionEnd(dialog.parentElement ?? document.body); expect(screen.queryByRole("dialog")).toBeNull(); });
    expect(question(lang)).toBeNull();
  });

  it("still says what is not known, and keeps the text, when the answer to a held reply is lost", async () => {
    const answer = Promise.withResolvers();
    const dialog = await desk(lang, { reply: vi.fn(() => answer.promise) });
    const box = within(dialog).getByPlaceholderText(translate(lang, "steward.threadPlaceholder"));
    fireEvent.change(box, { target: { value: "Already on its way" } });
    fireEvent.click(within(dialog).getByRole("button", { name: translate(lang, "steward.threadSend") }));
    WAYS.Escape();
    await within(dialog).findByText(translate(lang, "casework.workspace.stillSending"));
    await act(async () => { answer.reject(new TypeError("Failed to fetch")); });
    expect(await within(dialog).findByRole("alert")).toHaveTextContent(translate(lang, "offline.unconfirmedMessage"));
    expect(box).toHaveValue("Already on its way");
    WAYS.Escape();
    await waitFor(() => expect(question(lang)).toBeVisible());
  });

  it("asks nothing while both boxes are empty, hold only spaces, or the reply was sent", async () => {
    const dialog = await desk(lang);
    const box = within(dialog).getByPlaceholderText(translate(lang, "steward.threadPlaceholder"));
    fireEvent.change(box, { target: { value: "Sent words" } });
    fireEvent.click(within(dialog).getByRole("button", { name: translate(lang, "steward.threadSend") }));
    await waitFor(() => expect(box).toHaveValue(""));
    fireEvent.change(within(dialog).getByPlaceholderText(translate(lang, "steward.contactNotePlaceholder")), { target: { value: "   " } });
    expect(fireEvent(window, new Event("beforeunload", { cancelable: true }))).toBe(true);
    WAYS["the close button"](dialog);
    fireEvent.transitionEnd(dialog.parentElement);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(question(lang)).toBeNull();
  });
});

// "Message people" on a message in the window: counted as typed text, and held
// while it is on its way (#16195).
it("holds the window while a message to people is on its way, and asks before one that is only typed", async () => {
  const sent = Promise.withResolvers();
  const actions = {
    context: vi.fn(async () => ({ available: true, reference: { kind: "member_message", id: "m-1" }, canMessage: true, canRemind: false, sourceLinks: [] })),
    recipients: vi.fn(async () => ({ items: [{ id: "person-1", label: "Alex" }], nextCursor: null })),
    send: vi.fn(() => sent.promise),
  };
  const dialog = await desk("en", {}, { renderConnectedActions: (kind, record) => <ConnectedRecordActions reference={{ kind, id: record.id }} api={actions} /> });
  fireEvent.click(within(dialog).getByRole("button", { name: "Actions" }));
  const people = await within(dialog).findByRole("button", { name: "Message…" });
  await waitFor(() => expect(people).not.toHaveAttribute("aria-disabled"));
  fireEvent.click(people);
  fireEvent.click(await within(dialog).findByRole("checkbox", { name: "Alex" }));
  const box = dialog.querySelector(".connected-actions__composer textarea");
  fireEvent.change(box, { target: { value: "Can you join?" } });
  expect(move("/m/organize")).toBe(false);
  expect(leaving("en", "leave.message")).toBeVisible();
  await answer("en", "confirmAction.cancel");
  fireEvent.submit(box.form);
  await waitFor(() => expect(actions.send).toHaveBeenCalledTimes(1));
  WAYS.Escape();
  expect(await within(dialog).findByText(translate("en", "casework.workspace.stillSending"))).toBeVisible();
  expect(question("en")).toBeNull();
  expect(move("/m/organize")).toBe(false);
  expect(leaving("en", "leave.message")).toBeNull();
  await act(async () => { sent.resolve({}); });
  await waitFor(() => expect(within(dialog).queryByText(translate("en", "casework.workspace.stillSending"))).toBeNull());
  expect(move("/m/organize")).toBe(true);
});

describe("the member's windows", () => {
  const data = { member: { id: "member-1", chapterId: "chapter-1" }, conversations: [], broadcasts: [], product: { spaces: [], documents: [] },
    tasks: [{ id: "task-1", title: "Example task", status: "open" }], taskMessages: [{ id: "tm-1", taskId: "task-1", senderId: "other", recipientId: "member-1", body: "Can you help?", createdAt: "2026-12-01T09:00:00Z" }] };
  const show = (props) => render(<LanguageProvider lang="en"><MessagesView data={data} staffAccess onReadConversation={vi.fn()} onReadBroadcast={vi.fn()} onOpenTopics={vi.fn()} onSendTaskMessage={vi.fn()} {...props} /></LanguageProvider>);

  it.each(Object.keys(WAYS))("asks before a typed task message is dropped by %s", async (way) => {
    window.history.replaceState({}, "", "/m/messages?taskThread=task-1");
    show();
    const dialog = await screen.findByRole("dialog", { name: "Example task" });
    fireEvent.change(within(dialog).getByRole("textbox"), { target: { value: "Words worth keeping" } });
    WAYS[way](dialog);
    await waitFor(() => expect(question("en")).toBeVisible());
    expect(within(dialog).getByRole("textbox")).toHaveValue("Words worth keeping");
    // A link inside Messages waits for this window itself; leaving asks.
    expect(move("/m/messages?conversation=conv-1")).toBe(true);
    expect(move("/m/cases")).toBe(false);
    expect(leaving("en", "leave.message")).toBeVisible();
    await answer("en", "confirmAction.cancel");
    await waitFor(() => expect(leaving("en", "leave.message")).toBeNull());
    // Another hat or chapter ends the window also when the page stays.
    expect(move("/m/messages", { scopeChange: true })).toBe(false);
    expect(leaving("en", "leave.message")).toBeVisible();
  });

  it.each(Object.keys(WAYS))("holds the task window while its message is on its way (%s)", async (way) => {
    window.history.replaceState({}, "", "/m/messages?taskThread=task-1");
    const answer = Promise.withResolvers();
    show({ onSendTaskMessage: vi.fn(() => answer.promise) });
    const dialog = await screen.findByRole("dialog", { name: "Example task" });
    const box = within(dialog).getByRole("textbox");
    fireEvent.change(box, { target: { value: "Already on its way" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Send" }));
    WAYS[way](dialog);
    expect(await within(dialog).findByText(translate("en", "casework.workspace.stillSending"))).toBeVisible();
    await waitFor(() => expect(within(dialog).queryByText(translate("en", "dialogs.closeChecking"))).toBeNull());
    expect(within(dialog).queryByText(translate("en", "dialogs.closeBlocked"))).toBeNull();
    expect(question("en")).toBeNull();
    await act(async () => { answer.reject(new TypeError("Failed to fetch")); });
    expect(within(dialog).getByRole("alert")).toHaveTextContent(translate("en", "offline.unconfirmed"));
    expect(box).toHaveValue("Already on its way");
  });

  it.each(Object.keys(WAYS))("asks before a message to other chapters is dropped by %s", async (way) => {
    show({ crossChapterApi: { load: async () => ({ available: true, muted: false, nextOffset: null, peers: [{ id: "peer-1", name: "Dana East", role: "steward", chapters: ["East"] }] }), send: vi.fn() } });
    const more = screen.queryByRole("button", { name: /^More in / });
    if (more) fireEvent.click(more);
    const button = await screen.findByRole("button", { name: /^(More in|Other campaigns)/ });
    if (/^More/.test(button.textContent)) fireEvent.click(button);
    fireEvent.click(await screen.findByRole("button", { name: "Other campaigns" }));
    const dialog = await screen.findByRole("dialog", { name: /Other campaigns/ });
    const box = await within(dialog).findByRole("textbox", { name: "Message" });
    fireEvent.change(box, { target: { value: "Joint meeting?" } });
    WAYS[way](dialog);
    await waitFor(() => expect(question("en")).toBeVisible());
    expect(box).toHaveValue("Joint meeting?");
  });
});

// The question of every staff case window, whose fields may live in a part of
// the window that changes without drawing the window again.
describe("the question when its reason goes", () => {
  function Note({ saving }) {
    const [text, setText] = useState("");
    saving.current = () => setText("");
    return <label>Note<textarea data-unsaved={Boolean(text)} value={text} onChange={(event) => setText(event.target.value)} /></label>;
  }
  function Window({ saving, onClose, children }) {
    const guard = useCaseDialogCloseGuard(onClose);
    return <Dialog title="Example case" onClose={onClose} {...guard.dialog}>{guard.question}{children ?? <Note saving={saving} />}</Dialog>;
  }
  const open = async (props) => {
    render(<LanguageProvider lang="en"><Window onClose={vi.fn()} {...props} /></LanguageProvider>);
    const box = screen.getByRole("textbox");
    fireEvent.change(box, { target: { value: "A note" } });
    WAYS.Escape();
    await waitFor(() => expect(question("en")).toBeVisible());
    expect(screen.getByRole("button", { name: "Keep editing" })).toHaveFocus();
    return box;
  };

  // The question or the line says why the window stays; the dialog's general
  // line below it would be a second message about the same press.
  it("asks its question and says nothing else about closing", async () => {
    await open({ saving: { current: null } });
    await waitFor(() => expect(screen.queryByText(translate("en", "dialogs.closeChecking"))).toBeNull());
    expect(screen.queryByText(translate("en", "dialogs.closeBlocked"))).toBeNull();
    expect(screen.getByRole("dialog", { name: "Example case" })).toBeVisible();
  });

  it("leaves when the save ends, and gives the focus to the field", async () => {
    const saving = { current: null };
    const box = await open({ saving });
    await act(async () => { saving.current(); });
    await waitFor(() => expect(question("en")).toBeNull());
    expect(box).toHaveFocus();
  });

  it("gives the focus to the heading when the field went with the save", async () => {
    function Form() {
      const [open, setOpen] = useState(true);
      return <>{open && <form onReset={() => setOpen(false)}><textarea aria-label="Note" /><button type="reset">End</button></form>}</>;
    }
    await open({ children: <Form /> });
    await act(async () => { fireEvent.reset(document.querySelector("form")); });
    await waitFor(() => expect(question("en")).toBeNull());
    expect(screen.getByRole("heading", { name: "Example case" })).toHaveFocus();
  });

  it.each([["a field the page controls", undefined], ["a plain field", <textarea key="plain" aria-label="Note" />]])("leaves when the text is deleted from %s", async (_what, children) => {
    const box = await open({ saving: { current: null }, children });
    box.focus();
    fireEvent.change(box, { target: { value: "" } });
    await waitFor(() => expect(question("en")).toBeNull());
    expect(box).toHaveFocus();
  });
});
