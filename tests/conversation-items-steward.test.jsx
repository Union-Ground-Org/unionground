import { t } from "../src/lib/i18n.js";
import { agreeToNavigation, agreeToSignOut, allowWorkspaceNavigation } from "../src/lib/navigationGuard.js";
import { KeptDraftsProvider, useKeeper } from "../src/lib/keptDrafts.jsx";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { StewardView } from "../src/views/StewardView.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { endMessageDraftSession, forgetOtherMembersDrafts } from "../src/lib/messageDrafts.js";
const id="339532fb-112d-4453-9af4-86601087b877";
const item={kind:"form",id:"form-a",title:"Shared service request",status:"submitted"};
const message={id,conversation_id:"thread-a",sender_kind:"member",body:"Please review",created_at:"2026-12-10T12:00:00Z"};
afterEach(()=>{window.history.replaceState({},"","/");endMessageDraftSession();});
function setup(lang, { threadId = "thread-a", chapterId = "chapter-a", organizationId = "org-a" } = {}) {
 window.history.replaceState({}, "", `/m/steward?thread=${threadId}`);
 const thread={id:threadId,memberName:threadId === "thread-a" ? "Fictional member" : "Other member",memberInitials:"FM",preview:"Please review",updatedAt:message.created_at,awaitingReply:true};
 const desk={caseload:[],queue:[],threads:[thread],threadsTotal:1,broadcasts:[],formsInbox:[],formTemplateVersions:[],kpis:{openRequests:0,membersCovered:1,awaitingReply:1,broadcasts30d:0}};
 const empty={rows:[],nextCursor:null,total:0};
 const api={loadDesk:vi.fn(async()=>desk),loadRequests:vi.fn(async()=>empty),loadThreads:vi.fn(async()=>({rows:[thread],nextCursor:null,total:1})),loadForms:vi.fn(async()=>empty),loadBroadcasts:vi.fn(async()=>empty),loadThreadMessages:vi.fn(async()=>({messages:[{ ...message, conversation_id: threadId }],earlierCursor:null,total:1})),reply:vi.fn()};
 const named={scopeKey:JSON.stringify(["steward-a", organizationId, chapterId, "steward"]),cards:vi.fn(async()=>({cards:[{messageId:id,item}]})),items:vi.fn(async()=>({items:[item],nextCursor:null})),send:vi.fn().mockRejectedValueOnce(new Error("lost response")).mockResolvedValueOnce({message:{...message,id:"new-reply",sender_kind:"steward"}})};
 const opened=vi.fn();
 const view = <LanguageProvider lang={lang}><StewardView data={{member:{id:"steward-a",initials:"ST", organizationId, chapterId},roles:["steward"],events:[]}} api={api} conversationItemsApi={named} onOpenNamedItem={opened} onNotice={vi.fn()}/></LanguageProvider>;
 return { api, named, view, opened };
}
it.each(["en","es"])("gate 13917: the actual steward thread reads cards and safely shares an item in %s",async(lang)=>{
 const { api, named, view, opened } = setup(lang);
 render(view);
 const open=await screen.findByRole("button",{name:lang==="en"?"Open form":"Abrir formulario"});fireEvent.click(open);expect(opened).toHaveBeenCalledWith(item);
 fireEvent.click(screen.getByRole("button",{name:lang==="en"?"Attach a task or form":"Adjuntar una tarea o formulario"}));
 fireEvent.click(await screen.findByRole("button",{name:/Shared service request/}));
 const input=document.querySelector('.thread-composer textarea[name="message"]');fireEvent.change(input,{target:{value:"Committee member reply with form"}});fireEvent.submit(input.form);
 await waitFor(()=>expect(named.send).toHaveBeenCalledOnce());await waitFor(()=>expect(input).toHaveValue("Committee member reply with form"));
 fireEvent.submit(input.form);await waitFor(()=>expect(named.send).toHaveBeenCalledTimes(2));
 expect(named.send.mock.calls[0][0].operationId).toBe(named.send.mock.calls[1][0].operationId);expect(api.reply).not.toHaveBeenCalled();
 await waitFor(()=>expect(input).toHaveValue(""));expect(named.cards).toHaveBeenCalledWith("private",[id],lang);
 expect(()=>forgetOtherMembersDrafts("next-reader")).not.toThrow();
});

