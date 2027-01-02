// A reply in a chapter topic outlives its dialog, as a reply in Messages does:
// its words, the key of a send without an answer, and what became of that send.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { KeptDraftsProvider, useKeeper } from "../src/lib/keptDrafts.jsx";
import { ProductHubView } from "../src/views/ProductHubView.jsx";

const lost = () => new TypeError("Failed to fetch");
const refused = () => Object.assign(new Error("new row violates row-level security policy"), { code: "42501" });
const topic = (id, title) => ({ id, space_id: "space-1", title, kind: "topic", status: "open", posts: [] });
const dataFor = (memberId) => ({
  member: { id: memberId, initials: "MA", fullName: "Member A" }, roles: ["member"], conversations: [], broadcasts: [],
  product: { spaces: [{ id: "space-1", name: "Night shift", description: "", visibility: "chapter", status: "active", threads: [topic("thread-1", "Holdover rest"), topic("thread-2", "Parking")] }], documents: [], records: [], intake: [], handshakes: [], governance: [], partnerOrgs: [] },
});
// App's keeper: one for each signed-in person and session.
function Page({ onSendPost, memberId, onNotice, messagingApi }) {
  return <KeptDraftsProvider keeper={useKeeper(memberId)} onNotice={onNotice}><ProductHubView data={dataFor(memberId)} onSendPost={onSendPost} messagingApi={messagingApi} /></KeptDraftsProvider>;
}
const hub = (onSendPost, { lang = "en", memberId = "user-1", onNotice = undefined, messagingApi = undefined } = {}) => <LanguageProvider lang={lang}><Page onSendPost={onSendPost} memberId={memberId} onNotice={onNotice} messagingApi={messagingApi} /></LanguageProvider>;
const dialog = () => within(screen.getByRole("dialog"));
const box = () => dialog().getByRole("textbox", { name: /^(Reply|Responder)$/ });
const open = (title = "Holdover rest") => fireEvent.click(screen.getByRole("button", { name: new RegExp(title) }));
const leave = async () => {
  fireEvent.click(dialog().getByRole("button", { name: /^(Close|Cerrar)$/ }));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
};
const type = (value) => fireEvent.change(box(), { target: { value } });
const send = () => fireEvent.submit(box().closest("form"));
// A send whose answer the test gives.
const slow = () => {
  const answers = [];
  const onSendPost = vi.fn((_thread, body, _mentions, _spanish, id) => new Promise((resolve, reject) => {
    answers.push({ store: () => act(async () => resolve({ id, body, author_id: "user-1", created_at: "2026-12-31T13:00:00Z" })), fail: (error) => act(async () => reject(error)) });
  }));
  return { onSendPost, answers };
};

afterEach(() => { cleanup(); window.localStorage.clear(); });

describe("a topic that stays open", () => {
  it("keeps the words after a lost answer and says so", async () => {
    const { onSendPost, answers } = slow();
    render(hub(onSendPost));
    open();
    type("See you at six");
    send();
    expect(box()).toHaveValue("See you at six");
    await answers[0].fail(lost());
    expect(box()).toHaveValue("See you at six");
    expect(dialog().getByRole("alert")).toBeVisible();
  });
});

