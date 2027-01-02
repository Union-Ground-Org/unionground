// REQ-UG-REMIND-HERE-20261001 and REQ-UG-STEWARD-EMAIL-AUTO-ROUTING-20261001:
// the web surfaces. The server decides; these pin that the clients never post
// a /remind draft as chat, say why a reminder was refused, show the reminders
// that reached a reader, and show what automatic routing did.
import { expectReadyRetryAfterThrowAtOnce } from "./helpers/busyWriteFocus.js";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { catalogue } from "../src/lib/i18n.js";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { ProductHubView } from "../src/views/ProductHubView.jsx";
import { MessagesView } from "../src/views/MessagesView.jsx";
import { StewardView } from "../src/views/StewardView.jsx";
import { CaseStewardEmails } from "../src/components/CaseStewardEmails.jsx";
import { connectedReminderActions } from "../src/features/connectedWorkflows/actions.js";
import { createChannelHereReminder, remindHereRefusal } from "../src/features/messaging/remindHere.js";

const thread = {
  id: "thread-1",
  space_id: "space-1",
  title: "Overtime scheduling",
  kind: "issue",
  status: "open",
  posts: [{ id: "post-1", body: "Initial report", created_at: "2026-07-27T12:00:00Z" }],
};
const product = {
  spaces: [{ id: "space-1", name: "Workplace issues", description: "", visibility: "chapter", threads: [thread] }],
  documents: [], records: [], intake: [], handshakes: [], governance: [], partnerOrgs: [],
};
const data = {
  member: { id: "user-1", initials: "SA", fullName: "Steward A" },
  roles: ["steward"],
  conversations: [],
  broadcasts: [],
  product,
};
const en = catalogue.en;
const wrap = (node, lang = "en") => render(<LanguageProvider lang={lang}>{node}</LanguageProvider>);

const allowed = { "space-1": { mode: "staff_only", refusal: null } };
async function openThread({ lang = "en", roles = ["steward"], messagingApi, organizationConfiguration, onSendPost = vi.fn(), onNotice = vi.fn() } = {}) {
  wrap(<ProductHubView
    data={{ ...data, roles, organizationConfiguration }}
    onSendPost={onSendPost}
    onNotice={onNotice}
    messagingApi={{ channelPostingRules: async () => allowed, ...messagingApi }}
    onCreateSpace={vi.fn()}
    onCreateThread={vi.fn()}
  />, lang);
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: /Overtime scheduling/ })); });
  const box = screen.getByRole("textbox");
  return {
    onSendPost,
    onNotice,
    submit: (value) => {
      fireEvent.change(box, { target: { value } });
      fireEvent.submit(box.closest("form"));
    },
  };
}

// #16739: a practice post of the shared demo is in no read of the channel.
describe.each(["en", "es"])("a practice post in a channel topic (%s)", (lang) => {
  const mine = { id: "local-practice-1", thread_id: "thread-1", body: "My practice post", created_at: "2026-07-27T13:00:00Z", practice: true };
  const hub = (posts, practicePosts) => <LanguageProvider lang={lang}><ProductHubView
    data={{ ...data, product: { ...product, spaces: [{ ...product.spaces[0], threads: [{ ...thread, posts }] }] } }}
    practicePosts={practicePosts} onSendPost={vi.fn()} onNotice={vi.fn()}
    messagingApi={{ channelPostingRules: async () => allowed, practiceMessageAction: vi.fn() }}
    onCreateSpace={vi.fn()} onCreateThread={vi.fn()} /></LanguageProvider>;
  const open = () => act(async () => { fireEvent.click(screen.getByRole("button", { name: /Overtime scheduling/ })); });
  const shown = () => screen.getAllByText("My practice post").map((node) => node.closest("article"));

  it("stays when the topic is read again, and when it is opened again", async () => {
    const kept = new Map([["thread-1", [mine]], ["thread-2", [{ ...mine, id: "local-practice-2", body: "In another topic" }]]]);
    const view = render(hub(thread.posts, kept));
    await open();
    expect(shown()).toHaveLength(1);
    const later = [...thread.posts, { id: "post-2", body: "A colleague's answer", created_at: "2026-07-27T14:00:00Z" }];
    await act(async () => { view.rerender(hub(later, kept)); });
    expect(screen.getByText("A colleague's answer")).toBeVisible();
    expect(shown()).toHaveLength(1);
    expect(within(shown()[0]).getByText(catalogue[lang]["inbox.demoMessageLabel"])).toBeVisible();
    expect(screen.queryByText("In another topic")).not.toBeInTheDocument();
    await act(async () => { fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: catalogue[lang]["dialogs.close"] })); });
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    await open();
    expect(shown()).toHaveLength(1);
  });
});