describe.each(["en", "es"])("a Steward's discarded reply (%s)", (lang) => {
  it.each([
    ["conversation", { threadId: "thread-b" }],
    ["chapter", { chapterId: "chapter-b" }],
    ["union", { organizationId: "org-b" }],
  ])("does not send the form in another %s", async (_scope, destination) => {
    const first = setup(lang);
    const { rerender } = render(first.view);
    const attach = lang === "en" ? "Attach a task or form" : "Adjuntar una tarea o formulario";
    fireEvent.click(await screen.findByRole("button", { name: attach }));
    fireEvent.click(await screen.findByRole("button", { name: /Shared service request/ }));
    const remove = () => screen.queryByRole("button", { name: lang === "en" ? "Remove attached item" : "Quitar elemento adjunto" });
    expect(remove()).toBeVisible();

    // Keep the store live; vary just one part of the destination. No discard
    // callback or session reset should be needed to isolate the next reply.
    rerender(null);
    const next = setup(lang, destination);
    next.api.reply.mockResolvedValue({ practice: true });
    rerender(next.view);
    await screen.findByRole("button", { name: attach });
    expect(remove()).toBeNull();
    const input = document.querySelector('.thread-composer textarea[name="message"]');
    fireEvent.change(input, { target: { value: "Plain reply" } });
    await act(async () => { fireEvent.submit(input.form); });
    expect(next.api.reply).toHaveBeenCalledWith(destination.threadId ?? "thread-a", "Plain reply", expect.any(String));
    expect(next.named.send).not.toHaveBeenCalled();
  });

  it("asks before closing an attachment-only reply and leaves no form behind", async () => {
    const { view } = setup(lang);
    const { rerender } = render(view);
    fireEvent.click(await screen.findByRole("button", { name: lang === "en" ? "Attach a task or form" : "Adjuntar una tarea o formulario" }));
    fireEvent.click(await screen.findByRole("button", { name: /Shared service request/ }));
    const remove = () => screen.queryByRole("button", { name: lang === "en" ? "Remove attached item" : "Quitar elemento adjunto" });
    expect(remove()).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: /^(Close|Cerrar)$/ }));
    fireEvent.click(await screen.findByRole("button", { name: t(lang, "casework.workspace.keepEditing") }));
    expect(remove()).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: /^(Close|Cerrar)$/ }));
    fireEvent.click(await screen.findByRole("button", { name: t(lang, "casework.workspace.discardAndClose") }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    rerender(null);
    window.history.replaceState({}, "", "/m/steward?thread=thread-a");
    rerender(view);
    await screen.findByRole("button", { name: lang === "en" ? "Open form" : "Abrir formulario" });
    expect(remove()).toBeNull();
  });

  it.each(["Close", "Escape", "backdrop", "Requests", "another hat", "another campaign", "Sign out"])(
    "%s preserves an unconfirmed send on Cancel and retires it on Discard", async (way) => {
      const { api, named, view } = setup(lang);
      api.reply.mockResolvedValue({ practice: true });
      named.send.mockReset().mockRejectedValueOnce(new Error("lost answer"))
        .mockRejectedValueOnce(new Error("lost answer"))
        .mockResolvedValueOnce({ message: { ...message, id: "new", sender_kind: "steward" } });
      const { rerender } = render(view);
      const attach = async () => {
        fireEvent.click(await screen.findByRole("button", { name: lang === "en" ? "Attach a task or form" : "Adjuntar una tarea o formulario" }));
        fireEvent.click(await screen.findByRole("button", { name: /Shared service request/ }));
      };
      const remove = () => screen.queryByRole("button", { name: lang === "en" ? "Remove attached item" : "Quitar elemento adjunto" });
      const reply = () => document.querySelector('.thread-composer textarea[name="message"]');
      const words = "Committee member reply with form";
      const send = async (input, body) => {
        fireEvent.change(input, { target: { value: body } });
        await act(async () => { fireEvent.submit(input.form); });
        await waitFor(() => expect(input).toHaveAttribute("data-sending", "false"));
      };
      await attach();
      const input = reply();
      await send(input, words);
      const attempted = named.send.mock.calls[0][0];
      expect(attempted).toMatchObject({ item, body: words, operationId: expect.any(String) });
      const leave = async (discard) => {
        const dialog = ["Close", "Escape", "backdrop"].includes(way);
        if (way === "Close") fireEvent.click(screen.getByRole("button", { name: /^(Close|Cerrar)$/ }));
        else if (way === "Escape") fireEvent.keyDown(input, { key: "Escape" });
        else if (way === "backdrop") fireEvent.mouseDown(input.closest(".dialog-backdrop"));
        else act(() => {
          if (way === "Sign out") void agreeToSignOut();
          else void agreeToNavigation("/m/steward/requests", { scopeChange: way !== "Requests", waitsForSaves: way === "another campaign" });
        });
        const action = dialog
          ? (discard ? "casework.workspace.discardAndClose" : "casework.workspace.keepEditing")
          : (discard ? "leave.discard" : "confirmAction.cancel");
        fireEvent.click(await screen.findByRole("button", { name: t(lang, action) }));
      };
      await leave(false);
      expect(input).toHaveValue(words);
      expect(remove()).toBeVisible();
      await send(input, words);
      expect(named.send.mock.calls[1][0]).toEqual(attempted);
      await leave(true);
      await waitFor(() => expect(input).not.toBeInTheDocument());

      // Reopen the same thread with the same session and store, even for
      // sign-out: a session reset must not mask a missed discard.
      rerender(null);
      window.history.replaceState({}, "", "/m/steward?thread=thread-a");
      rerender(view);
      await screen.findByRole("button", { name: lang === "en" ? "Open form" : "Abrir formulario" });
      const next = reply();
      expect(next).toHaveValue("");
      expect(remove()).toBeNull();
      await send(next, "Different reply");
      expect(api.reply).toHaveBeenCalledWith("thread-a", "Different reply", expect.any(String));
      expect(named.send).toHaveBeenCalledTimes(2);
      await attach();
      await send(next, words);
      const again = named.send.mock.calls[2][0];
      expect(again).toEqual({ ...attempted, operationId: expect.any(String) });
      expect(again.operationId).not.toBe(attempted.operationId);
      expect(remove()).toBeNull();
    },
  );
});

