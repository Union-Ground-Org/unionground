// #16467: a channel post and a new topic sent again after a lost answer are the
// same row: the form makes the row's id once per send and the insert names it.
// A new channel is found again by its name. The database half is channel-send-names-its-row-db.test.js.
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { idRefused, insertOnce } from "../src/lib/keyedInsert.js";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { createChapterSpace, createChapterThread, sendChapterThreadPost } from "../src/lib/memberApi.js";
import { ProductHubView } from "../src/views/ProductHubView.jsx";

const ID = "11111111-1111-4111-8111-111111111111";
const lost = () => new TypeError("Failed to fetch");

describe("insertOnce", () => {
  const row = { id: ID, body: "Hello" };
  const taken = { data: null, error: { code: "23505", message: "duplicate key value violates unique constraint" } };
  it.each([
    ["the first insert's answer", { data: row, error: null }, null, { data: row, error: null }, 1],
    ["the first row when it is already stored", taken, { data: row, error: null }, { data: row, error: null }, 1],
    ["the refusal when another unique rule was broken", taken, { data: null, error: null }, taken, 1],
    ["the failed read when the first row could not be read", taken, { data: null, error: { message: "Failed to fetch" } }, { data: null, error: { message: "Failed to fetch" } }, 1],
    ["a refusal by a row rule, sent once", { data: null, error: { code: "42501", message: "new row violates row-level security policy" } }, null, { data: null, error: { code: "42501", message: "new row violates row-level security policy" } }, 1],
  ])("answers with %s", async (_name, answer, stored, expected, sent) => {
    const insert = vi.fn().mockResolvedValue(answer);
    const first = vi.fn().mockResolvedValue(stored);
    expect(await insertOnce(ID, insert, first)).toEqual(expected);
    expect(insert.mock.calls).toEqual(Array.from({ length: sent }, () => [ID]));
  });

  it("inserts without an id where the database does not let the id be named yet", async () => {
    const insert = vi.fn().mockResolvedValueOnce({ data: null, error: { code: "42501", message: "permission denied for table chapter_thread_posts" } })
      .mockResolvedValueOnce({ data: row, error: null });
    expect(await insertOnce(ID, insert, vi.fn())).toEqual({ data: row, error: null });
    expect(insert.mock.calls).toEqual([[ID], [null]]);
  });

  it("marks a lost answer of a send that went without its id", async () => {
    const insert = vi.fn().mockResolvedValueOnce({ data: null, error: { code: "42501", message: "permission denied for table chapter_thread_posts" } })
      .mockResolvedValueOnce({ data: null, error: { message: "TypeError: Failed to fetch" } });
    expect((await insertOnce(ID, insert, vi.fn())).error).toMatchObject({ keyless: true });
  });

  it.each([
    ["other words", { ...row, body: "Goodbye", author_id: "me" }, false],
    ["another person's row", { ...row, author_id: "them" }, false],
    ["the person's own row", { ...row, author_id: "me" }, true],
    ["the person's own row after it was removed", { ...row, body: "This post was removed.", removed_at: "2026-12-29", author_id: "me" }, true],
  ])("takes %s for the first send only when it is", async (_name, stored, same) => {
    const answer = await insertOnce(ID, vi.fn().mockResolvedValue(taken), async () => ({ data: stored, error: null }), { body: "Hello", author_id: "me" });
    expect(answer).toEqual(same ? { data: stored, error: null } : taken);
  });

  // The posting rule answers before the id is compared, so a stored send meets a refusal.
  const closed = { data: null, error: { code: "42501", message: "this channel takes no post from you now", hint: "channel-topic-closed" } };
  it.each([
    ["the first row, stored before the channel closed", { data: { ...row, author_id: "me" }, error: null }, true],
    ["the refusal when nothing was stored", { data: null, error: null }, false],
    ["the refusal when other words are stored", { data: { ...row, body: "Goodbye", author_id: "me" }, error: null }, false],
    ["the refusal when the first row could not be read", { data: null, error: { message: "Failed to fetch" } }, false],
  ])("answers a refused repeat with %s", async (_name, stored, same) => {
    const insert = vi.fn().mockResolvedValue(closed);
    expect(await insertOnce(ID, insert, async () => stored, { body: "Hello", author_id: "me" })).toEqual(same ? stored : closed);
    expect(insert).toHaveBeenCalledTimes(1);
  });

  it("knows a topic again after its title was removed", async () => {
    const stored = { data: { id: ID, title: "This title was removed.", title_removed_at: "2026-12-30", created_by: "me" }, error: null };
    const sent = { title: "Shift updates", created_by: "me" };
    expect(await insertOnce(ID, vi.fn().mockResolvedValue(taken), async () => stored, sent)).toEqual(stored);
    const renamed = { data: { ...stored.data, title: "Another title", title_removed_at: null }, error: null };
    expect(await insertOnce(ID, vi.fn().mockResolvedValue(taken), async () => renamed, sent)).toEqual(taken);
  });

  it("inserts without an id when it is given none", async () => {
    const insert = vi.fn().mockResolvedValue({ data: row, error: null });
    await insertOnce(null, insert, vi.fn());
    expect(insert.mock.calls).toEqual([[null]]);
  });
});