// #16797: only what was sent leaves the box.
describe.each(["en", "es"])("the channel box while a post is on its way (%s)", (lang) => {
  const words = lang === "en" ? ["I can bring the banner", "Who has the keys?"] : ["Puedo llevar la pancarta", "¿Quién tiene las llaves?"];
  const later = () => { let resolve; const promise = new Promise((done) => { resolve = done; }); return { promise, resolve }; };
  const box = () => screen.getByRole("textbox", { name: catalogue[lang]["hub.reply"] });
  const type = (value, field = box()) => fireEvent.change(field, { target: { value } });
  const send = () => act(async () => { fireEvent.submit(box().closest("form")); });
  const post = (id, body) => ({ id, thread_id: "thread-1", body, created_at: "2026-07-27T13:00:00Z" });

  it("keeps what was typed after Reply, and sends it as a post of its own", async () => {
    const first = later();
    const onSendPost = vi.fn().mockReturnValueOnce(first.promise).mockResolvedValueOnce(post("post-3", words[1]));
    await openThread({ lang, onSendPost });
    type(words[0]);
    await send();
    type(words[1]);
    await act(async () => { first.resolve(post("post-2", words[0])); });
    expect(screen.getByText(words[0])).toBeInTheDocument();
    expect(box()).toHaveValue(words[1]);
    await send();
    expect(box()).toHaveValue("");
    expect(onSendPost.mock.calls.map((call) => call[1])).toEqual(words);
    expect(onSendPost.mock.calls[1][4]).not.toBe(onSendPost.mock.calls[0][4]);
  });

  it("empties the box and closes the Spanish version when nothing was typed since", async () => {
    const onSendPost = vi.fn().mockResolvedValue(post("post-2", words[0]));
    await openThread({ lang, onSendPost });
    fireEvent.click(screen.getByRole("button", { name: catalogue[lang]["bilingualContent.postSpanishToggle"] }));
    type("Una versión", screen.getByRole("textbox", { name: catalogue[lang]["bilingualContent.postBodyEs"] }));
    type(words[0]);
    await send();
    expect(onSendPost.mock.calls[0][3]).toBe("Una versión");
    expect(box()).toHaveValue("");
    expect(screen.queryByRole("textbox", { name: catalogue[lang]["bilingualContent.postBodyEs"] })).toBeNull();
  });

  // The first post got no answer, so written again with its Spanish version it is
  // the same post, also when another post with that Spanish version went meanwhile.
  const spanishBox = () => screen.queryByRole("textbox", { name: catalogue[lang]["bilingualContent.postBodyEs"] });
  it("keeps the Spanish version, and the key, of an unanswered post written again while another one with it is sent", async () => {
    const second = later();
    const onSendPost = vi.fn().mockRejectedValueOnce(new TypeError("Failed to fetch")).mockReturnValueOnce(second.promise).mockResolvedValueOnce(post("post-2", "Yes"));
    await openThread({ lang, onSendPost });
    fireEvent.click(screen.getByRole("button", { name: catalogue[lang]["bilingualContent.postSpanishToggle"] }));
    type("Sí", spanishBox());
    type("Yes");
    await send();
    type("Yes!");
    await send();
    type("Yes");
    await act(async () => { second.resolve(post("post-3", "Yes!")); });
    expect(box()).toHaveValue("Yes");
    expect(spanishBox()).toHaveValue("Sí");
    await send();
    expect(onSendPost).toHaveBeenCalledTimes(3);
    expect(onSendPost.mock.calls[2]).toEqual(onSendPost.mock.calls[0]);
    expect(onSendPost.mock.calls[1][4]).not.toBe(onSendPost.mock.calls[0][4]);
    expect(box()).toHaveValue("");
    expect(spanishBox()).toBeNull();
  });

  it("takes the Spanish version of a sent post away from other words, which it does not translate", async () => {
    const first = later();
    const onSendPost = vi.fn().mockReturnValueOnce(first.promise);
    await openThread({ lang, onSendPost });
    fireEvent.click(screen.getByRole("button", { name: catalogue[lang]["bilingualContent.postSpanishToggle"] }));
    type("Una versión", spanishBox());
    type(words[0]);
    await send();
    type(words[1]);
    await act(async () => { first.resolve(post("post-2", words[0])); });
    expect(box()).toHaveValue(words[1]);
    expect(spanishBox()).toBeNull();
  });

  it("keeps a Spanish version written after Reply", async () => {
    const first = later();
    const onSendPost = vi.fn().mockReturnValueOnce(first.promise);
    await openThread({ lang, onSendPost });
    type(words[0]);
    await send();
    type(words[1]);
    fireEvent.click(screen.getByRole("button", { name: catalogue[lang]["bilingualContent.postSpanishToggle"] }));
    type("Una versión", screen.getByRole("textbox", { name: catalogue[lang]["bilingualContent.postBodyEs"] }));
    await act(async () => { first.resolve(post("post-2", words[0])); });
    expect(box()).toHaveValue(words[1]);
    expect(screen.getByRole("textbox", { name: catalogue[lang]["bilingualContent.postBodyEs"] })).toHaveValue("Una versión");
  });

  it("stays one post, with its Spanish version, when only a space was typed after Reply", async () => {
    const first = later();
    const onSendPost = vi.fn().mockReturnValueOnce(first.promise).mockResolvedValue(post("post-2", words[0]));
    await openThread({ lang, onSendPost });
    fireEvent.click(screen.getByRole("button", { name: catalogue[lang]["bilingualContent.postSpanishToggle"] }));
    type("Una versión", screen.getByRole("textbox", { name: catalogue[lang]["bilingualContent.postBodyEs"] }));
    type(words[0]);
    await send();
    type(`${words[0]} `);
    await act(async () => { first.resolve(post("post-2", words[0])); });
    expect(screen.getByRole("textbox", { name: catalogue[lang]["bilingualContent.postBodyEs"] })).toHaveValue("Una versión");
    await send();
    expect(onSendPost.mock.calls[1].slice(1)).toEqual(onSendPost.mock.calls[0].slice(1));
  });

  it("keeps a Spanish version that was closed at Reply, so not sent, and opened again since", async () => {
    const first = later();
    const onSendPost = vi.fn().mockReturnValueOnce(first.promise);
    await openThread({ lang, onSendPost });
    const toggle = () => fireEvent.click(screen.getByRole("button", { name: catalogue[lang]["bilingualContent.postSpanishToggle"] }));
    toggle();
    type("Una versión", screen.getByRole("textbox", { name: catalogue[lang]["bilingualContent.postBodyEs"] }));
    toggle();
    type(words[0]);
    await send();
    expect(onSendPost.mock.calls[0][3]).toBeNull();
    toggle();
    await act(async () => { first.resolve(post("post-2", words[0])); });
    expect(box()).toHaveValue("");
    expect(screen.getByRole("textbox", { name: catalogue[lang]["bilingualContent.postBodyEs"] })).toHaveValue("Una versión");
  });

  it("keeps the key of a post whose answer was lost when it is written again while other words are sent", async () => {
    const second = later();
    const onSendPost = vi.fn().mockRejectedValueOnce(new TypeError("Failed to fetch")).mockReturnValueOnce(second.promise).mockResolvedValue(post("post-2", words[0]));
    await openThread({ lang, onSendPost });
    type(words[0]);
    await send();
    type(words[1]);
    await send();
    type(words[0]);
    await act(async () => { second.resolve(post("post-3", words[1])); });
    expect(box()).toHaveValue(words[0]);
    await send();
    const keys = onSendPost.mock.calls.map((call) => call[4]);
    expect(keys[2]).toBe(keys[0]);
    expect(keys[1]).not.toBe(keys[0]);
  });

  it("keeps what was typed after a reminder was sent", async () => {
    const answer = later();
    const messagingApi = { remindHere: vi.fn(() => answer.promise) };
    await openThread({ lang, messagingApi });
    type("/remind here in 20m Review the agenda");
    await send();
    expect(messagingApi.remindHere).toHaveBeenCalledTimes(1);
    type(words[1]);
    await act(async () => { answer.resolve({ id: "r-1" }); });
    expect(box()).toHaveValue(words[1]);
  });
});