function Shell({ lang, scope = "original", children }) {
  const keeper = useKeeper(scope);
  return <LanguageProvider lang={lang}><KeptDraftsProvider keeper={keeper}>{children}</KeptDraftsProvider></LanguageProvider>;
}

describe.each(["en", "es"])("one kept Committee member reply (%s)", (lang) => {
  const words = "Please check this";
  const field = () => document.querySelector('.thread-composer textarea[name="message"]');
  const remove = () => screen.queryByRole("button", { name: lang === "en" ? "Remove attached item" : "Quitar elemento adjunto" });
  const attach = async () => {
    fireEvent.click(await screen.findByRole("button", { name: lang === "en" ? "Attach a task or form" : "Adjuntar una tarea o formulario" }));
    fireEvent.click(await screen.findByRole("button", { name: /Shared service request/ }));
  };
  const submit = async (body = words) => {
    fireEvent.change(field(), { target: { value: body } });
    await act(async () => { fireEvent.submit(field().form); });
  };
  function open() {
    const { view, named, api } = setup(lang);
    const shell = (page, scope) => <Shell lang={lang} scope={scope}>{page}</Shell>;
    const { rerender, unmount } = render(shell(view));
    const away = (scope) => rerender(shell("Elsewhere", scope));
    const back = async (page = view) => {
      if (page === view) window.history.replaceState({}, "", "/m/steward?thread=thread-a");
      rerender(shell(page));
      await waitFor(() => expect(field()).toBeVisible());
    };
    return { away, back, named, api, unmount };
  }

  it.each(["Close", "Escape", "backdrop"])("discards a restored revision only after confirming %s", async (way) => {
    const { away, back, named, api } = open();
    await attach();
    await submit();
    const [attempt] = named.send.mock.calls;
    away();
    await back();
    const leave = async (action) => {
      if (way === "Close") fireEvent.click(screen.getByRole("button", { name: /^(Close|Cerrar)$/ }));
      if (way === "Escape") fireEvent.keyDown(field(), { key: "Escape" });
      if (way === "backdrop") fireEvent.mouseDown(field().closest(".dialog-backdrop"));
      fireEvent.click(await screen.findByRole("button", { name: t(lang, action) }));
    };
    await leave("casework.workspace.keepEditing");
    expect(field()).toHaveValue(words);
    expect(remove()).toBeVisible();
    named.send.mockReset().mockRejectedValueOnce(new TypeError("Failed to fetch"))
      .mockResolvedValueOnce({ message: { ...message, id: "fresh" } });
    await submit();
    expect(named.send.mock.calls[0]).toEqual(attempt);
    await leave("casework.workspace.discardAndClose");
    await waitFor(() => expect(field()).toBeNull());
    away();
    await back();
    expect(field()).toHaveValue("");
    expect(remove()).toBeNull();
    api.reply.mockResolvedValue({ practice: true });
    await submit("A plain reply");
    expect(api.reply).toHaveBeenCalledWith("thread-a", "A plain reply", expect.any(String));
    expect(named.send).toHaveBeenCalledOnce();
    await attach();
    await submit();
    expect(named.send.mock.calls[1][0].operationId).not.toBe(attempt[0].operationId);
  });

  it.each(["before", "after"])("an older receipt arriving %s a newer failure ends neither the reply in the box nor its key", async (when) => {
    const { away, back, named, api } = open();
    const first = Promise.withResolvers();
    const second = Promise.withResolvers();
    const receipt = { message: { ...message, id: "sent", sender_kind: "steward" } };
    named.send.mockReset().mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise).mockResolvedValue(receipt);
    await attach();
    await submit();
    let allowed;
    act(() => { allowed = allowWorkspaceNavigation("/m/cases"); });
    expect(allowed).toBe(false);
    // A forced replacement while the normal menu is held. Until December 30,
    // 2026 the identical words, written again after an edit, had to go under
    // another key. Then the member could get the reply twice: the first answer
    // was still unknown (#16428). They are the same reply, under one key; the
    // older receipt still cannot empty the box or end that key.
    away();
    await back();
    expect(field()).toHaveAttribute("data-sending", "true");
    expect(field().form.querySelector(".conversation-item-card")).toBeVisible();
    await submit();
    expect(named.send).toHaveBeenCalledOnce();
    fireEvent.change(field(), { target: { value: "A new draft" } });
    await submit();
    const [a, b] = named.send.mock.calls;
    expect(b).toEqual(a);
    if (when === "before") await act(async () => first.resolve(receipt));
    await act(async () => second.reject(new TypeError("Failed to fetch")));
    if (when === "after") await act(async () => first.resolve(receipt));
    expect(field()).toHaveValue(words);
    expect(remove()).toBeVisible();
    await submit();
    expect(named.send.mock.calls[2]).toEqual(b);
    expect(api.reply).not.toHaveBeenCalled();
    expect(field()).toHaveValue("");
    expect(remove()).toBeNull();
  });

  it("keeps a newer edit when its own window receives an old answer", async () => {
    const { named } = open();
    const pending = Promise.withResolvers();
    named.send.mockReset().mockReturnValueOnce(pending.promise);
    await attach();
    await submit();
    fireEvent.change(field(), { target: { value: "New words" } });
    await act(async () => pending.resolve({ message: { ...message, id: "sent" } }));
    expect(field()).toHaveValue("New words");
    expect(remove()).toBeVisible();
  });

  it.each(["hat", "chapter", "union", "sign out", "reload", "conversation"])("isolates a change of %s", async (change) => {
    const { away, back, named, unmount } = open();
    await attach();
    await submit();
    const [attempt] = named.send.mock.calls;
    away();
    expect(window.dispatchEvent(new Event("beforeunload", { cancelable: true }))).toBe(false);
    if (change === "conversation") {
      const other = setup(lang, { threadId: "thread-b" });
      await back(other.view);
      expect(field()).toHaveValue("");
      expect(remove()).toBeNull();
      await attach();
      await submit();
      expect(other.named.send.mock.calls[0][0].operationId).not.toBe(attempt[0].operationId);
      away();
      await back();
      expect(field()).toHaveValue(words);
      expect(remove()).toBeVisible();
      await submit();
      expect(named.send.mock.calls[1]).toEqual(attempt);
      return;
    }
    if (change === "reload") {
      unmount();
      window.history.replaceState({}, "", "/m/steward?thread=thread-a");
      const fresh = setup(lang);
      render(<Shell lang={lang}>{fresh.view}</Shell>);
      await waitFor(() => expect(field()).toHaveValue(""));
      expect(remove()).toBeNull();
      await attach();
      await submit();
      expect(fresh.named.send.mock.calls[0][0].operationId).not.toBe(attempt[0].operationId);
      return;
    } else {
      const ask = async (confirm) => {
        let result;
        act(() => { result = change === "sign out" ? agreeToSignOut()
          : agreeToNavigation("/m/messages", { scopeChange: true, waitsForSaves: change === "chapter" }); });
        expect(screen.getAllByRole("dialog")).toHaveLength(1);
        fireEvent.click(screen.getByRole("button", { name: t(lang, confirm ? "leave.discard" : "confirmAction.cancel") }));
        expect(await result).toBe(confirm);
      };
      await ask(false);
      await back();
      expect(field()).toHaveValue(words);
      expect(remove()).toBeVisible();
      named.send.mockReset().mockRejectedValueOnce(new TypeError("Failed to fetch"))
        .mockResolvedValueOnce({ message: { ...message, id: "reattached" } });
      await submit();
      expect(named.send.mock.calls[0]).toEqual(attempt);
      away();
      await ask(true);
      away(change);
      await back();
    }
    expect(field()).toHaveValue("");
    expect(remove()).toBeNull();
    expect(window.dispatchEvent(new Event("beforeunload", { cancelable: true }))).toBe(true);
    await attach();
    await submit();
    expect(named.send.mock.calls[1][0].operationId).not.toBe(attempt[0].operationId);
    expect(field()).toHaveValue("");
  });
});