it.each([
  ["a topic", "chapter_threads", (client, id) => createChapterThread(client, { spaceId: "s", title: " Shift updates ", kind: "topic" }, id), { space_id: "s", title: "Shift updates", kind: "topic" }],
  ["a post", "chapter_thread_posts", (client, id) => sendChapterThreadPost(client, "t", " Hello ", [], null, id), { thread_id: "t", body: "Hello" }],
])("names %s in the insert and reads it back when it is already stored", async (_name, table, send, row) => {
  const calls = [];
  const chain = {
    insert: (value) => { calls.push(["insert", value]); return chain; },
    select: () => chain,
    eq: (...filter) => { calls.push(["eq", ...filter]); return chain; },
    single: async () => ({ data: null, error: { code: "23505", message: "duplicate key" } }),
    maybeSingle: async () => ({ data: { id: ID, ...row }, error: null }),
  };
  const client = { from: (name) => { calls.push(["from", name]); return chain; } };
  expect(await send(client, ID)).toEqual({ id: ID, ...row });
  expect(calls).toEqual([["from", table], ["insert", { id: ID, ...row }], ["from", table], ["eq", "id", ID]]);
});

describe("a new channel", () => {
  const fields = { name: " Night shift ", description: "", visibility: "chapter" };
  const taken = { data: null, error: { code: "23505", message: "duplicate key" } };
  const clientFor = (first) => {
    const calls = [];
    const chain = {
      insert: (value) => { calls.push(["insert", value]); return chain; }, select: () => chain, order: () => chain, limit: () => chain,
      eq: (...filter) => { calls.push(["eq", ...filter]); return chain; },
      single: async () => taken, maybeSingle: async () => first,
    };
    return { calls, client: { from: () => chain } };
  };

  it("sent again after a lost answer is the person's own channel of that name", async () => {
    const { calls, client } = clientFor({ data: { id: "space-9", name: "Night shift" }, error: null });
    expect(await createChapterSpace(client, fields, "user-1")).toEqual({ id: "space-9", name: "Night shift" });
    expect(calls).toEqual([["insert", { name: "Night shift", description: "", visibility: "chapter" }],
      ["eq", "name", "Night shift"], ["eq", "description", ""], ["eq", "visibility", "chapter"], ["eq", "created_by", "user-1"]]);
  });

  it.each([[{ nameEs: "Turno de noche" }, { name_es: "Otro nombre" }], [{ descriptionEs: "Avisos" }, { description_es: null }], [{}, { name_es: "Turno de noche" }]])(
    "is not the person's older channel with other Spanish words: %j", async (spanish, stored) => {
      const { client } = clientFor({ data: { id: "space-9", name: "Night shift", name_es: null, description_es: null, ...stored }, error: null });
      await expect(createChapterSpace(client, { ...fields, ...spanish }, "user-1")).rejects.toMatchObject({ code: "23505" });
    });

  it("is refused when the name is somebody else's, or at the first try", async () => {
    await expect(createChapterSpace(clientFor({ data: null, error: null }).client, fields, "user-1")).rejects.toMatchObject({ code: "23505" });
    const first = clientFor({ data: { id: "space-9" }, error: null });
    await expect(createChapterSpace(first.client, fields)).rejects.toMatchObject({ code: "23505" });
    expect(first.calls).toHaveLength(1);
  });
});

it("knows a send whose id could not be used, from both ways an error arrives", () => {
  expect(idRefused({ code: "23505" })).toBe(true);
  expect(idRefused({ error: { code: "23505" }, status: 409 })).toBe(true);
  for (const other of [null, {}, { code: "42501" }, new TypeError("Failed to fetch")]) expect(idRefused(other)).toBe(false);
});