describe("/remind here in a channel thread (web)", () => {
  it.each(["en", "es"])("requires fresh permission even for a direct form submit (%s)", async (lang) => {
    const draft = "/remind here in 20m Review the agenda";
    let finish;
    const pending = new Promise((resolve) => { finish = resolve; });
    const channelPostingRules = vi.fn().mockReturnValueOnce(pending).mockRejectedValueOnce(new Error("offline")).mockResolvedValue(allowed);
    const remindHere = vi.fn().mockResolvedValue({ id: "r-1" });
    const view = await openThread({ messagingApi: { channelPostingRules, remindHere }, lang });
    const box = screen.getByRole("textbox");
    await act(async () => view.submit(draft));
    expect(remindHere).not.toHaveBeenCalled();
    expect(box).toHaveValue(draft);
    expect(screen.getByText(lang === "en" ? /Checking whether you can post/ : /Comprobando si puedes publicar/)).toBeInTheDocument();
    await act(async () => finish({}));
    expect(box).not.toHaveFocus();
    const retry = () => screen.getByRole("button", { name: catalogue[lang]["channelModeration.list.retry"] });
    await act(async () => { fireEvent.click(retry()); });
    expect(box).toHaveFocus(); // the button leaves while the check runs
    await act(async () => view.submit(draft));
    expect(box).toHaveValue(draft);
    expect(remindHere).not.toHaveBeenCalled();
    await act(async () => { fireEvent.click(retry()); });
    expect(channelPostingRules).toHaveBeenCalledTimes(3);
    expect(remindHere).not.toHaveBeenCalled();
    await act(async () => view.submit(draft));
    expect(remindHere).toHaveBeenCalledOnce();
    expect(view.onSendPost).not.toHaveBeenCalled();
  });

  it("invalidates a prior allow after a posting refusal and keeps the reminder draft", async () => {
    const draft = "/remind here in 20m Review the agenda";
    const channelPostingRules = vi.fn().mockResolvedValueOnce(allowed).mockRejectedValueOnce(new Error("offline"));
    const remindHere = vi.fn().mockRejectedValue({ code: "42501", hint: "channel-read-only" });
    const view = await openThread({ messagingApi: { channelPostingRules, remindHere } });
    await act(async () => view.submit(draft));
    await act(async () => view.submit(draft));
    expect(remindHere).toHaveBeenCalledOnce();
    expect(channelPostingRules).toHaveBeenCalledTimes(2);
    expect(screen.getByRole("textbox")).toHaveValue(draft);
    expect(screen.getByText(/This channel is read only/)).toBeInTheDocument();
  });

  it("keeps the draft and scheduled time when a reminder receipt is blank", async () => {
    const rpc = vi.fn().mockResolvedValueOnce({ data: { id: " " } }).mockResolvedValueOnce({ data: { id: "r-1" } });
    const messagingApi = {
      remindHere: (spaceId, remindAt, note) => createChannelHereReminder({ rpc }, { spaceId, remindAt, note }),
    };
    const draft = "/remind here in 20m Review the agenda";
    const view = await openThread({ messagingApi });
    await act(async () => view.submit(draft));
    expect(screen.getByRole("textbox")).toHaveValue(draft);
    expect(screen.getByRole("alert")).toHaveTextContent(en["remindHere.unconfirmed"]);
    await act(async () => view.submit(draft));
    expect(rpc.mock.calls[1]).toEqual(rpc.mock.calls[0]);
    expect(screen.getByRole("textbox")).toHaveValue("");
  });

  // Record 8435, slice 9: a reminder that throws at once leaves a ready Reply
  // whose next press sets it again.
  it("sets the reminder again from an immediate press after one that throws at once", async () => {
    const messagingApi = { remindHere: vi.fn() };
    await openThread({ messagingApi });
    const box = screen.getByRole("textbox");
    fireEvent.change(box, { target: { value: "/remind here in 2h bring the overtime binder" } });
    const reply = within(box.closest("form")).getByRole("button", { name: "Reply" });
    await expectReadyRetryAfterThrowAtOnce(messagingApi.remindHere, reply);
  });

  it("sets a channel staff reminder instead of posting the draft", async () => {
    const messagingApi = { remindHere: vi.fn().mockResolvedValue({ id: "r-1", coalesced: false }) };
    const view = await openThread({ messagingApi });
    expect(screen.getByText(en["remindHere.hint"])).toBeInTheDocument();
    const before = Date.now();
    view.submit("/remind here in 2h bring the overtime binder");
    await waitFor(() => expect(messagingApi.remindHere).toHaveBeenCalledTimes(1));
    const [spaceId, at, note] = messagingApi.remindHere.mock.calls[0];
    expect(spaceId).toBe("space-1");
    expect(note).toBe("bring the overtime binder");
    expect(Date.parse(at) - before).toBeGreaterThanOrEqual(2 * 3_600_000 - 1_000);
    expect(view.onSendPost).not.toHaveBeenCalled();
    await waitFor(() => expect(view.onNotice).toHaveBeenCalledWith(expect.stringContaining("bring the overtime binder")));
    expect(screen.getByRole("textbox")).toHaveValue("");
  });

  it.each([
    ["en", "Practice only. The demo did not keep this."],
    ["es", "Solo para practicar. La demostración no guardó esto."],
  ])("practices a channel staff reminder without scheduling it (%s)", async (lang, notice) => {
    const rpc = vi.fn(async () => ({ data: { id: "reminder-1" }, error: null }));
    const messagingApi = {
      practiceMessageAction: vi.fn(),
      remindHere: (spaceId, remindAt, note) => createChannelHereReminder({ rpc }, { spaceId, remindAt, note }),
    };
    const view = await openThread({ messagingApi, lang });
    expect(screen.queryByText(notice)).not.toBeInTheDocument();
    await act(async () => view.submit("/remind here in 2h bring the overtime binder"));

    expect(rpc).not.toHaveBeenCalled();
    expect(view.onSendPost).not.toHaveBeenCalled();
    expect(view.onNotice).not.toHaveBeenCalled();
    expect(screen.getByText(notice).closest('[aria-live="polite"]')).toBeVisible();
    expect(screen.getByRole("textbox")).toHaveValue("");
  });

  it("keeps a shared demo member's command when staff reminders are unavailable", async () => {
    const messagingApi = { practiceMessageAction: vi.fn(), remindHere: vi.fn() };
    const view = await openThread({ roles: [], messagingApi });
    const draft = "/remind here in 2h bring the overtime binder";
    view.submit(draft);

    expect(await screen.findByRole("alert")).toHaveTextContent(en["remindHere.refusal.unavailable"]);
    expect(screen.getByRole("textbox")).toHaveValue(draft);
    expect(messagingApi.remindHere).not.toHaveBeenCalled();
    expect(view.onSendPost).not.toHaveBeenCalled();
  });

  it.each([
    ["en", "We could not confirm that the reminder was set. Check Reminders before sending again."],
    ["es", "No pudimos confirmar que se fijó el recordatorio. Revisa Recordatorios antes de volver a enviarlo."],
  ])("keeps one scheduled reminder when the saved response is lost (%s)", async (lang, warning) => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-11-29T15:00:00Z"));
    const saved = new Map();
    // Model the RPC's scheduled-row match on the reminder's exact fields.
    const rpc = vi.fn(async (_name, args) => {
      const key = JSON.stringify(args);
      const existing = saved.get(key);
      const row = existing ?? { id: `reminder-${saved.size + 1}`, remindAt: args.p_remind_at };
      saved.set(key, row);
      if (rpc.mock.calls.length === 1) throw new TypeError("Failed to fetch");
      return { data: { ...row, coalesced: Boolean(existing) }, error: null };
    });
    const messagingApi = {
      remindHere: (spaceId, remindAt, note) => createChannelHereReminder({ rpc }, { spaceId, remindAt, note }),
    };
    const draft = "/remind here in 2h bring the overtime binder";
    try {
      const view = await openThread({ messagingApi, lang });
      view.submit(draft);
      const feedback = (await screen.findByRole("alert")).textContent;
      const box = screen.getByRole("textbox");
      expect(box).toHaveValue(draft);
      vi.setSystemTime(new Date("2026-11-29T15:01:00Z"));
      fireEvent.submit(box.closest("form"));
      await waitFor(() => expect(box).toHaveValue(""));

      expect(rpc).toHaveBeenCalledTimes(2);
      expect(saved.size).toBe(1);
      expect([...saved.values()][0].remindAt).toBe("2026-11-29T17:00:00.000Z");
      expect(feedback).toBe(warning);
      expect(view.onSendPost).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it.each([
    ["en", "The time for the first reminder has passed. Check Reminders before setting another."],
    ["es", "Ya pasó la hora del primer recordatorio. Revisa Recordatorios antes de programar otro."],
  ])("keeps one row when retrying a reminder after its reply was lost and its time passed (%s)", async (lang, warning) => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-11-29T15:00:00Z"));
    const saved = [];
    const rpc = vi.fn(async (_name, args) => {
      if (Date.parse(args.p_remind_at) <= Date.now()) return { error: { code: "22023" } };
      const row = { id: `r-${saved.length + 1}`, remindAt: args.p_remind_at };
      saved.push(row);
      if (saved.length === 1) throw new TypeError("Failed to fetch");
      return { data: row, error: null };
    });
    const messagingApi = {
      remindHere: (spaceId, remindAt, note) => createChannelHereReminder({ rpc }, { spaceId, remindAt, note }),
    };
    const draft = "/remind here in 2h bring the overtime binder";
    try {
      const view = await openThread({ messagingApi, lang });
      view.submit(draft);
      await screen.findByRole("alert");
      const box = screen.getByRole("textbox");
      expect(box).toHaveValue(draft);
      vi.setSystemTime(new Date("2026-11-29T17:00:00Z"));
      await act(async () => { fireEvent.submit(box.closest("form")); });

      expect(saved).toEqual([{ id: "r-1", remindAt: "2026-11-29T17:00:00.000Z" }]);
      expect(rpc).toHaveBeenCalledTimes(1);
      expect(box).toHaveValue(draft);
      expect(screen.getByRole("alert")).toHaveTextContent(warning);
      expect(view.onSendPost).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it("discards an unconfirmed reminder time after a definite refusal", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-11-29T15:00:00Z"));
    const messagingApi = {
      remindHere: vi.fn()
        .mockRejectedValueOnce(new TypeError("Failed to fetch"))
        .mockRejectedValueOnce({ code: "54000" })
        .mockResolvedValueOnce({ id: "r-1" }),
    };
    try {
      const view = await openThread({ messagingApi });
      const draft = "/remind here in 2h bring the overtime binder";
      view.submit(draft);
      expect(await screen.findByRole("alert")).toHaveTextContent(en["remindHere.unconfirmed"]);
      vi.setSystemTime(new Date("2026-11-29T15:01:00Z"));
      const box = screen.getByRole("textbox");
      fireEvent.submit(box.closest("form"));
      await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent(en["remindHere.refusal.limit"]));
      expect(box).toHaveValue(draft);
      vi.setSystemTime(new Date("2026-11-29T15:02:00Z"));
      fireEvent.submit(box.closest("form"));
      await waitFor(() => expect(box).toHaveValue(""));
      expect(messagingApi.remindHere).toHaveBeenNthCalledWith(1, "space-1", "2026-11-29T17:00:00.000Z", "bring the overtime binder");
      expect(messagingApi.remindHere).toHaveBeenNthCalledWith(2, "space-1", "2026-11-29T17:00:00.000Z", "bring the overtime binder");
      expect(messagingApi.remindHere).toHaveBeenNthCalledWith(3, "space-1", "2026-11-29T17:02:00.000Z", "bring the overtime binder");
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps a malformed or personal command out of the channel and explains it", async () => {
    const messagingApi = { remindHere: vi.fn() };
    const view = await openThread({ messagingApi });
    view.submit("/remind here sometime");
    expect(await screen.findByRole("alert")).toHaveTextContent(en["remindHere.error.missing_time"]);
    view.submit("/remind me in 5m call Ana");
    expect(await screen.findByRole("alert")).toHaveTextContent(/Remind me…/);
    view.submit("/remind help");
    expect(await screen.findByText(`${en["remindHere.usage"]} Times here are in New York — Eastern Time.`)).toBeInTheDocument();
    expect(messagingApi.remindHere).not.toHaveBeenCalled();
    expect(view.onSendPost).not.toHaveBeenCalled();
  });

  it("says why the server refused, by reason", async () => {
    for (const [error, key] of [
      [{ code: "42501", details: "feature-disabled" }, "remindHere.refusal.off"],
      [{ code: "42501", details: "staff-required" }, "remindHere.refusal.staff"],
      [{ code: "54000" }, "remindHere.refusal.limit"],
    ]) {
      const messagingApi = { remindHere: vi.fn().mockRejectedValue(error) };
      const view = await openThread({ messagingApi });
      view.submit("/remind here tomorrow 9am agenda");
      expect(await screen.findByRole("alert")).toHaveTextContent(en[key]);
      cleanup();
    }
    expect(remindHereRefusal({ code: "22023" })).toBe("invalid");
    expect(remindHereRefusal(new Error("network"))).toBe("failed");
  });

  it("shows the staff tip only to staff, with the switch on and a live client", async () => {
    await openThread({ messagingApi: { remindHere: vi.fn() }, organizationConfiguration: { switches: { "features.messaging.remind_here": false } } });
    expect(screen.queryByText(en["remindHere.hint"])).toBeNull();
    cleanup();
    await openThread({ roles: [], messagingApi: { remindHere: vi.fn() } });
    expect(screen.queryByText(en["remindHere.hint"])).toBeNull();
    cleanup();
    await openThread({ messagingApi: {} });
    expect(screen.queryByText(en["remindHere.hint"])).toBeNull();
  });

  it("offers only complete and cancel on the owner's channel reminder", () => {
    expect(connectedReminderActions({ id: "r", kind: "channel_here", status: "scheduled" }).map((a) => a.id)).toEqual(["complete", "cancel"]);
    expect(connectedReminderActions({ id: "r", kind: "channel_here", status: "cancelled" })).toEqual([]);
    expect(connectedReminderActions({ id: "r", kind: "task", status: "scheduled" }).map((a) => a.id)).toContain("snooze");
  });
});

describe("channel staff reminders in the Messages inbox", () => {
  it("lists reminders that reached the reader, with the note, and no cancel control", async () => {
    const messagingApi = { cancelReminder: vi.fn() };
    const channelReminders = [{
      id: "r-1", note: "Bring the overtime binder", remindAt: "2026-10-02T13:00:00Z", deliveredAt: "2026-10-02T13:00:30Z",
      spaceId: "space-1", spaceName: "Workplace issues", authorName: "Ana Steward", mine: false,
    }];
    const onOpenTopics = vi.fn();
    wrap(<MessagesView data={{ ...data, messageReminders: [], channelReminders }} messagingApi={messagingApi} onOpenTopics={onOpenTopics} onNotice={vi.fn()} />);
    const row = await screen.findByRole("button", { name: /Reminder from Ana Steward · #Workplace issues/ });
    expect(within(row).getByText("Bring the overtime binder")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: en["inbox.cancelReminder"] })).toBeNull();
    fireEvent.click(row);
    expect(onOpenTopics).toHaveBeenCalledTimes(1);
  });
});

describe("steward email routing in the review queue", () => {
  function api(rows) {
    return {
      loadDesk: vi.fn().mockResolvedValue({ queue: [], threads: [], broadcasts: [], formsInbox: [], kpis: {} }),
      listScheduled: vi.fn().mockResolvedValue([]),
      listEmailIntakes: vi.fn().mockResolvedValue(rows),
      reviewEmailIntake: vi.fn(),
    };
  }

  it("says which case an email was attached to, that a draft was made, or why it was held", async () => {
    render(<StewardView data={{ member: { initials: "SO" } }} onNotice={() => {}} api={api([
      { id: "e-1", status: "accepted", subject: "Evidence", from: "steward@example.test", text: "Evidence for GR-2026-40917", receivedAt: "2026-10-02T12:00:00Z",
        autoRoutedAt: "2026-10-02T12:00:01Z", routedCase: { id: "c-1", reference: "GR-2026-40917" }, caseAttached: true, knowledgeDraft: true, routeHold: null },
      { id: "e-2", status: "pending", subject: "Two cases", from: "steward@example.test", text: "Evidence", receivedAt: "2026-10-02T11:00:00Z",
        autoRoutedAt: null, routedCase: null, caseAttached: false, knowledgeDraft: false, routeHold: "case_ambiguous" },
      { id: "e-3", status: "accepted", subject: "Restricted", from: "steward@example.test", text: "Evidence", receivedAt: "2026-10-02T10:00:00Z",
        autoRoutedAt: "2026-10-02T10:00:01Z", routedCase: null, caseAttached: true, knowledgeDraft: false, routeHold: null },
      { id: "e-4", status: "pending", subject: "Plain", from: "member@example.test", text: "Hello", receivedAt: "2026-10-02T09:00:00Z",
        autoRoutedAt: null, routedCase: null, caseAttached: false, knowledgeDraft: false, routeHold: null },
    ])} />);
    const notes = await screen.findAllByTestId("email-intake-route");
    expect(notes.map((node) => node.textContent)).toEqual([
      `${en["steward.emailRouteAuto"]} · Attached to issue GR-2026-40917 · ${en["steward.emailRouteKnowledge"]}`,
      en["steward.emailRouteHold.case_ambiguous"],
      `${en["steward.emailRouteAuto"]} · ${en["steward.emailRouteCaseHidden"]}`,
    ]);
  });

  // #16131: the email stays in the list and says that its text is not shown.
  it("keeps an email whose text belongs to a case the reader cannot open, and says so", async () => {
    render(<StewardView data={{ member: { initials: "SO" } }} onNotice={() => {}} api={api([
      { id: "e-1", status: "pending", subject: null, from: null, text: null, textWithheld: true, receivedAt: "2026-10-02T12:00:00Z",
        autoRoutedAt: "2026-10-02T12:00:01Z", routedCase: null, caseAttached: true, knowledgeDraft: false, routeHold: null },
    ])} />);
    const row = (await screen.findByText(en["steward.emailWithheldTitle"])).closest("article");
    expect(within(row).getByText(en["steward.emailWithheld"])).toBeInTheDocument();
    expect(within(row).queryByText(en["steward.emailNoSubject"])).toBeNull();
  });
});

// #9529: the routing function holds an unauthenticated sender's email with
// "sender_unverified", which had no label, so stewards saw the translation
// key. Any other unlabelled hold or status reads as unavailable in words.
describe("steward email routing notes in words (#9529)", () => {
  function api(rows) {
    return {
      loadDesk: vi.fn().mockResolvedValue({ queue: [], threads: [], broadcasts: [], formsInbox: [], kpis: {} }),
      listScheduled: vi.fn().mockResolvedValue([]),
      listEmailIntakes: vi.fn().mockResolvedValue(rows),
      reviewEmailIntake: vi.fn(),
    };
  }
  const row = (id, routeHold, status = "pending") => ({ id, status, subject: `Tamarack ${id}`, from: "steward@example.test", text: "Evidence",
    receivedAt: "2026-10-02T11:00:00Z", autoRoutedAt: null, routedCase: null, caseAttached: false, knowledgeDraft: false, routeHold });

  it.each(["en", "es"])("names an unverified sender, an unfamiliar hold and an unfamiliar status (%s)", async (lang) => {
    const words = catalogue[lang];
    const { container } = wrap(<StewardView data={{ member: { initials: "SO" } }} onNotice={() => {}} api={api([
      row("e-1", "sender_unverified"), row("e-2", "spf_failed", "quarantined"),
    ])} />, lang);
    const notes = await screen.findAllByTestId("email-intake-route");
    expect(notes.map((node) => node.textContent)).toEqual([words["steward.emailRouteHold.sender_unverified"], words["steward.emailRouteHoldUnavailable"]]);
    expect(screen.getByText(words["steward.emailStatusUnavailable"])).toBeInTheDocument();
    expect(container.textContent).not.toMatch(/steward\.email|sender_unverified|spf_failed|quarantined/);
  });
});

describe("steward email on the staff case tools", () => {
  it("shows attached email to staff and nothing when there is none", async () => {
    const load = vi.fn().mockResolvedValue([{ id: "e-1", from: "steward@example.test", subject: "Discipline letter", text: "Attached as evidence.", receivedAt: "2026-10-02T12:00:00Z", autoRoutedAt: "2026-10-02T12:00:01Z" }]);
    wrap(<CaseStewardEmails caseId="c-1" api={{ loadCaseStewardEmails: load }} />);
    expect(await screen.findByRole("heading", { name: en["caseEmails.title"] })).toBeInTheDocument();
    expect(screen.getByText("Attached as evidence.")).toBeInTheDocument();
    expect(screen.getByText("From steward@example.test")).toBeInTheDocument();
    expect(load).toHaveBeenCalledWith("c-1");
    cleanup();
    const empty = vi.fn().mockResolvedValue([]);
    const { container } = wrap(<CaseStewardEmails caseId="c-2" api={{ loadCaseStewardEmails: empty }} />);
    await waitFor(() => expect(empty).toHaveBeenCalled());
    expect(container.textContent).toBe("");
  });

  it("offers a retry when the read fails", async () => {
    const load = vi.fn().mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce([]);
    wrap(<CaseStewardEmails caseId="c-1" api={{ loadCaseStewardEmails: load }} />, "es");
    fireEvent.click(await screen.findByRole("button", { name: catalogue.es["caseEmails.retry"] }));
    await waitFor(() => expect(load).toHaveBeenCalledTimes(2));
  });
});