describe("a topic left in between", () => {
  it("brings unsent words back", async () => {
    render(hub(vi.fn()));
    open();
    type("Half a reply");
    await leave();
    open();
    expect(box()).toHaveValue("Half a reply");
  });

  it.each([
    ["en", "You can send it again. If it already arrived, it is not sent twice."],
    ["es", "Puedes enviarlo de nuevo. Si ya llegó, no se envía dos veces."],
  ])("brings a reply without an answer back in %s, and sends it again under its first key", async (lang, line) => {
    const { onSendPost, answers } = slow();
    render(hub(onSendPost, { lang }));
    open();
    type("See you at six");
    send();
    await leave();
    await answers[0].fail(lost());
    open();
    expect(box()).toHaveValue("See you at six");
    const alert = dialog().getByRole("alert");
    expect(alert).toHaveTextContent(line);
    fireEvent.click(within(alert).getByRole("button", { name: /^(Send again|Enviar de nuevo)$/ }));
    await waitFor(() => expect(onSendPost).toHaveBeenCalledTimes(2));
    expect(onSendPost.mock.calls[1][4]).toBe(onSendPost.mock.calls[0][4]);
    await answers[1].store();
    expect(box()).toHaveValue("");
  });

  it("brings a refused reply back and says that it was not sent", async () => {
    const { onSendPost, answers } = slow();
    render(hub(onSendPost));
    open();
    type("See you at six");
    send();
    await leave();
    await answers[0].fail(refused());
    open();
    expect(box()).toHaveValue("See you at six");
    expect(dialog().getByRole("alert")).toHaveTextContent("Not sent.");
  });

  it("keeps the words of a refusal that closes the topic", async () => {
    const { onSendPost, answers } = slow();
    render(hub(onSendPost));
    open();
    type("See you at six");
    send();
    await answers[0].fail(refused());
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    open();
    expect(box()).toHaveValue("See you at six");
    expect(dialog().getByRole("alert")).toHaveTextContent("Not sent.");
  });

  it("sends a reply once while it is on its way, and empties the box when it has arrived", async () => {
    const { onSendPost, answers } = slow();
    render(hub(onSendPost));
    open();
    type("See you at six");
    send();
    await leave();
    open();
    expect(box()).toHaveValue("See you at six");
    send();
    expect(onSendPost).toHaveBeenCalledTimes(1);
    await answers[0].store();
    expect(box()).toHaveValue("");
    expect(dialog().getAllByText("See you at six")).toHaveLength(1);
    type("See you at six");
    send();
    await waitFor(() => expect(onSendPost).toHaveBeenCalledTimes(2));
    expect(onSendPost.mock.calls[1][4]).not.toBe(onSendPost.mock.calls[0][4]);
  });

  it("shows the lost answer in the topic that was opened again before it came, once", async () => {
    const { onSendPost, answers } = slow();
    const onNotice = vi.fn();
    render(hub(onSendPost, { onNotice }));
    open();
    type("See you at six");
    send();
    await leave();
    open();
    await answers[0].fail(lost());
    expect(await dialog().findByRole("alert")).toHaveTextContent("it is not sent twice");
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 10)); });
    expect(onNotice).not.toHaveBeenCalled();
  });

  it("is empty after a reply that arrived meanwhile, and says so once", async () => {
    const { onSendPost, answers } = slow();
    const onNotice = vi.fn();
    render(hub(onSendPost, { onNotice }));
    open();
    type("See you at six");
    send();
    await leave();
    await answers[0].store();
    open();
    expect(box()).toHaveValue("");
    expect(onNotice).toHaveBeenCalledTimes(1);
    expect(onNotice.mock.calls[0][0]).toBe("Reply posted");
  });

  it("keeps words written after the send, without the one that arrived", async () => {
    const { onSendPost, answers } = slow();
    render(hub(onSendPost));
    open();
    type("See you at six");
    send();
    type("Bring the rota");
    await leave();
    await answers[0].store();
    open();
    expect(box()).toHaveValue("Bring the rota");
    expect(dialog().queryByRole("alert")).toBeNull();
  });

  it("brings the Spanish version back with its reply, as the same post", async () => {
    const { onSendPost, answers } = slow();
    render(hub(onSendPost));
    open();
    type("See you at six");
    fireEvent.click(dialog().getByRole("button", { name: /Spanish/ }));
    fireEvent.change(document.querySelector('textarea[name="bodyEs"]'), { target: { value: "Nos vemos a las seis" } });
    send();
    await leave();
    await answers[0].fail(lost());
    open();
    expect(document.querySelector('textarea[name="bodyEs"]')).toHaveValue("Nos vemos a las seis");
    fireEvent.click(dialog().getByRole("button", { name: "Send again" }));
    await waitFor(() => expect(onSendPost).toHaveBeenCalledTimes(2));
    expect(onSendPost.mock.calls[1]).toEqual(onSendPost.mock.calls[0]);
  });

  it("stays in its own topic", async () => {
    render(hub(vi.fn()));
    open();
    type("Half a reply");
    await leave();
    open("Parking");
    expect(box()).toHaveValue("");
    await leave();
    open();
    expect(box()).toHaveValue("Half a reply");
  });

  it("is gone for the next person on the same computer, also when the answer comes late", async () => {
    const { onSendPost, answers } = slow();
    const view = render(hub(onSendPost));
    open();
    type("See you at six");
    send();
    await leave();
    view.rerender(hub(onSendPost, { memberId: "user-2" }));
    await act(async () => {});
    await answers[0].fail(lost());
    open();
    expect(box()).toHaveValue("");
    expect(dialog().queryByRole("alert")).toBeNull();
  });

  it("is dropped by Discard, which starts a new reply", async () => {
    const { onSendPost, answers } = slow();
    render(hub(onSendPost));
    open();
    type("See you at six");
    send();
    await leave();
    await answers[0].fail(lost());
    open();
    fireEvent.click(dialog().getByRole("button", { name: "Discard text" }));
    expect(box()).toHaveValue("");
    expect(box()).toHaveFocus();
    expect(dialog().queryByRole("alert")).toBeNull();
    await leave();
    open();
    expect(box()).toHaveValue("");
    type("See you at six");
    send();
    await waitFor(() => expect(onSendPost).toHaveBeenCalledTimes(2));
    expect(onSendPost.mock.calls[1][4]).not.toBe(onSendPost.mock.calls[0][4]);
  });

  it("repeats a channel reminder without an answer at its first time", async () => {
    const remindHere = vi.fn().mockRejectedValueOnce(lost()).mockResolvedValue({ id: "reminder-1" });
    const messagingApi = { channelPostingRules: async () => ({ "space-1": { mode: "members", refusal: null } }), remindHere };
    render(hub(vi.fn(), { messagingApi }));
    open();
    type("/remind here in 2h bring the overtime binder");
    await waitFor(() => { send(); expect(remindHere).toHaveBeenCalledTimes(1); });
    await dialog().findByText(/could not confirm|couldn’t confirm|couldn't confirm/);
    await leave();
    open();
    expect(box()).toHaveValue("/remind here in 2h bring the overtime binder");
    expect(dialog().getByText(/could not confirm|couldn’t confirm|couldn't confirm/)).toBeVisible();
    await waitFor(() => { send(); expect(remindHere).toHaveBeenCalledTimes(2); });
    expect(remindHere.mock.calls[1]).toEqual(remindHere.mock.calls[0]);
  });
});