describe("the hub's forms", () => {
  const thread = { id: "thread-1", space_id: "space-1", title: "Holdover rest", kind: "topic", status: "open", posts: [] };
  const data = {
    member: { id: "user-1", initials: "SA", fullName: "Steward A" }, roles: ["steward"], conversations: [], broadcasts: [],
    product: { spaces: [{ id: "space-1", name: "Night shift", description: "", visibility: "chapter", status: "active", threads: [thread] }], documents: [], records: [], intake: [], handshakes: [], governance: [], partnerOrgs: [] },
  };
  const hub = (props, lang = "en") => render(<LanguageProvider lang={lang}><ProductHubView data={data} onSendPost={vi.fn()} onCreateSpace={vi.fn()} onCreateThread={vi.fn()} onUpdateSpace={vi.fn()} {...props} /></LanguageProvider>);

  it("sends a reply again under its first id, and the same words later under a new one", async () => {
    const onSendPost = vi.fn().mockRejectedValueOnce(lost()).mockResolvedValueOnce({ id: "post-2", body: "Yes", created_at: "2026-10-30T13:00:00Z" })
      .mockRejectedValue(lost());
    hub({ onSendPost });
    fireEvent.click(screen.getByRole("button", { name: /Holdover rest/ }));
    const dialog = within(screen.getByRole("dialog"));
    const box = dialog.getByRole("textbox", { name: "Reply" });
    const send = async (count) => {
      fireEvent.click(dialog.getByRole("button", { name: "Reply" }));
      await waitFor(() => expect(onSendPost).toHaveBeenCalledTimes(count));
      await waitFor(() => expect(dialog.getByRole("button", { name: "Reply" })).not.toHaveAttribute("aria-busy", "true"));
    };
    fireEvent.change(box, { target: { value: "Yes" } });
    await send(1);
    expect(box).toHaveValue("Yes");
    await send(2);
    await waitFor(() => expect(box).toHaveValue(""));
    fireEvent.change(box, { target: { value: "Yes" } });
    await send(3);
    fireEvent.change(box, { target: { value: "" } });
    fireEvent.change(box, { target: { value: "Yes" } });
    await send(4);
    const ids = onSendPost.mock.calls.map((call) => call[4]);
    expect(ids[0]).toMatch(/^[0-9a-f-]{36}$/);
    expect(ids[1]).toBe(ids[0]);
    expect(new Set(ids).size).toBe(3);
  });

  it.each([
    ["en", false, "You can send it again. If it already arrived, it is not sent twice.", true],
    ["en", true, "Check whether it went through before you try again.", false],
    ["es", false, "Puedes enviarlo de nuevo. Si ya llegó, no se envía dos veces.", true],
  ])("says in %s what became of a reply with no answer (sent without its key: %s)", async (lang, keyless, line, again) => {
    const onSendPost = vi.fn().mockRejectedValueOnce(Object.assign(lost(), { keyless })).mockResolvedValue({ id: "post-9", body: "Yes", created_at: "2026-10-30T13:00:00Z" });
    hub({ onSendPost }, lang);
    fireEvent.click(screen.getByRole("button", { name: /Holdover rest/ }));
    const dialog = within(screen.getByRole("dialog"));
    const box = dialog.getByRole("textbox", { name: lang === "es" ? "Responder" : "Reply" });
    fireEvent.change(box, { target: { value: "Yes" } });
    fireEvent.submit(box.closest("form"));
    const alert = await dialog.findByRole("alert");
    expect(alert).toHaveTextContent(line);
    expect(alert).not.toHaveTextContent(lang === "es" ? "No se envió" : "Not sent.");
    expect(box).toHaveValue("Yes");
    const retry = within(alert).queryByRole("button", { name: lang === "es" ? "Enviar de nuevo" : "Send again" });
    expect(Boolean(retry)).toBe(again);
    if (!retry) return;
    fireEvent.click(retry);
    await waitFor(() => expect(box).toHaveValue(""));
    expect(onSendPost.mock.calls[1][4]).toBe(onSendPost.mock.calls[0][4]);
  });

  it("promises nothing for words typed while the topic was on its way, and takes an emptied title as a new topic", async () => {
    let fail;
    const onCreateThread = vi.fn(() => new Promise((_resolve, reject) => { fail = () => reject(lost()); }));
    hub({ onCreateThread });
    fireEvent.click(screen.getByRole("button", { name: "New thread" }));
    const dialog = within(await screen.findByRole("dialog", { name: "New thread" }));
    const title = dialog.getByRole("textbox", { name: "Title" });
    const send = async (count) => { fireEvent.click(dialog.getByRole("button", { name: "Create" })); await waitFor(() => expect(onCreateThread).toHaveBeenCalledTimes(count)); };
    fireEvent.input(title, { target: { value: "Coverage" } });
    await send(1);
    fireEvent.input(title, { target: { value: "Sunday" } });
    fail();
    expect(await dialog.findByRole("alert")).toHaveTextContent("Check whether it went through before you try again.");
    fireEvent.input(title, { target: { value: "Coverage" } });
    expect(dialog.getByRole("alert")).toHaveTextContent("it is not saved twice");
    fireEvent.input(title, { target: { value: "" } });
    fireEvent.input(title, { target: { value: "Coverage" } });
    expect(dialog.getByRole("alert")).toHaveTextContent("Check whether it went through before you try again.");
    await send(2);
    fail();
    await dialog.findByRole("alert");
    expect(onCreateThread.mock.calls[1][1]).not.toBe(onCreateThread.mock.calls[0][1]);
  });

  it("ends a topic's key with its title also when no line speaks of the lost answer any more", async () => {
    const onCreateThread = vi.fn().mockRejectedValueOnce(lost()).mockRejectedValueOnce(Object.assign(new Error("closed"), { code: "42501" })).mockRejectedValue(lost());
    hub({ onCreateThread });
    fireEvent.click(screen.getByRole("button", { name: "New thread" }));
    const dialog = within(await screen.findByRole("dialog", { name: "New thread" }));
    const title = dialog.getByRole("textbox", { name: "Title" });
    const send = async (count) => { fireEvent.click(dialog.getByRole("button", { name: "Create" })); await waitFor(() => expect(onCreateThread).toHaveBeenCalledTimes(count)); await dialog.findByRole("alert"); };
    fireEvent.input(title, { target: { value: "Coverage" } });
    await send(1);
    await send(2);
    fireEvent.input(title, { target: { value: "" } });
    fireEvent.input(title, { target: { value: "Coverage" } });
    await send(3);
    const ids = onCreateThread.mock.calls.map((call) => call[1]);
    expect(ids[1]).toBe(ids[0]);
    expect(ids[2]).not.toBe(ids[0]);
  });

  // Today's database takes no id: the try that went without one may be stored.
  it.each([
    ["A", [true, false]], ["B", [false, true]],
  ])("never says again that a reply or a topic is not stored twice once a try went without its id (order %s)", async (_order, tries) => {
    const fail = () => { const send = vi.fn(); for (const keyless of tries) send.mockRejectedValueOnce(Object.assign(lost(), keyless ? { keyless } : {})); return send; };
    const [onSendPost, onCreateThread] = [fail(), fail()];
    hub({ onSendPost, onCreateThread });
    fireEvent.click(screen.getByRole("button", { name: "New thread" }));
    const form = within(await screen.findByRole("dialog", { name: "New thread" }));
    fireEvent.change(form.getByRole("textbox", { name: "Title" }), { target: { value: "Coverage" } });
    for (const count of [1, 2]) {
      fireEvent.click(form.getByRole("button", { name: "Create" }));
      await waitFor(() => expect(onCreateThread).toHaveBeenCalledTimes(count));
      await waitFor(() => expect(form.getByRole("button", { name: "Create" })).not.toHaveAttribute("aria-busy", "true"));
    }
    expect(await form.findByRole("alert")).toHaveTextContent("Check whether it went through before you try again.");
    fireEvent.click(form.getByRole("button", { name: "Close" }));
    const question = screen.queryByRole("button", { name: /^Discard/ });
    if (question) fireEvent.click(question);
    fireEvent.click(await screen.findByRole("button", { name: /Holdover rest/ }));
    const dialog = within(await screen.findByRole("dialog"));
    const box = dialog.getByRole("textbox", { name: "Reply" });
    fireEvent.change(box, { target: { value: "Yes" } });
    for (const count of [1, 2]) {
      fireEvent.submit(box.closest("form"));
      await waitFor(() => expect(onSendPost).toHaveBeenCalledTimes(count));
      await waitFor(() => expect(dialog.getByRole("button", { name: "Reply" })).not.toHaveAttribute("aria-busy", "true"));
    }
    expect(await dialog.findByRole("alert")).toHaveTextContent("Check whether it went through before you try again.");
    expect(within(dialog.getByRole("alert")).queryByRole("button", { name: "Send again" })).toBeNull();
  });

  it("promises a topic is not saved twice only while the form holds what was sent", async () => {
    const onCreateThread = vi.fn().mockRejectedValue(lost());
    hub({ onCreateThread });
    fireEvent.click(screen.getByRole("button", { name: "New thread" }));
    const dialog = within(await screen.findByRole("dialog", { name: "New thread" }));
    const title = dialog.getByRole("textbox", { name: "Title" });
    fireEvent.change(title, { target: { value: "Coverage" } });
    fireEvent.click(dialog.getByRole("button", { name: "Create" }));
    expect(await dialog.findByRole("alert")).toHaveTextContent("it is not saved twice");
    fireEvent.input(title, { target: { value: "Coverage on Sunday" } });
    expect(dialog.getByRole("alert")).toHaveTextContent("Check whether it went through before you try again.");
    fireEvent.input(title, { target: { value: "Coverage" } });
    expect(dialog.getByRole("alert")).toHaveTextContent("it is not saved twice");
  });

  it("takes the same words as a new post after a reminder emptied the box", async () => {
    const onSendPost = vi.fn().mockRejectedValue(lost());
    const remindHere = vi.fn().mockResolvedValue({ id: "reminder-1", coalesced: false });
    hub({ onSendPost, messagingApi: { channelPostingRules: async () => ({ "space-1": { mode: "members", refusal: null } }), remindHere } });
    fireEvent.click(screen.getByRole("button", { name: /Holdover rest/ }));
    const dialog = within(screen.getByRole("dialog"));
    const box = dialog.getByRole("textbox", { name: "Reply" });
    const send = async (words, writer, count) => {
      fireEvent.change(box, { target: { value: words } });
      fireEvent.submit(box.closest("form"));
      await waitFor(() => expect(writer).toHaveBeenCalledTimes(count));
      await waitFor(() => expect(dialog.getByRole("button", { name: "Reply" })).not.toHaveAttribute("aria-busy", "true"));
    };
    await send("Yes", onSendPost, 1);
    await send("/remind here in 2h bring the overtime binder", remindHere, 1);
    await waitFor(() => expect(box).toHaveValue(""));
    await send("Yes", onSendPost, 2);
    expect(onSendPost.mock.calls[1][4]).toMatch(/^[0-9a-f-]{36}$/);
    expect(onSendPost.mock.calls[1][4]).not.toBe(onSendPost.mock.calls[0][4]);
  });

  // The first post was stored and lost its answer; then its channel closed to
  // the person. The id cannot be read back, so the next try gets another.
  it("gives an id up that was refused", async () => {
    const onSendPost = vi.fn().mockRejectedValueOnce(Object.assign(new Error("taken"), { code: "23505" })).mockRejectedValue(lost());
    hub({ onSendPost });
    fireEvent.click(screen.getByRole("button", { name: /Holdover rest/ }));
    const dialog = within(screen.getByRole("dialog"));
    const box = dialog.getByRole("textbox", { name: "Reply" });
    fireEvent.change(box, { target: { value: "Yes" } });
    for (const count of [1, 2, 3]) {
      fireEvent.submit(box.closest("form"));
      await waitFor(() => expect(onSendPost).toHaveBeenCalledTimes(count));
      await waitFor(() => expect(dialog.getByRole("button", { name: "Reply" })).not.toHaveAttribute("aria-busy", "true"));
    }
    const ids = onSendPost.mock.calls.map((call) => call[4]);
    expect(ids[1]).not.toBe(ids[0]);
    expect(ids[2]).toBe(ids[1]);
  });

  it.each([
    ["New thread", "onCreateThread", "Title", "Create"],
    ["New space", "onCreateSpace", "Name", "Save"],
  ])("sends %s again as the same one, also from the form opened again", async (open, prop, field, submit) => {
    const create = vi.fn().mockRejectedValueOnce(lost()).mockResolvedValue({});
    hub({ [prop]: create });
    const fill = async (count) => {
      fireEvent.click(screen.getByRole("button", { name: open }));
      const dialog = within(await screen.findByRole("dialog", { name: open }));
      fireEvent.change(dialog.getByRole("textbox", { name: field }), { target: { value: `Shift coverage ${prop}` } });
      fireEvent.click(dialog.getByRole("button", { name: submit }));
      await waitFor(() => expect(create).toHaveBeenCalledTimes(count));
      return dialog;
    };
    const failed = await fill(1);
    await failed.findByRole("alert");
    fireEvent.click(failed.getByRole("button", { name: "Close" }));
    const question = screen.queryByRole("button", { name: /^Discard/ });
    if (question) fireEvent.click(question);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await fill(2);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await fill(3);
    const ids = create.mock.calls.map((call) => call[1]);
    // The channel form says that it is sent again; the topic form names the row.
    if (prop === "onCreateSpace") { expect(ids).toEqual([false, true, false]); return; }
    expect(ids[0]).toMatch(/^[0-9a-f-]{36}$/);
    expect(ids[1]).toBe(ids[0]);
    expect(ids[2]).not.toBe(ids[0]);
  });
});
