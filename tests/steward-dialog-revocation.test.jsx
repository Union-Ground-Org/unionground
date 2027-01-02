import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { StewardView } from "../src/views/StewardView.jsx";
import { WorkspacePages } from "../src/components/WorkspacePages.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { t as translate } from "../src/lib/i18n.js";

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..");

function makeDesk(overrides = {}) {
  return {
    caseload: [],
    caseloadUnavailable: false,
    caseloadTruncated: false,
    caseUpdatesUnavailable: false,
    queue: [
      { id: "req-1", memberName: "Renata Cole", memberInitials: "RC", lessonLabel: "Weingarten", status: "requested", createdAt: "2026-07-20T14:00:00Z" },
      { id: "req-2", memberName: "Devon Pratt", memberInitials: "DP", lessonLabel: "", status: "acknowledged", createdAt: "2026-07-18T14:00:00Z" },
    ],
    queueCursor: null,
    queueTotal: 2,
    threads: [
      {
        id: "conv-1",
        memberName: "Renata Cole",
        memberInitials: "RC",
        preview: "They mandated me again last night.",
        updatedAt: "2026-07-21T09:00:00Z",
        awaitingReply: true,
        messages: [{ id: "m-1", sender_kind: "member", sender_name: "Renata Cole", body: "They mandated me again last night.", created_at: "2026-07-21T09:00:00Z" }],
      },
      {
        id: "conv-2",
        memberName: "Devon Pratt",
        memberInitials: "DP",
        preview: "Quick schedule question.",
        updatedAt: "2026-07-20T09:00:00Z",
        awaitingReply: false,
        messages: [{ id: "m-2", sender_kind: "member", sender_name: "Devon Pratt", body: "Quick schedule question.", created_at: "2026-07-20T09:00:00Z" }],
      },
    ],
    threadsCursor: null,
    threadsTotal: 2,
    broadcasts: [
      { id: "bc-1", title: "Campaign update #12", body: "Meeting moved to Tuesday.", publishedAt: "2026-07-19T17:00:00Z", retracted: false, readCount: 3 },
    ],
    broadcastsCursor: null,
    broadcastsTotal: 1,
    formsInbox: [
      {
        id: "form-1",
        userId: "member-1",
        memberInitials: "JM",
        memberName: "Jordan Mills",
        templateKey: "grievance",
        status: "submitted",
        submittedAt: "2026-07-21T16:40:00Z",
        answers: {
          summary: "Mandated overtime without notice",
          incident_date: "2026-07-18",
          narrative: "Third mandate this month.",
          remedy: "Follow the notice window",
          witnesses: "A. Reyes",
        },
        cosigners: [{ id: "co-1", name: "Taylor Brooks" }],
      },
      {
        id: "form-2",
        userId: "member-2",
        memberInitials: "AR",
        memberName: "Ava Ramos",
        templateKey: "alt_work",
        status: "in_review",
        submittedAt: "2026-07-20T13:05:00Z",
        answers: { requested: "Telework Tuesdays", reason: "Medical appointments" },
      },
    ],
    formsCursor: null,
    formsTotal: 2,
    formTemplateVersions: [],
    kpis: { openRequests: 2, membersCovered: 38, awaitingReply: 1, broadcasts30d: 1 },
    ...overrides,
  };
}

function makeApi(readDesk = () => makeDesk(), overrides = {}) {
  return {
    loadDesk: vi.fn(async () => structuredClone(readDesk())),
    triage: vi.fn().mockResolvedValue({}),
    reply: vi.fn().mockResolvedValue({}),
    schedule: vi.fn().mockResolvedValue({ id: "sched-1" }),
    sendResource: vi.fn().mockResolvedValue({ messageId: "res-1" }),
    createContactNote: vi.fn().mockResolvedValue({ id: "note-1" }),
    listContactNotes: vi.fn().mockResolvedValue([]),
    listScheduled: vi.fn().mockResolvedValue([]),
    toggleReaction: vi.fn().mockResolvedValue({ reacted: true }),
    toggleSaved: vi.fn().mockResolvedValue({ saved: true }),
    remind: vi.fn().mockResolvedValue({ id: "rem-1" }),
    publish: vi.fn().mockResolvedValue({}),
    retract: vi.fn().mockResolvedValue({}),
    startFormReview: vi.fn().mockResolvedValue({}),
    approveForm: vi.fn().mockResolvedValue({}),
    returnForm: vi.fn().mockResolvedValue({}),
    approveAndOpenCase: vi.fn().mockResolvedValue({}),
    formFilingStatus: vi.fn().mockResolvedValue({ filerSigned: true, attachments: [] }),
    scan: vi.fn().mockResolvedValue({}),
    loadRequests: vi.fn().mockResolvedValue({ rows: [], nextCursor: null, total: 0 }),
    loadThreads: vi.fn().mockResolvedValue({ rows: [], nextCursor: null, total: 0 }),
    loadForms: vi.fn().mockResolvedValue({ rows: [], nextCursor: null, total: 0 }),
    loadBroadcasts: vi.fn().mockResolvedValue({ rows: [], nextCursor: null, total: 0 }),
    loadThreadMessages: vi.fn(async (id) => {
      const row = readDesk().threads.find((item) => item.id === id);
      const messages = row?.messages || [];
      return { messages, earlierCursor: null, total: messages.length };
    }),
    ...overrides,
  };
}

function makeData(memberOverrides = {}) {
  return {
    member: {
      id: "steward-1",
      organizationId: "org-1",
      chapterId: "chapter-a",
      chapterName: "Chapter A",
      initials: "SO",
      ...memberOverrides,
    },
    roles: ["steward"],
    events: [],
    product: { documents: [{ id: "doc-1", title: "Chapter guide", status: "published", visibility: "chapter" }] },
  };
}

describe("BUG-UNIONGROUND-STEWARD-DIALOGS-KEEP-REVOKED-ROWS-AFTER-RELOAD-20261216", () => {
  it.each(["en", "es"])("closes the open request dialog and confirmClose when a fresh default-seed reload omits the row (%s)", async (lang) => {
    const t = (key) => translate(lang, key);
    let currentDesk = makeDesk();
    const api = makeApi(() => currentDesk);
    const onNotice = vi.fn();
    const view = render(
      <LanguageProvider lang={lang}>
        <StewardView data={makeData()} api={api} onNotice={onNotice} />
      </LanguageProvider>,
    );

    fireEvent.click(await screen.findByRole("button", { name: "Renata Cole" }));
    const dialog = await screen.findByRole("dialog", { name: "Renata Cole" });
    expect(within(dialog).getByRole("button", { name: t("steward.acknowledge") })).toBeInTheDocument();

    // Also open the Close confirmation dialog to verify confirmClose drops on omission.
    fireEvent.click(within(dialog).getByRole("button", { name: t("steward.closeRequest") }));
    expect(await screen.findByTestId("confirm-action")).toBeInTheDocument();

    // Revoke access to Renata Cole's request and trigger a fresh desk reload via a new api wrapper.
    currentDesk = makeDesk({
      queue: [makeDesk().queue[1]],
      queueTotal: 1,
    });
    const nextApi = { ...api };
    view.rerender(
      <LanguageProvider lang={lang}>
        <StewardView data={makeData()} api={nextApi} onNotice={onNotice} />
      </LanguageProvider>,
    );

    await waitFor(() => expect(api.loadDesk).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Renata Cole" })).toBeNull());
    expect(screen.queryByTestId("confirm-action")).toBeNull();
    expect(onNotice).toHaveBeenCalledWith(t("steward.dialogAccessUnavailable"));
  });

  it.each(["en", "es"])("closes the open form review dialog when a fresh default-seed reload omits the row (%s)", async (lang) => {
    const t = (key) => translate(lang, key);
    let currentDesk = makeDesk();
    const api = makeApi(() => currentDesk);
    const onNotice = vi.fn();
    const view = render(
      <LanguageProvider lang={lang}>
        <StewardView data={makeData()} api={api} onNotice={onNotice} />
      </LanguageProvider>,
    );

    fireEvent.click(await screen.findByRole("button", { name: /Jordan Mills/ }));
    const dialog = await screen.findByRole("dialog", { name: /Jordan Mills/ });
    const noteBox = within(dialog).getByPlaceholderText(t("steward.notePlaceholder"));
    fireEvent.change(noteBox, { target: { value: "Review note draft" } });
    expect(within(dialog).getByText("Mandated overtime without notice")).toBeInTheDocument();

    currentDesk = makeDesk({
      formsInbox: [makeDesk().formsInbox[1]],
      formsTotal: 1,
    });
    view.rerender(
      <LanguageProvider lang={lang}>
        <StewardView data={makeData()} api={{ ...api }} onNotice={onNotice} />
      </LanguageProvider>,
    );

    await waitFor(() => expect(api.loadDesk).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: /Jordan Mills/ })).toBeNull());
    expect(screen.queryByText("Mandated overtime without notice")).toBeNull();
    expect(onNotice).toHaveBeenCalledWith(t("steward.dialogAccessUnavailable"));
  });

  it.each(["en", "es"])("closes the open thread dialog when a fresh default-seed reload omits the row (%s)", async (lang) => {
    const t = (key) => translate(lang, key);
    let currentDesk = makeDesk();
    const api = makeApi(() => currentDesk);
    const onNotice = vi.fn();
    const view = render(
      <LanguageProvider lang={lang}>
        <StewardView data={makeData()} api={api} onNotice={onNotice} />
      </LanguageProvider>,
    );

    fireEvent.click(await screen.findByText("They mandated me again last night."));
    const dialog = await screen.findByRole("dialog", { name: "Renata Cole" });
    expect(await within(dialog).findByText("They mandated me again last night.")).toBeInTheDocument();
    fireEvent.change(within(dialog).getByPlaceholderText(t("steward.threadPlaceholder")), { target: { value: "Reply draft" } });

    currentDesk = makeDesk({
      threads: [makeDesk().threads[1]],
      threadsTotal: 1,
    });
    view.rerender(
      <LanguageProvider lang={lang}>
        <StewardView data={makeData()} api={{ ...api }} onNotice={onNotice} />
      </LanguageProvider>,
    );

    await waitFor(() => expect(api.loadDesk).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Renata Cole" })).toBeNull());
    expect(onNotice).toHaveBeenCalledWith(t("steward.dialogAccessUnavailable"));
  });

  it.each(["22023", "42501"])("closes the open request dialog on %s write refusal and drops the cached ref", async (code) => {
    const api = makeApi();
    api.triage.mockRejectedValueOnce({ code, message: "not allowed" });
    const onNotice = vi.fn();
    render(
      <LanguageProvider lang="en">
        <StewardView data={makeData()} api={api} onNotice={onNotice} />
      </LanguageProvider>,
    );

    fireEvent.click(await screen.findByRole("button", { name: "Renata Cole" }));
    const dialog = await screen.findByRole("dialog", { name: "Renata Cole" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Acknowledge" }));

    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Renata Cole" })).toBeNull());
    expect(onNotice).toHaveBeenCalledWith(
      translate("en", code === "42501" ? "rpcError.notPermitted" : "steward.dialogAccessUnavailable"),
    );
  });

  it.each(["22023", "42501"])("closes the open form review dialog on %s write refusal and drops the cached ref", async (code) => {
    const api = makeApi();
    api.approveForm.mockRejectedValueOnce({ code, message: "form outside scope" });
    const onNotice = vi.fn();
    render(
      <LanguageProvider lang="en">
        <StewardView data={makeData()} api={api} onNotice={onNotice} />
      </LanguageProvider>,
    );

    fireEvent.click(await screen.findByRole("button", { name: /Jordan Mills/ }));
    const dialog = await screen.findByRole("dialog", { name: /Jordan Mills/ });
    const approve = within(dialog).getByRole("button", { name: "Approve" });
    await waitFor(() => expect(approve).toBeEnabled());
    fireEvent.click(approve);

    await waitFor(() => expect(screen.queryByRole("dialog", { name: /Jordan Mills/ })).toBeNull());
    expect(onNotice).toHaveBeenCalledWith(
      translate("en", code === "42501" ? "rpcError.notPermitted" : "steward.dialogAccessUnavailable"),
    );
  });

  // #15014: a refused reply keeps the dialog open with the typed reply and the
  // refusal beside it (the visible-control honesty contract); the history the
  // steward can no longer read leaves the dialog, and no Retry is offered.
  // A 42501 keeps Main's wording; a lost-access 22023, whose Main line said the
  // item "was closed", shows the refused-send line until owner question Q48.
  it.each(["22023", "42501"])("keeps the dialog and the typed reply on a %s reply refusal", async (code) => {
    const api = makeApi();
    api.reply.mockRejectedValueOnce({ code, message: "conversation outside scope" });
    const onNotice = vi.fn();
    render(
      <LanguageProvider lang="en">
        <StewardView data={makeData()} api={api} onNotice={onNotice} />
      </LanguageProvider>,
    );

    fireEvent.click(await screen.findByText("They mandated me again last night."));
    const dialog = await screen.findByRole("dialog", { name: "Renata Cole" });
    fireEvent.change(within(dialog).getByPlaceholderText("Reply as Committee…"), { target: { value: "Checking in" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Send reply" }));

    const alert = await within(dialog).findByRole("alert");
    expect(alert).toHaveTextContent(translate("en", code === "42501" ? "rpcError.notPermitted" : "inbox.notSent"));
    expect(within(alert).queryByRole("button")).toBeNull();
    expect(screen.getByRole("dialog", { name: "Renata Cole" })).toBe(dialog);
    expect(within(dialog).getByDisplayValue("Checking in")).toBeInTheDocument();
    expect(within(dialog).queryByText("They mandated me again last night.")).toBeNull();
    expect(onNotice).not.toHaveBeenCalledWith(translate("en", "steward.dialogAccessUnavailable"));
    expect(api.reply).toHaveBeenCalledTimes(1);
  });

  // #14837: on a thread addressed to another steward, a steward who can no
  // longer read it (steward reading is assigned-only unless the chapter's
  // Admin opens it) keeps the reply typed beside the reason and who can open
  // reading, and the thread's history leaves the dialog.
  it.each(["en", "es"])("keeps the typed reply and says who can open steward reading when a reply to another steward's thread is refused (%s)", async (lang) => {
    const api = makeApi();
    api.reply.mockRejectedValueOnce({ code: "22023", message: "conversation not found", details: "steward_reading_closed" });
    const onNotice = vi.fn();
    render(
      <LanguageProvider lang={lang}>
        <StewardView data={makeData()} api={api} onNotice={onNotice} />
      </LanguageProvider>,
    );

    fireEvent.click(await screen.findByText("They mandated me again last night."));
    const dialog = await screen.findByRole("dialog", { name: "Renata Cole" });
    fireEvent.change(within(dialog).getByPlaceholderText(translate(lang, "steward.threadPlaceholder")), { target: { value: "Checking in on the overtime" } });
    fireEvent.click(within(dialog).getByRole("button", { name: translate(lang, "steward.threadSend") }));

    const alert = await within(dialog).findByRole("alert");
    expect(alert).toHaveTextContent(translate(lang, "steward.replyNotAvailable"));
    expect(alert).toHaveTextContent(lang === "en" ? "campaign’s Admin" : "Administrador/a de tu campaña");
    expect(screen.getByRole("dialog", { name: "Renata Cole" })).toBe(dialog);
    expect(within(dialog).getByDisplayValue("Checking in on the overtime")).toBeInTheDocument();
    expect(within(dialog).queryByText("They mandated me again last night.")).toBeNull();
    expect(onNotice).not.toHaveBeenCalledWith(translate(lang, "steward.dialogAccessUnavailable"));
  });

  // The same answer without the steward-reading detail is lost coverage (the
  // steward no longer covers the member). Since #15014 it keeps the dialog and
  // the typed reply too, without naming steward reading.
  it.each([["no detail (lost coverage)", null], ["another detail", "no_steward_assigned_elsewhere"]])("keeps the dialog and the typed reply on a 'conversation not found' reply refusal with %s", async (_label, details) => {
    const api = makeApi();
    api.reply.mockRejectedValueOnce({ code: "22023", message: "conversation not found", details });
    const onNotice = vi.fn();
    render(
      <LanguageProvider lang="en">
        <StewardView data={makeData()} api={api} onNotice={onNotice} />
      </LanguageProvider>,
    );

    fireEvent.click(await screen.findByText("They mandated me again last night."));
    const dialog = await screen.findByRole("dialog", { name: "Renata Cole" });
    fireEvent.change(within(dialog).getByPlaceholderText(translate("en", "steward.threadPlaceholder")), { target: { value: "Checking in" } });
    fireEvent.click(within(dialog).getByRole("button", { name: translate("en", "steward.threadSend") }));

    const alert = await within(dialog).findByRole("alert");
    expect(alert).toHaveTextContent(translate("en", "inbox.notSent"));
    expect(alert).not.toHaveTextContent(translate("en", "steward.replyNotAvailable"));
    expect(screen.getByRole("dialog", { name: "Renata Cole" })).toBe(dialog);
    expect(within(dialog).getByDisplayValue("Checking in")).toBeInTheDocument();
    expect(within(dialog).queryByText("They mandated me again last night.")).toBeNull();
    expect(onNotice).not.toHaveBeenCalledWith(translate("en", "steward.dialogAccessUnavailable"));
  });

  // #15026: a refused reply leaves only the typed reply and the refusal line;
  // the linked message and the scheduled rows leave with the history.
  it.each([["lost coverage", undefined], ["committee member reading", "steward_reading_closed"]])("clears the linked message and scheduled rows after a %s refusal", async (_label, details) => {
    const api = makeApi();
    api.loadSourceLanding = vi.fn().mockResolvedValue({ message: { id: "m-linked", sender_kind: "member", sender_name: "Renata Cole", body: "An older linked message", created_at: "2026-07-01T09:00:00Z" } });
    api.listScheduled = vi.fn().mockResolvedValue([{ id: "s-1", body: "A reply scheduled for later", scheduled_for: "2027-07-21T10:00:00Z" }]);
    api.reply.mockRejectedValueOnce({ code: "22023", message: "conversation not found", ...(details ? { details } : {}) });
    const before = window.location.href;
    window.history.replaceState(null, "", "/?thread=conv-1&message=m-linked");
    try {
      render(
        <LanguageProvider lang="en">
          <StewardView data={makeData()} api={api} onNotice={vi.fn()} />
        </LanguageProvider>,
      );
      const dialog = await screen.findByRole("dialog", { name: "Renata Cole" });
      expect(await within(dialog).findByText("An older linked message")).toBeInTheDocument();
      expect(await within(dialog).findByText(/A reply scheduled for later/)).toBeInTheDocument();
      fireEvent.change(within(dialog).getByPlaceholderText(translate("en", "steward.threadPlaceholder")), { target: { value: "Checking in" } });
      fireEvent.click(within(dialog).getByRole("button", { name: translate("en", "steward.threadSend") }));

      await within(dialog).findByRole("alert");
      expect(within(dialog).queryByText("An older linked message")).toBeNull();
      expect(within(dialog).queryByText(/A reply scheduled for later/)).toBeNull();
      expect(within(dialog).queryByText("They mandated me again last night.")).toBeNull();
      expect(within(dialog).getByDisplayValue("Checking in")).toBeInTheDocument();
      expect(api.reply).toHaveBeenCalledTimes(1);
    } finally {
      window.history.replaceState(null, "", before);
    }
  });

  it("keeps a lost-coverage refused reply in Spanish too (#15014)", async () => {
    const api = makeApi();
    api.reply.mockRejectedValueOnce({ code: "22023", message: "conversation not found" });
    render(
      <LanguageProvider lang="es">
        <StewardView data={makeData({ id: "steward-self" })} api={api} onNotice={vi.fn()} />
      </LanguageProvider>,
    );

    fireEvent.click(await screen.findByText("They mandated me again last night."));
    const dialog = await screen.findByRole("dialog", { name: "Renata Cole" });
    fireEvent.change(within(dialog).getByPlaceholderText(translate("es", "steward.threadPlaceholder")), { target: { value: "Sigo con lo de las horas extra" } });
    fireEvent.click(within(dialog).getByRole("button", { name: translate("es", "steward.threadSend") }));

    expect(await within(dialog).findByRole("alert")).toHaveTextContent(translate("es", "inbox.notSent"));
    expect(within(dialog).getByDisplayValue("Sigo con lo de las horas extra")).toBeInTheDocument();
  });

  // #15027: a refused contact note keeps the dialog and the typed note, with the
  // refusal beside it and no Try again; Main's wording is kept where true.
  it.each(["22023", "42501"])("keeps the dialog and the typed note on a %s contact-note refusal", async (code) => {
    const api = makeApi();
    api.createContactNote.mockRejectedValueOnce({ code, message: "note outside scope" });
    api.listScheduled = vi.fn().mockResolvedValue([{ id: "s-note", body: "A reply scheduled before the note", scheduled_for: "2027-07-21T10:00:00Z" }]);
    const onNotice = vi.fn();
    render(
      <LanguageProvider lang="en">
        <StewardView data={makeData()} api={api} onNotice={onNotice} />
      </LanguageProvider>,
    );

    fireEvent.click(await screen.findByText("They mandated me again last night."));
    const dialog = await screen.findByRole("dialog", { name: "Renata Cole" });
    fireEvent.change(within(dialog).getByPlaceholderText(translate("en", "steward.contactNotePlaceholder")), { target: { value: "Private note" } });
    fireEvent.click(within(dialog).getByRole("button", { name: translate("en", "steward.contactNoteSave") }));

    const alert = await within(dialog).findByText(translate("en", code === "42501" ? "rpcError.notPermitted" : "steward.contactNoteNotSaved"));
    expect(within(alert).queryByRole("button")).toBeNull();
    expect(screen.getByRole("dialog", { name: "Renata Cole" })).toBe(dialog);
    expect(within(dialog).getByDisplayValue("Private note")).toBeInTheDocument();
    // The notes still exist; the steward just may not read them, so the empty line is not said.
    expect(within(dialog).queryByText(translate("en", "steward.contactNotesEmpty"))).toBeNull();
    // The thread's rows the steward may no longer read leave the dialog too (#15026).
    expect(within(dialog).queryByText("They mandated me again last night.")).toBeNull();
    expect(within(dialog).queryByText(/A reply scheduled before the note/)).toBeNull();
    expect(onNotice).not.toHaveBeenCalledWith(translate("en", "steward.dialogAccessUnavailable"));
    expect(api.createContactNote).toHaveBeenCalledTimes(1);
  });

  it("keeps open request, form review, and thread dialogs and typed text intact on a routine reload that still contains the row", async () => {
    let currentDesk = makeDesk();
    const api = makeApi(() => currentDesk);
    const onNotice = vi.fn();
    const view = render(
      <LanguageProvider lang="en">
        <StewardView data={makeData()} api={api} onNotice={onNotice} />
      </LanguageProvider>,
    );

    // 1. Form review dialog keeps typed review note across routine reload.
    fireEvent.click(await screen.findByRole("button", { name: /Jordan Mills/ }));
    const formDialog = await screen.findByRole("dialog", { name: /Jordan Mills/ });
    const noteBox = within(formDialog).getByPlaceholderText(translate("en", "steward.notePlaceholder"));
    fireEvent.change(noteBox, { target: { value: "Keep this review note" } });

    currentDesk = makeDesk();
    view.rerender(
      <LanguageProvider lang="en">
        <StewardView data={makeData()} api={{ ...api }} onNotice={onNotice} />
      </LanguageProvider>,
    );
    await waitFor(() => expect(api.loadDesk).toHaveBeenCalledTimes(2));
    expect(screen.getByRole("dialog", { name: /Jordan Mills/ })).toBeInTheDocument();
    expect(screen.getByDisplayValue("Keep this review note")).toBeInTheDocument();
    expect(onNotice).not.toHaveBeenCalled();

    // Close form review and verify thread dialog keeps typed reply across routine reload.
    fireEvent.click(within(screen.getByRole("dialog", { name: /Jordan Mills/ })).getByRole("button", { name: "Close" }));
    fireEvent.transitionEnd(document.querySelector(".dialog-backdrop"));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    fireEvent.click(screen.getByText("They mandated me again last night."));
    const threadDialog = await screen.findByRole("dialog", { name: "Renata Cole" });
    fireEvent.change(within(threadDialog).getByPlaceholderText(translate("en", "steward.threadPlaceholder")), { target: { value: "Keep this reply draft" } });

    view.rerender(
      <LanguageProvider lang="en">
        <StewardView data={makeData()} api={{ ...api }} onNotice={onNotice} />
      </LanguageProvider>,
    );
    await waitFor(() => expect(api.loadDesk).toHaveBeenCalledTimes(3));
    expect(screen.getByRole("dialog", { name: "Renata Cole" })).toBeInTheDocument();
    expect(screen.getByDisplayValue("Keep this reply draft")).toBeInTheDocument();
    expect(onNotice).not.toHaveBeenCalled();

    // Close thread dialog and verify request dialog stays open across routine reload.
    fireEvent.click(within(screen.getByRole("dialog", { name: "Renata Cole" })).getByRole("button", { name: "Close" }));
    // The typed reply is asked about before it goes (#15727).
    fireEvent.click(await screen.findByRole("button", { name: "Discard and close" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    fireEvent.click(screen.getByRole("button", { name: "Renata Cole" }));
    await screen.findByRole("dialog", { name: "Renata Cole" });
    currentDesk = makeDesk({
      queue: [{ ...makeDesk().queue[0], status: "acknowledged" }, makeDesk().queue[1]],
    });
    view.rerender(
      <LanguageProvider lang="en">
        <StewardView data={makeData()} api={{ ...api }} onNotice={onNotice} />
      </LanguageProvider>,
    );
    await waitFor(() => expect(api.loadDesk).toHaveBeenCalledTimes(4));
    const reqDialog = screen.getByRole("dialog", { name: "Renata Cole" });
    expect(within(reqDialog).getByText(translate("en", "steward.statusAcknowledged"))).toBeInTheDocument();
    expect(onNotice).not.toHaveBeenCalled();
  });

  it("keeps an open thread dialog open when replying under the Awaiting reply filter removes it from the filtered list", async () => {
    let currentDesk = makeDesk();
    const api = makeApi(() => currentDesk);
    api.loadThreads = vi.fn().mockResolvedValueOnce({ rows: [makeDesk().threads[0]], nextCursor: null, total: 1 })
      .mockResolvedValue({ rows: [], nextCursor: null, total: 0 });
    render(
      <LanguageProvider lang="en">
        <StewardView data={makeData()} api={api} onNotice={vi.fn()} />
      </LanguageProvider>,
    );
    const messagesSection = await screen.findByText(translate("en", "steward.messagesTitle")).then((node) => node.closest("#steward-messages"));
    fireEvent.click(within(messagesSection).getByRole("button", { name: "Awaiting reply" }));
    await waitFor(() => expect(api.loadThreads).toHaveBeenCalledWith({ filter: "awaiting", search: "", cursor: null }));

    fireEvent.click(within(messagesSection).getByRole("button", { name: /Renata Cole/ }));
    const dialog = await screen.findByRole("dialog", { name: "Renata Cole" });
    fireEvent.change(within(dialog).getByPlaceholderText(translate("en", "steward.threadPlaceholder")), { target: { value: "Follow-up reply" } });
    // Replying moves Renata out of awaitingReply, but the fresh default-filter desk seed still carries Renata's thread.
    currentDesk = makeDesk({
      threads: [{ ...makeDesk().threads[0], awaitingReply: false }, makeDesk().threads[1]],
    });
    fireEvent.click(within(dialog).getByRole("button", { name: translate("en", "steward.threadSend") }));
    await waitFor(() => expect(api.loadDesk).toHaveBeenCalledTimes(2));
    expect(screen.getByRole("dialog", { name: "Renata Cole" })).toBeInTheDocument();
  });

  it.each([
    ["chapter", { chapterId: "chapter-b", chapterName: "Chapter B" }],
    ["organization", { organizationId: "org-2" }],
    ["member", { id: "steward-2" }],
  ])("remounts StewardDeskView and clears open dialogs when %s changes", async (_label, nextMember) => {
    const api = makeApi();
    const view = render(
      <LanguageProvider lang="en">
        <StewardView data={makeData({ chapterId: "chapter-a" })} api={api} onNotice={vi.fn()} />
      </LanguageProvider>,
    );

    fireEvent.click(await screen.findByRole("button", { name: /Jordan Mills/ }));
    const dialog = await screen.findByRole("dialog", { name: /Jordan Mills/ });
    fireEvent.change(within(dialog).getByPlaceholderText(translate("en", "steward.notePlaceholder")), {
      target: { value: "Chapter A draft" },
    });

    const nextApi = makeApi(() => makeDesk({ formsInbox: [], formsTotal: 0 }));
    view.rerender(
      <LanguageProvider lang="en">
        <StewardView data={makeData(nextMember)} api={nextApi} onNotice={vi.fn()} />
      </LanguageProvider>,
    );
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(screen.queryByDisplayValue("Chapter A draft")).toBeNull();
  });

  it.each(["en", "es"])("fences StewardView while chapterTransition is loading or in error (%s)", async (lang) => {
    const t = (key) => translate(lang, key);
    const api = makeApi();
    const onRetryChapter = vi.fn();
    const view = render(
      <LanguageProvider lang={lang}>
        <StewardView data={makeData()} api={api} onNotice={vi.fn()} />
      </LanguageProvider>,
    );

    fireEvent.click(await screen.findByRole("button", { name: "Renata Cole" }));
    expect(await screen.findByRole("dialog", { name: "Renata Cole" })).toBeInTheDocument();

    view.rerender(
      <LanguageProvider lang={lang}>
        <StewardView data={makeData()} api={api} onNotice={vi.fn()} chapterTransition="loading" onRetryChapter={onRetryChapter} />
      </LanguageProvider>,
    );
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByText(t("steward.loading"))).toBeInTheDocument();

    view.rerender(
      <LanguageProvider lang={lang}>
        <StewardView data={makeData()} api={api} onNotice={vi.fn()} chapterTransition="error" onRetryChapter={onRetryChapter} />
      </LanguageProvider>,
    );
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByRole("alert")).toHaveTextContent(t("steward.chapterRefreshFailed"));
    fireEvent.click(screen.getByRole("button", { name: t("app.tryAgain") }));
    expect(onRetryChapter).toHaveBeenCalledTimes(1);
  });

  it("also fences steward-appointments during chapterTransition", async () => {
    const api = { ...makeApi(), loadAppointments: vi.fn().mockResolvedValue({ schedule: null, windows: [], upcoming: [], recent: [] }) };
    const onRetryChapter = vi.fn();
    render(
      <LanguageProvider lang="en">
        <WorkspacePages view="steward" location="/m/steward/appointments" navigate={vi.fn()} hat="steward">
          <StewardView data={makeData()} api={api} onNotice={vi.fn()} chapterTransition="error" onRetryChapter={onRetryChapter} />
        </WorkspacePages>
      </LanguageProvider>,
    );
    expect(screen.getByRole("alert")).toHaveTextContent(translate("en", "steward.chapterRefreshFailed"));
    expect(api.loadAppointments).not.toHaveBeenCalled();
  });

  it.each(["before render", "during refresh"])("ignores an old intake receipt when a chapter switch starts %s", async (phase) => {
    const receipt = Promise.withResolvers();
    const api = makeApi(undefined, {
      searchCaseMembers: vi.fn().mockResolvedValue([{ userId: "member-ruth", fullName: "Ruth Kimball" }]),
      openCaseForMember: vi.fn().mockReturnValue(receipt.promise),
    });
    const data = makeData();
    const onNotice = vi.fn();
    let switching = false;
    const isIntakeChapterCurrent = () => !switching;
    const tree = (chapterTransition) => <LanguageProvider lang="en">
      <StewardView data={data} api={api} onNotice={onNotice} chapterTransition={chapterTransition} isIntakeChapterCurrent={isIntakeChapterCurrent} />
    </LanguageProvider>;
    const view = render(tree());
    const panel = within((await screen.findByText("Open an issue for a worker")).closest("section"));
    fireEvent.change(panel.getByRole("searchbox", { name: "Worker" }), { target: { value: "Ru" } });
    fireEvent.click(panel.getByRole("button", { name: "Find" }));
    fireEvent.click(await panel.findByRole("button", { name: "Ruth Kimball" }));
    fireEvent.change(panel.getByLabelText("Title"), { target: { value: "Shift change" } });
    fireEvent.change(panel.getByLabelText("Issue type"), { target: { value: "Scheduling" } });
    fireEvent.click(panel.getByRole("button", { name: "Open the issue" }));
    expect(api.openCaseForMember).toHaveBeenCalledOnce();

    if (phase === "during refresh") view.rerender(tree("loading"));
    else switching = true;
    const reads = api.loadDesk.mock.calls.length;
    await act(async () => receipt.resolve({ reference: "GR-2026-00009", assigned: true }));
    expect(onNotice).not.toHaveBeenCalled();
    expect(api.loadDesk).toHaveBeenCalledTimes(reads);
    expect(screen.queryByText(/GR-2026-00009/)).not.toBeInTheDocument();
  });

  it("closes confirmRetract when a fresh default-seed reload omits or marks the broadcast retracted", async () => {
    let currentDesk = makeDesk();
    const api = makeApi(() => currentDesk);
    const view = render(
      <LanguageProvider lang="en">
        <StewardView data={makeData()} api={api} onNotice={vi.fn()} />
      </LanguageProvider>,
    );

    fireEvent.click(await screen.findByRole("button", { name: translate("en", "steward.retractNamed", { title: "Campaign update #12" }) }));
    expect(await screen.findByTestId("confirm-action")).toBeInTheDocument();

    currentDesk = makeDesk({
      broadcasts: [{ ...makeDesk().broadcasts[0], retracted: true }],
    });
    view.rerender(
      <LanguageProvider lang="en">
        <StewardView data={makeData()} api={{ ...api }} onNotice={vi.fn()} />
      </LanguageProvider>,
    );

    await waitFor(() => expect(api.loadDesk).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(screen.queryByTestId("confirm-action")).toBeNull());
  });

  it("ignores a late 42501 refusal from a previous thread after switching to another thread", async () => {
    let rejectFirst;
    const api = makeApi();
    api.reply.mockImplementationOnce(() => new Promise((_resolve, reject) => { rejectFirst = reject; }));
    const onNotice = vi.fn();
    render(
      <LanguageProvider lang="en">
        <StewardView data={makeData()} api={api} onNotice={onNotice} />
      </LanguageProvider>,
    );

    fireEvent.click(await screen.findByText("They mandated me again last night."));
    const first = await screen.findByRole("dialog", { name: "Renata Cole" });
    fireEvent.change(within(first).getByPlaceholderText(translate("en", "steward.threadPlaceholder")), { target: { value: "Stale reply" } });
    fireEvent.click(within(first).getByRole("button", { name: translate("en", "steward.threadSend") }));

    // The window holds while the reply is on its way (#15727), so the other
    // conversation opens from outside it, as a link opens one.
    fireEvent.click(screen.getByText("Quick schedule question."));
    const second = await screen.findByRole("dialog", { name: "Devon Pratt" });
    await act(async () => { rejectFirst({ code: "42501", message: "revoked" }); });
    expect(screen.getByRole("dialog", { name: "Devon Pratt" })).toBe(second);
  });

  it("ignores a late listContactNotes or listScheduled response after the api changes", async () => {
    let resolveNotes1;
    let resolveSched1;
    const api1 = makeApi();
    api1.listContactNotes = vi.fn(() => new Promise((resolve) => { resolveNotes1 = resolve; }));
    api1.listScheduled = vi.fn(() => new Promise((resolve) => { resolveSched1 = resolve; }));
    const view = render(
      <LanguageProvider lang="en">
        <StewardView data={makeData()} api={api1} onNotice={vi.fn()} />
      </LanguageProvider>,
    );

    fireEvent.click(await screen.findByText("They mandated me again last night."));
    const dialog = await screen.findByRole("dialog", { name: "Renata Cole" });
    await waitFor(() => expect(api1.listContactNotes).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(api1.listScheduled).toHaveBeenCalledTimes(1));

    const api2 = makeApi();
    api2.listContactNotes = vi.fn().mockResolvedValue([{ id: "n-new", note: "Fresh contact note", createdAt: "2026-07-21T10:00:00Z" }]);
    api2.listScheduled = vi.fn().mockResolvedValue([{ id: "s-new", body: "Fresh scheduled reply", scheduled_for: "2027-07-21T10:00:00Z" }]);
    view.rerender(
      <LanguageProvider lang="en">
        <StewardView data={makeData()} api={api2} onNotice={vi.fn()} />
      </LanguageProvider>,
    );

    expect(await within(dialog).findByText("Fresh contact note")).toBeInTheDocument();
    expect(await within(dialog).findByText(/Fresh scheduled reply/)).toBeInTheDocument();

    await act(async () => {
      resolveNotes1([{ id: "n-old", note: "Stale contact note", createdAt: "2026-07-20T10:00:00Z" }]);
      resolveSched1([{ id: "s-old", body: "Stale scheduled reply", scheduled_for: "2027-07-20T10:00:00Z" }]);
    });
    expect(within(dialog).getByText("Fresh contact note")).toBeInTheDocument();
    expect(within(dialog).queryByText("Stale contact note")).toBeNull();
    expect(within(dialog).getByText(/Fresh scheduled reply/)).toBeInTheDocument();
    expect(within(dialog).queryByText(/Stale scheduled reply/)).toBeNull();
  });

  it("wires chapterTransition and onRetryChapter to StewardView in App.jsx", () => {
    const appSource = readFileSync(join(repoRoot, "src/App.jsx"), "utf8");
    const match = appSource.match(/views\.steward = withPlaneGuides\([\s\S]*?<StewardView[\s\S]*?caseSignals=\{caseSignals\}[\s\S]*?\/>/);
    expect(match).not.toBeNull();
    expect(match[0]).toContain("chapterTransition={chapterTransition?.operation.isCurrent() ? chapterTransition.status : null}");
    expect(match[0]).toContain("caseIntakeScope={caseIntakeScope}");
    expect(appSource.match(/<CoordinatorView[^>]+>/)?.[0]).toContain("caseIntakeScope={caseIntakeScope}");
    expect(match[0]).toMatch(/onRetryChapter=\{\(\) => \{ void refreshChapterScope\(\)\.catch\(/);
  });

  // #1:
  // Embedded writes inside StewardThreadDialog
  // -------------------------------------------------------------------------

  it("closes the whole thread dialog when SharedMessageActions refuses an inline reply, while keeping demo practice errors inline", async () => {
    let errorToThrow = { code: "42501", hint: "shared-demo-practice-only", message: "shared demo practice only" };
    const api = makeApi();
    api.messageAction = vi.fn(async (_kind, _id, action) => {
      if (action === "state") return { canEdit: true, saved: false, reminders: [], reactions: [] };
      throw errorToThrow;
    });
    const onNotice = vi.fn();
    render(
      <LanguageProvider lang="en">
        <StewardView data={makeData()} api={api} onNotice={onNotice} />
      </LanguageProvider>,
    );

    fireEvent.click(await screen.findByText("They mandated me again last night."));
    const dialog = await screen.findByRole("dialog", { name: "Renata Cole" });

    // Demo practice refusal keeps the dialog open and posts the inline alert.
    fireEvent.click(await within(dialog).findByRole("button", { name: "Reply", exact: true }));
    fireEvent.change(within(dialog).getByRole("textbox", { name: "Reply to message" }), { target: { value: "Practice reply" } });
    const composer = within(dialog).getByRole("textbox", { name: "Reply to message" }).closest(".thread-composer");
    fireEvent.click(within(composer).getByRole("button", { name: "Send reply" }));
    await waitFor(() => expect(api.messageAction).toHaveBeenCalledWith("private", "m-1", "reply", "Practice reply", expect.any(String)));
    expect(screen.getByRole("dialog", { name: "Renata Cole" })).toBeInTheDocument();
    expect(await within(dialog).findByRole("alert")).toHaveTextContent(translate("en", "rpcError.sharedDemoPracticeOnly"));

    // Reload actions, then a real 42501 revocation closes the entire thread dialog and announces access loss.
    fireEvent.click(await within(dialog).findByRole("button", { name: translate("en", "inbox.loadMessageActions") }));
    fireEvent.click(await within(dialog).findByRole("button", { name: "Reply", exact: true }));
    fireEvent.change(within(dialog).getByRole("textbox", { name: "Reply to message" }), { target: { value: "Revoked reply" } });
    errorToThrow = { code: "42501", message: "message unavailable" };
    const composer2 = within(dialog).getByRole("textbox", { name: "Reply to message" }).closest(".thread-composer");
    fireEvent.click(within(composer2).getByRole("button", { name: "Send reply" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Renata Cole" })).toBeNull());
    expect(onNotice).toHaveBeenCalledWith(translate("en", "inbox.sourceUnavailable"));
  });

  it("closes the whole thread dialog when MessageActions refuses a non-shared write, while keeping non-access errors inline", async () => {
    const api = makeApi();
    api.toggleSaved = vi.fn()
      .mockRejectedValueOnce({ code: "P0001", message: "temporary save failure" })
      .mockRejectedValueOnce({ code: "42501", message: "message unavailable" });
    const onNotice = vi.fn();
    render(
      <LanguageProvider lang="en">
        <StewardView data={makeData()} api={api} onNotice={onNotice} />
      </LanguageProvider>,
    );

    fireEvent.click(await screen.findByText("They mandated me again last night."));
    const dialog = await screen.findByRole("dialog", { name: "Renata Cole" });
    const saveBtn = await within(dialog).findByRole("button", { name: translate("en", "inbox.save") });

    // Non-access failure stays inline; dialog remains open.
    fireEvent.click(saveBtn);
    await waitFor(() => expect(api.toggleSaved).toHaveBeenCalledTimes(1));
    expect(screen.getByRole("dialog", { name: "Renata Cole" })).toBeInTheDocument();

    // 42501 access refusal closes the entire thread dialog.
    fireEvent.click(saveBtn);
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Renata Cole" })).toBeNull());
    expect(onNotice).toHaveBeenCalledWith(translate("en", "inbox.sourceUnavailable"));
  });

  // #15027: a refused event keeps the dialog and the typed event form open.
  it.each(["22023", "42501"])("keeps the dialog and the typed event form when createEventFromMessage refuses with %s", async (code) => {
    const api = makeApi();
    api.createEventFromMessage = vi.fn().mockRejectedValueOnce({ code, message: "message unavailable" });
    api.listScheduled = vi.fn().mockResolvedValue([{ id: "s-event", body: "A reply scheduled before the event", scheduled_for: "2027-07-21T10:00:00Z" }]);
    const onNotice = vi.fn();
    render(
      <LanguageProvider lang="en">
        <StewardView data={makeData()} api={api} onNotice={onNotice} canCreateMessageEvent />
      </LanguageProvider>,
    );

    fireEvent.click(await screen.findByText("They mandated me again last night."));
    const dialog = await screen.findByRole("dialog", { name: "Renata Cole" });
    fireEvent.click(await within(dialog).findByRole("button", { name: translate("en", "steward.messageToEvent") }));

    const form = dialog.querySelector("form.cwk-event-from-message");
    expect(form).not.toBeNull();
    fireEvent.change(form.elements.id, { target: { value: "evt-revoked-1" } });
    fireEvent.change(form.elements.title, { target: { value: "Chapter rally" } });
    fireEvent.change(form.elements.startsAt, { target: { value: "2027-03-01T14:00" } });
    fireEvent.change(form.elements.location, { target: { value: "Main Hall" } });
    fireEvent.change(form.elements.summary, { target: { value: "Quick chapter update." } });
    fireEvent.change(form.elements.checkInCode, { target: { value: "SG-ABC123" } });
    fireEvent.submit(form);

    await waitFor(() => expect(onNotice).toHaveBeenCalledWith(translate("en", "inbox.sourceUnavailable")));
    expect(screen.getByRole("dialog", { name: "Renata Cole" })).toBe(dialog);
    expect(dialog.querySelector("form.cwk-event-from-message").elements.title.value).toBe("Chapter rally");
    // The thread's rows the steward may no longer read leave the dialog (#15026).
    expect(within(dialog).queryByText("They mandated me again last night.")).toBeNull();
    expect(within(dialog).queryByText(/A reply scheduled before the event/)).toBeNull();
    expect(onNotice).not.toHaveBeenCalledWith(translate("en", "steward.dialogAccessUnavailable"));
  });

  // #15043 (lines from the #15054 and #15057 reviews): after a refusal no read
  // starts or lands that puts rows back, a later successful write reloads the
  // thread, every refusal clears the notes and stale lines, and a refused
  // event's Create says why it is unavailable.
  async function openThread(api, lang = "en", props = {}) {
    const onNotice = vi.fn();
    render(
      <LanguageProvider lang={lang}>
        <StewardView data={makeData()} api={api} onNotice={onNotice} {...props} />
      </LanguageProvider>,
    );
    fireEvent.click(await screen.findByText("They mandated me again last night."));
    return { dialog: await screen.findByRole("dialog", { name: "Renata Cole" }), onNotice };
  }
  function sendReply(dialog, text) {
    fireEvent.change(within(dialog).getByPlaceholderText(translate("en", "steward.threadPlaceholder")), { target: { value: text } });
    fireEvent.click(within(dialog).getByRole("button", { name: translate("en", "steward.threadSend") }));
  }
  const scheduledRow = { id: "s-15043", body: "A reply scheduled for Friday", scheduled_for: "2027-07-21T10:00:00Z" };
  const noteRow = { id: "n-15043", note: "Called about the overtime grievance", createdAt: "2026-12-19T15:00:00Z" };

  it("lets no scheduled or notes read in flight at a refusal put rows back, and asks for no linked message again", async () => {
    let finishScheduled;
    let finishNotes;
    const api = makeApi();
    api.listScheduled = vi.fn()
      .mockImplementationOnce(() => new Promise((resolve) => { finishScheduled = resolve; }))
      .mockResolvedValue([scheduledRow]);
    api.listContactNotes = vi.fn()
      .mockImplementationOnce(() => new Promise((resolve) => { finishNotes = resolve; }))
      .mockResolvedValue([noteRow]);
    api.loadSourceLanding = vi.fn().mockResolvedValue({ message: null });
    api.reply.mockRejectedValueOnce({ code: "22023", message: "conversation not found", details: "steward_reading_closed" });
    // The thread opens on a linked message, as a notification link does, so a
    // refetch after the refusal would show (#15079).
    const before = window.location.href;
    window.history.replaceState(null, "", "/?thread=conv-1&message=m-linked");
    render(
      <LanguageProvider lang="en">
        <StewardView data={makeData()} api={api} onNotice={vi.fn()} />
      </LanguageProvider>,
    );
    const dialog = await screen.findByRole("dialog", { name: "Renata Cole" });
    window.history.replaceState(null, "", before);
    await waitFor(() => expect(api.loadSourceLanding).toHaveBeenCalled());
    sendReply(dialog, "Checking in");
    await within(dialog).findByRole("alert");
    const landingCalls = api.loadSourceLanding.mock.calls.length;
    await act(async () => { finishScheduled([scheduledRow]); finishNotes([noteRow]); });
    expect(within(dialog).queryByText(/A reply scheduled for Friday/)).toBeNull();
    expect(within(dialog).queryByText("Called about the overtime grievance")).toBeNull();
    expect(within(dialog).queryByText(translate("en", "steward.contactNotesEmpty"))).toBeNull();
    expect(api.loadSourceLanding.mock.calls.length).toBe(landingCalls);
    expect(within(dialog).getByDisplayValue("Checking in")).toBeInTheDocument();
  });

  it("reloads the history, scheduled rows and notes when a reply after a refusal is sent", async () => {
    const api = makeApi();
    api.listScheduled = vi.fn().mockResolvedValue([scheduledRow]);
    api.listContactNotes = vi.fn().mockResolvedValue([noteRow]);
    api.reply.mockRejectedValueOnce({ code: "22023", message: "conversation not found" });
    const { dialog } = await openThread(api);
    expect(await within(dialog).findByText(/A reply scheduled for Friday/)).toBeInTheDocument();
    expect(await within(dialog).findByText("Called about the overtime grievance")).toBeInTheDocument();
    sendReply(dialog, "Checking in");
    await within(dialog).findByRole("alert");
    expect(within(dialog).queryByText(/A reply scheduled for Friday/)).toBeNull();
    expect(within(dialog).queryByText("Called about the overtime grievance")).toBeNull();
    sendReply(dialog, "Checking in again");
    expect(await within(dialog).findByText(/A reply scheduled for Friday/)).toBeInTheDocument();
    expect(await within(dialog).findByText("Called about the overtime grievance")).toBeInTheDocument();
    expect(await within(dialog).findByText("They mandated me again last night.")).toBeInTheDocument();
    expect(api.reply).toHaveBeenCalledTimes(2);
  });

  it("keeps the refused state after a practice send, which never reaches the server (#15079 review P3)", async () => {
    const api = makeApi();
    api.listScheduled = vi.fn().mockResolvedValue([scheduledRow]);
    api.reply.mockRejectedValueOnce({ code: "22023", message: "conversation not found" }).mockResolvedValueOnce({ practice: true });
    const { dialog } = await openThread(api);
    expect(await within(dialog).findByText(/A reply scheduled for Friday/)).toBeInTheDocument();
    sendReply(dialog, "Checking in");
    await within(dialog).findByRole("alert");
    const scheduledReads = api.listScheduled.mock.calls.length;
    sendReply(dialog, "Practice reply");
    await waitFor(() => expect(api.reply).toHaveBeenCalledTimes(2));
    await act(async () => { await Promise.resolve(); });
    expect(api.listScheduled.mock.calls.length).toBe(scheduledReads);
    expect(within(dialog).queryByText(/A reply scheduled for Friday/)).toBeNull();
  });

  it("brings the notes back when a note in flight lands after a parallel reply was refused", async () => {
    let finishNote;
    const api = makeApi();
    api.listContactNotes = vi.fn().mockResolvedValue([noteRow]);
    api.createContactNote = vi.fn(() => new Promise((resolve) => { finishNote = resolve; }));
    api.reply.mockRejectedValueOnce({ code: "42501", message: "permission denied" });
    const { dialog } = await openThread(api);
    expect(await within(dialog).findByText("Called about the overtime grievance")).toBeInTheDocument();
    fireEvent.change(within(dialog).getByPlaceholderText(translate("en", "steward.contactNotePlaceholder")), { target: { value: "Note in flight" } });
    fireEvent.click(within(dialog).getByRole("button", { name: translate("en", "steward.contactNoteSave") }));
    sendReply(dialog, "Checking in");
    await within(dialog).findByRole("alert");
    expect(within(dialog).queryByText("Called about the overtime grievance")).toBeNull();
    await act(async () => { finishNote({ id: "note-2" }); });
    // The note's save proves the thread readable again: the whole thread
    // comes back together, not the notes beside an empty history.
    expect(await within(dialog).findByText("They mandated me again last night.")).toBeInTheDocument();
    expect(await within(dialog).findByText("Called about the overtime grievance")).toBeInTheDocument();
  });

  it("brings the thread back when a note after a refused note is saved", async () => {
    const api = makeApi();
    api.listScheduled = vi.fn().mockResolvedValue([scheduledRow]);
    api.listContactNotes = vi.fn().mockResolvedValue([noteRow]);
    api.createContactNote.mockRejectedValueOnce({ code: "42501", message: "note outside scope" });
    const { dialog } = await openThread(api);
    expect(await within(dialog).findByText(/A reply scheduled for Friday/)).toBeInTheDocument();
    expect(await within(dialog).findByText("Called about the overtime grievance")).toBeInTheDocument();
    const noteBox = within(dialog).getByPlaceholderText(translate("en", "steward.contactNotePlaceholder"));
    fireEvent.change(noteBox, { target: { value: "Private note" } });
    fireEvent.click(within(dialog).getByRole("button", { name: translate("en", "steward.contactNoteSave") }));
    await within(dialog).findByText(translate("en", "rpcError.notPermitted"));
    expect(within(dialog).queryByText("They mandated me again last night.")).toBeNull();
    expect(within(dialog).queryByText("Called about the overtime grievance")).toBeNull();
    fireEvent.click(within(dialog).getByRole("button", { name: translate("en", "steward.contactNoteSave") }));
    expect(await within(dialog).findByText("They mandated me again last night.")).toBeInTheDocument();
    expect(await within(dialog).findByText(/A reply scheduled for Friday/)).toBeInTheDocument();
    expect(await within(dialog).findByText("Called about the overtime grievance")).toBeInTheDocument();
  });

  it("clears the notes and a stale notes-unavailable line on a refused reply", async () => {
    const api = makeApi();
    api.listContactNotes = vi.fn().mockRejectedValueOnce(new Error("offline"));
    api.reply.mockRejectedValueOnce({ code: "42501", message: "permission denied" });
    const { dialog } = await openThread(api);
    expect(await within(dialog).findByText(translate("en", "steward.contactNotesUnavailable"))).toBeInTheDocument();
    sendReply(dialog, "Checking in");
    await within(dialog).findByRole("alert");
    expect(within(dialog).queryByText(translate("en", "steward.contactNotesUnavailable"))).toBeNull();
  });

  it("clears the notes on a refused event and says why Create is unavailable", async () => {
    const api = makeApi();
    api.listContactNotes = vi.fn().mockResolvedValue([noteRow]);
    api.createEventFromMessage = vi.fn().mockRejectedValueOnce({ code: "42501", message: "message unavailable" });
    const { dialog, onNotice } = await openThread(api, "en", { canCreateMessageEvent: true });
    expect(await within(dialog).findByText("Called about the overtime grievance")).toBeInTheDocument();
    fireEvent.click(await within(dialog).findByRole("button", { name: translate("en", "steward.messageToEvent") }));
    const form = dialog.querySelector("form.cwk-event-from-message");
    fireEvent.change(form.elements.id, { target: { value: "evt-15043" } });
    fireEvent.change(form.elements.title, { target: { value: "Chapter rally" } });
    fireEvent.change(form.elements.startsAt, { target: { value: "2027-03-01T14:00" } });
    fireEvent.change(form.elements.location, { target: { value: "Main Hall" } });
    fireEvent.change(form.elements.summary, { target: { value: "Quick chapter update." } });
    fireEvent.change(form.elements.checkInCode, { target: { value: "SG-ABC123" } });
    fireEvent.submit(form);
    await waitFor(() => expect(onNotice).toHaveBeenCalled());
    expect(within(dialog).queryByText("Called about the overtime grievance")).toBeNull();
    const create = within(dialog).getByRole("button", { name: translate("en", "steward.messageEventCreate") });
    expect(create).toHaveAttribute("aria-disabled", "true");
    const reason = create.getAttribute("aria-describedby");
    expect(reason && document.getElementById(reason)?.textContent).toBeTruthy();
    fireEvent.submit(dialog.querySelector("form.cwk-event-from-message"));
    expect(api.createEventFromMessage).toHaveBeenCalledTimes(1);
  });

  // #2:
  // Cross-remount late completion isolation
  // -------------------------------------------------------------------------

  it("isolates a deferred Desk A thread refusal so it cannot close Desk B's open thread or erase Desk B's typed draft", async () => {
    let rejectDeskAReply;
    const deskA = makeDesk();
    const apiA = makeApi(() => deskA);
    apiA.reply = vi.fn(() => new Promise((_resolve, reject) => { rejectDeskAReply = reject; }));

    const deskB = makeDesk({
      threads: [{
        id: "conv-b1",
        memberName: "Maya Lin",
        memberInitials: "ML",
        preview: "Chapter B overtime question.",
        updatedAt: "2026-07-22T09:00:00Z",
        awaitingReply: true,
        messages: [{ id: "m-b1", sender_kind: "member", sender_name: "Maya Lin", body: "Chapter B overtime question.", created_at: "2026-07-22T09:00:00Z" }],
      }],
      threadsTotal: 1,
    });
    const apiB = makeApi(() => deskB);
    const onNotice = vi.fn();

    const view = render(
      <LanguageProvider lang="en">
        <StewardView data={makeData({ chapterId: "chapter-a" })} api={apiA} onNotice={onNotice} />
      </LanguageProvider>,
    );

    // Desk A opens thread and submits a reply that stays in flight.
    fireEvent.click(await screen.findByText("They mandated me again last night."));
    const dialogA = await screen.findByRole("dialog", { name: "Renata Cole" });
    fireEvent.change(within(dialogA).getByPlaceholderText(translate("en", "steward.threadPlaceholder")), { target: { value: "Desk A reply" } });
    fireEvent.click(within(dialogA).getByRole("button", { name: translate("en", "steward.threadSend") }));
    await waitFor(() => expect(apiA.reply).toHaveBeenCalledTimes(1));

    // Switch chapter to Desk B (remounts StewardDeskView), open Maya Lin's thread, and type a draft.
    view.rerender(
      <LanguageProvider lang="en">
        <StewardView data={makeData({ chapterId: "chapter-b", chapterName: "Chapter B" })} api={apiB} onNotice={onNotice} />
      </LanguageProvider>,
    );
    fireEvent.click(await screen.findByText("Chapter B overtime question."));
    const dialogB = await screen.findByRole("dialog", { name: "Maya Lin" });
    const inputB = within(dialogB).getByPlaceholderText(translate("en", "steward.threadPlaceholder"));
    fireEvent.change(inputB, { target: { value: "Desk B unsent draft" } });
    expect(apiB.loadDesk).toHaveBeenCalledTimes(1);

    // Late 42501 refusal from Desk A settles now: Desk B's dialog, draft, reload count and notices stay untouched.
    await act(async () => { rejectDeskAReply({ code: "42501", message: "revoked" }); });
    expect(screen.getByRole("dialog", { name: "Maya Lin" })).toBe(dialogB);
    expect(within(dialogB).getByDisplayValue("Desk B unsent draft")).toBeInTheDocument();
    expect(apiB.loadDesk).toHaveBeenCalledTimes(1);
    expect(onNotice).not.toHaveBeenCalled();
  });

  it("isolates deferred Desk A form and request refusals after Desk B mounts and opens its own dialogs", async () => {
    let rejectDeskAForm;
    let rejectDeskAReq;
    const apiA = makeApi(() => makeDesk());
    apiA.approveForm = vi.fn(() => new Promise((_resolve, reject) => { rejectDeskAForm = reject; }));
    apiA.triage = vi.fn(() => new Promise((_resolve, reject) => { rejectDeskAReq = reject; }));

    const deskB = makeDesk({
      formsInbox: [{
        id: "form-b1",
        userId: "member-b1",
        memberInitials: "ML",
        memberName: "Maya Lin",
        templateKey: "grievance",
        status: "submitted",
        submittedAt: "2026-07-22T16:40:00Z",
        answers: { summary: "Chapter B filing", incident_date: "2026-07-20", narrative: "Details", remedy: "Fix", witnesses: "None" },
      }],
      formsTotal: 1,
      queue: [{ id: "req-b1", memberName: "Maya Lin", memberInitials: "ML", lessonLabel: "Weingarten", status: "requested", createdAt: "2026-07-22T14:00:00Z" }],
      queueTotal: 1,
    });
    const apiB = makeApi(() => deskB);
    const onNotice = vi.fn();

    const view = render(
      <LanguageProvider lang="en">
        <StewardView data={makeData({ chapterId: "chapter-a" })} api={apiA} onNotice={onNotice} />
      </LanguageProvider>,
    );

    // Desk A kicks off an in-flight triage AND an in-flight form approval.
    fireEvent.click(await screen.findByRole("button", { name: "Renata Cole" }));
    const reqDialogA = await screen.findByRole("dialog", { name: "Renata Cole" });
    fireEvent.click(within(reqDialogA).getByRole("button", { name: "Acknowledge" }));
    await waitFor(() => expect(apiA.triage).toHaveBeenCalledTimes(1));

    fireEvent.click(within(reqDialogA).getByRole("button", { name: "Close" }));
    fireEvent.transitionEnd(document.querySelector(".dialog-backdrop"));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    fireEvent.click(screen.getByRole("button", { name: /Jordan Mills/ }));
    const formDialogA = await screen.findByRole("dialog", { name: /Jordan Mills/ });
    const approveA = within(formDialogA).getByRole("button", { name: "Approve" });
    await waitFor(() => expect(approveA).toBeEnabled());
    fireEvent.click(approveA);
    await waitFor(() => expect(apiA.approveForm).toHaveBeenCalledTimes(1));

    // Switch to Desk B, open Maya Lin's form review and type an unsent review note.
    view.rerender(
      <LanguageProvider lang="en">
        <StewardView data={makeData({ chapterId: "chapter-b", chapterName: "Chapter B" })} api={apiB} onNotice={onNotice} />
      </LanguageProvider>,
    );
    const formsSectionB = await screen.findByText(translate("en", "steward.formsInboxTitle")).then((el) => el.closest("#steward-forms"));
    fireEvent.click(await within(formsSectionB).findByRole("button", { name: /Maya Lin/ }));
    const formDialogB = await screen.findByRole("dialog", { name: /Maya Lin/ });
    fireEvent.change(within(formDialogB).getByPlaceholderText(translate("en", "steward.notePlaceholder")), { target: { value: "Desk B review draft" } });

    await act(async () => {
      rejectDeskAReq({ code: "42501", message: "revoked" });
      rejectDeskAForm({ code: "42501", message: "revoked" });
    });

    expect(screen.getByRole("dialog", { name: /Maya Lin/ })).toBe(formDialogB);
    expect(within(formDialogB).getByDisplayValue("Desk B review draft")).toBeInTheDocument();
    expect(apiB.loadDesk).toHaveBeenCalledTimes(1);
    expect(onNotice).not.toHaveBeenCalled();
  });

  // #3:
  // Later-page & hydrated thread reconciliation on partial reload
  // -------------------------------------------------------------------------

  it("hides a later-page form review while revalidating after a partial reload, preserves its draft when retained, and closes it when revoked", async () => {
    const formPage1 = makeDesk().formsInbox[0];
    const formPage2 = makeDesk().formsInbox[1];
    let currentDesk = makeDesk({ formsInbox: [formPage1], formsCursor: "forms-p2", formsTotal: 2 });
    let resolveVerify;
    const api = makeApi(() => currentDesk);
    api.loadForms = vi.fn()
      .mockResolvedValueOnce({ rows: [formPage2], nextCursor: null, total: 2 })
      .mockImplementationOnce(() => new Promise((resolve) => { resolveVerify = resolve; }))
      .mockResolvedValue({ rows: [], nextCursor: null, total: 1 });
    const onNotice = vi.fn();

    const view = render(
      <LanguageProvider lang="en">
        <StewardView data={makeData()} api={api} onNotice={onNotice} />
      </LanguageProvider>,
    );

    // Load page 2 of forms and open Ava Ramos's form review, typing a draft note.
    const formsSection = await screen.findByText(translate("en", "steward.formsInboxTitle")).then((el) => el.closest("#steward-forms"));
    fireEvent.click(await within(formsSection).findByRole("button", { name: translate("en", "steward.loadMore") }));
    fireEvent.click(await within(formsSection).findByRole("button", { name: /Ava Ramos/ }));
    const dialog = await screen.findByRole("dialog", { name: /Ava Ramos/ });
    fireEvent.change(within(dialog).getByPlaceholderText(translate("en", "steward.notePlaceholder")), { target: { value: "Keep page-2 review note" } });

    // Partial-page reload (cursor still non-null) omits form-2: detail must hide immediately while revalidating.
    currentDesk = makeDesk({ formsInbox: [formPage1], formsCursor: "forms-p2", formsTotal: 2 });
    view.rerender(
      <LanguageProvider lang="en">
        <StewardView data={makeData()} api={{ ...api }} onNotice={onNotice} />
      </LanguageProvider>,
    );
    await waitFor(() => expect(api.loadDesk).toHaveBeenCalledTimes(2));
    expect(await screen.findByRole("dialog", { name: translate("en", "steward.dialogCheckingTitle") })).toBeInTheDocument();
    expect(screen.queryByText("Telework Tuesdays")).toBeNull();
    expect(screen.queryByRole("button", { name: "Approve" })).toBeNull();

    // Retained on page 2 -> dialog restores with updated data and the typed draft intact.
    await act(async () => {
      resolveVerify({ rows: [{ ...formPage2, answers: { requested: "Telework Tuesdays & Thursdays", reason: "Medical appointments" } }], nextCursor: null, total: 2 });
    });
    const restored = await screen.findByRole("dialog", { name: /Ava Ramos/ });
    expect(within(restored).getByText("Telework Tuesdays & Thursdays")).toBeInTheDocument();
    expect(within(restored).getByDisplayValue("Keep page-2 review note")).toBeInTheDocument();
    expect(onNotice).not.toHaveBeenCalled();

    // Second partial-page reload where page 2 no longer carries form-2 -> dialog closes and notifies.
    currentDesk = makeDesk({ formsInbox: [formPage1], formsCursor: "forms-p2", formsTotal: 2 });
    view.rerender(
      <LanguageProvider lang="en">
        <StewardView data={makeData()} api={{ ...api }} onNotice={onNotice} />
      </LanguageProvider>,
    );
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(onNotice).toHaveBeenCalledWith(translate("en", "steward.dialogAccessUnavailable"));
  });

  it("hides a later-page request and confirmClose during partial-page revalidation, supports retry on transient error, and clears on revocation", async () => {
    const req1 = makeDesk().queue[0];
    const req2 = makeDesk().queue[1];
    let currentDesk = makeDesk({ queue: [req1], queueCursor: "req-p2", queueTotal: 2 });
    let rejectVerify;
    const api = makeApi(() => currentDesk);
    api.loadRequests = vi.fn()
      .mockResolvedValueOnce({ rows: [req2], nextCursor: null, total: 2 })
      .mockImplementationOnce(() => new Promise((_resolve, reject) => { rejectVerify = reject; }))
      .mockResolvedValue({ rows: [], nextCursor: null, total: 1 });
    const onNotice = vi.fn();

    const view = render(
      <LanguageProvider lang="en">
        <StewardView data={makeData()} api={api} onNotice={onNotice} />
      </LanguageProvider>,
    );

    const reqSection = await screen.findByText(translate("en", "steward.requestsTitle")).then((el) => el.closest("#steward-requests"));
    fireEvent.click(await within(reqSection).findByRole("button", { name: translate("en", "steward.loadMore") }));
    fireEvent.click(await within(reqSection).findByRole("button", { name: "Devon Pratt" }));
    const dialog = await screen.findByRole("dialog", { name: "Devon Pratt" });
    fireEvent.click(within(dialog).getByRole("button", { name: translate("en", "steward.closeRequest") }));
    expect(await screen.findByTestId("confirm-action")).toBeInTheDocument();

    // Partial-page reload hides both the request detail AND confirmClose.
    currentDesk = makeDesk({ queue: [req1], queueCursor: "req-p2", queueTotal: 2 });
    view.rerender(
      <LanguageProvider lang="en">
        <StewardView data={makeData()} api={{ ...api }} onNotice={onNotice} />
      </LanguageProvider>,
    );
    await waitFor(() => expect(api.loadDesk).toHaveBeenCalledTimes(2));
    expect(await screen.findByRole("dialog", { name: translate("en", "steward.dialogCheckingTitle") })).toBeInTheDocument();
    expect(screen.queryByTestId("confirm-action")).toBeNull();
    expect(screen.queryByRole("button", { name: translate("en", "steward.closeRequest") })).toBeNull();

    // Transient verification error keeps detail/actions hidden and offers Try again.
    await act(async () => { rejectVerify(new Error("network timeout")); });
    const errDialog = await screen.findByRole("dialog", { name: translate("en", "steward.dialogCheckingTitle") });
    expect(within(errDialog).getByRole("alert")).toHaveTextContent(translate("en", "steward.dialogVerifyFailed"));
    expect(screen.queryByTestId("confirm-action")).toBeNull();

    // Retrying confirms revocation (empty page 2) -> closes dialog and announces access loss.
    fireEvent.click(within(errDialog).getByRole("button", { name: translate("en", "steward.tryAgain") }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(screen.queryByTestId("confirm-action")).toBeNull();
    expect(onNotice).toHaveBeenCalledWith(translate("en", "steward.dialogAccessUnavailable"));
  });

  it("revalidates a hydrated thread on a partial-page reload, preserves its draft when retained, and closes it when revoked", async () => {
    const coldThread = {
      id: "conv-cold",
      memberName: "Cold Member",
      memberInitials: "CM",
      preview: "Earlier issue",
      updatedAt: "2026-03-02T09:00:00Z",
      awaitingReply: true,
      messages: [{ id: "m-cold", sender_kind: "member", sender_name: "Cold Member", body: "Earlier issue", created_at: "2026-03-02T09:00:00Z" }],
    };
    const page1Thread = makeDesk().threads[0];
    let currentDesk = makeDesk({ threads: [page1Thread], threadsCursor: "thr-p2", threadsTotal: 25 });
    let resolveRevalidate;
    const api = makeApi(() => currentDesk);
    api.loadSourceLanding = vi.fn()
      .mockResolvedValueOnce({ thread: coldThread, message: coldThread.messages[0] })
      .mockImplementationOnce(() => new Promise((resolve) => { resolveRevalidate = resolve; }))
      .mockResolvedValueOnce({ thread: null, message: null });
    api.loadThreadMessages = vi.fn(async () => ({ messages: coldThread.messages, earlierCursor: null, total: 1 }));
    const onNotice = vi.fn();

    const prevUrl = `${window.location.pathname}${window.location.search}`;
    window.history.replaceState({}, "", "/m/steward?thread=conv-cold&message=m-cold");
    try {
      const view = render(
        <LanguageProvider lang="en">
          <StewardView data={makeData()} api={api} onNotice={onNotice} />
        </LanguageProvider>,
      );

      const dialog = await screen.findByRole("dialog", { name: "Cold Member" });
      fireEvent.change(within(dialog).getByPlaceholderText(translate("en", "steward.threadPlaceholder")), { target: { value: "Keep hydrated draft" } });

      // Partial-page reload hides the hydrated thread while revalidating via loadSourceLanding.
      currentDesk = makeDesk({ threads: [page1Thread], threadsCursor: "thr-p2", threadsTotal: 25 });
      view.rerender(
        <LanguageProvider lang="en">
          <StewardView data={makeData()} api={{ ...api }} onNotice={onNotice} />
        </LanguageProvider>,
      );
      await waitFor(() => expect(api.loadDesk).toHaveBeenCalledTimes(2));
      expect(await screen.findByRole("dialog", { name: translate("en", "steward.dialogCheckingTitle") })).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: translate("en", "steward.threadSend") })).toBeNull();

      // Retained -> dialog restores with typed reply draft intact.
      await act(async () => { resolveRevalidate({ thread: coldThread, message: null }); });
      const restored = await screen.findByRole("dialog", { name: "Cold Member" });
      expect(within(restored).getByDisplayValue("Keep hydrated draft")).toBeInTheDocument();
      expect(onNotice).not.toHaveBeenCalled();

      // Revoked on next partial-page reload -> loadSourceLanding returns null -> dialog closes.
      currentDesk = makeDesk({ threads: [page1Thread], threadsCursor: "thr-p2", threadsTotal: 25 });
      view.rerender(
        <LanguageProvider lang="en">
          <StewardView data={makeData()} api={{ ...api }} onNotice={onNotice} />
        </LanguageProvider>,
      );
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
      expect(onNotice).toHaveBeenCalledWith(translate("en", "steward.dialogAccessUnavailable"));
    } finally {
      window.history.replaceState({}, "", prevUrl);
    }
  });

  it("hides confirmRetract during partial-page revalidation and clears it when the broadcast is retracted on page 2", async () => {
    const bc1 = makeDesk().broadcasts[0];
    const bc2 = { id: "bc-2", title: "Older chapter update", body: "Archived details.", publishedAt: "2026-07-10T17:00:00Z", retracted: false, readCount: 5 };
    let currentDesk = makeDesk({ broadcasts: [bc1], broadcastsCursor: "bc-p2", broadcastsTotal: 2 });
    let resolveVerify;
    const api = makeApi(() => currentDesk);
    api.loadBroadcasts = vi.fn()
      .mockResolvedValueOnce({ rows: [bc2], nextCursor: null, total: 2 })
      .mockImplementationOnce(() => new Promise((resolve) => { resolveVerify = resolve; }));

    const view = render(
      <LanguageProvider lang="en">
        <StewardView data={makeData()} api={api} onNotice={vi.fn()} />
      </LanguageProvider>,
    );

    const bcSection = await screen.findByText(translate("en", "steward.recentBroadcasts")).then((el) => el.closest("section"));
    fireEvent.click(await within(bcSection).findByRole("button", { name: translate("en", "steward.loadMore") }));
    fireEvent.click(await within(bcSection).findByRole("button", { name: translate("en", "steward.retractNamed", { title: "Older chapter update" }) }));
    expect(await screen.findByTestId("confirm-action")).toBeInTheDocument();

    currentDesk = makeDesk({ broadcasts: [bc1], broadcastsCursor: "bc-p2", broadcastsTotal: 2 });
    view.rerender(
      <LanguageProvider lang="en">
        <StewardView data={makeData()} api={{ ...api }} onNotice={vi.fn()} />
      </LanguageProvider>,
    );
    await waitFor(() => expect(screen.queryByTestId("confirm-action")).toBeNull());

    await act(async () => {
      resolveVerify({ rows: [{ ...bc2, retracted: true }], nextCursor: null, total: 2 });
    });
    expect(screen.queryByTestId("confirm-action")).toBeNull();
  });

  // Known correctable 22023 validation errors stay inline
  // -------------------------------------------------------------------------

  it("keeps the thread dialog and reply draft intact on 22023 invalid schedule time and resource unavailable errors", async () => {
    const api = makeApi();
    api.schedule = vi.fn().mockRejectedValueOnce({ code: "22023", message: "invalid schedule time" });
    api.sendResource = vi.fn().mockRejectedValueOnce({ code: "22023", message: "resource unavailable" });
    const onNotice = vi.fn();
    render(
      <LanguageProvider lang="en">
        <StewardView data={makeData()} api={api} onNotice={onNotice} />
      </LanguageProvider>,
    );

    fireEvent.click(await screen.findByText("They mandated me again last night."));
    const dialog = await screen.findByRole("dialog", { name: "Renata Cole" });
    const messageBox = within(dialog).getByPlaceholderText(translate("en", "steward.threadPlaceholder"));
    fireEvent.change(messageBox, { target: { value: "Scheduled reply draft" } });

    // 1. Schedule time >1 year away refused with 22023 "invalid schedule time" -> stays inline.
    const scheduleInput = dialog.querySelector('input[type="datetime-local"]');
    fireEvent.change(scheduleInput, { target: { value: "2099-08-12T12:30" } });
    fireEvent.click(within(dialog).getByRole("button", { name: translate("en", "steward.threadSend") }));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent(translate("en", "inbox.scheduleTimeInvalid"));
    expect(screen.getByRole("dialog", { name: "Renata Cole" })).toBeInTheDocument();
    expect(within(dialog).getByDisplayValue("Scheduled reply draft")).toBeInTheDocument();

    // 2. Resource removed before send refused with 22023 "resource unavailable" -> stays inline.
    fireEvent.change(scheduleInput, { target: { value: "" } });
    fireEvent.change(within(dialog).getByLabelText(translate("en", "inbox.shareResource")), { target: { value: "doc-1" } });
    fireEvent.click(within(dialog).getByRole("button", { name: translate("en", "steward.threadSend") }));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent(translate("en", "steward.resourceUnavailable"));
    expect(screen.getByRole("dialog", { name: "Renata Cole" })).toBeInTheDocument();
    expect(within(dialog).getByDisplayValue("Scheduled reply draft")).toBeInTheDocument();
    expect(onNotice).not.toHaveBeenCalled();
  });

  // #3:
  // Filtered later-page reload with deferred denial
  // -------------------------------------------------------------------------

  it("keeps verification active for a filtered later-page row until deferred denial settles, never cancelling on retained stale rows", async () => {
    const form1 = makeDesk().formsInbox[0];
    const form2 = makeDesk().formsInbox[1];
    const formInReview1 = { ...form1, id: "form-ir-1", memberName: "Samira Patel", status: "in_review" };
    let currentDesk = makeDesk({ formsInbox: [form1], formsCursor: "forms-default-p2", formsTotal: 3 });

    let resolveFilteredRefetch;
    let resolveDeferredIdCheck;
    const api = makeApi(() => currentDesk);
    api.loadForms = vi.fn((opts) => {
      // Filtered page 1 -> returns formInReview1 with nextCursor for page 2
      if (opts.status === "in_review" && opts.cursor === null && api.loadForms.mock.calls.length === 1) {
        return Promise.resolve({ rows: [formInReview1], nextCursor: "ir-p2", total: 2 });
      }
      // Filtered page 2 -> returns form2 (Ava Ramos)
      if (opts.status === "in_review" && opts.cursor === "ir-p2") {
        return Promise.resolve({ rows: [form2], nextCursor: null, total: 2 });
      }
      // Post-reload filtered refetch (retains stale rows while pending, then resolves [])
      if (opts.status === "in_review" && opts.cursor === null) {
        return new Promise((resolve) => { resolveFilteredRefetch = resolve; });
      }
      // Unfiltered deferred ID check started by useOpenRowCache on partial default-page reload
      if (opts.status === "all" && opts.cursor === "forms-default-p2") {
        return new Promise((resolve) => { resolveDeferredIdCheck = resolve; });
      }
      // Search-hint fallback during ID check -> also empty
      return Promise.resolve({ rows: [], nextCursor: null, total: 0 });
    });
    const onNotice = vi.fn();

    const view = render(
      <LanguageProvider lang="en">
        <StewardView data={makeData()} api={api} onNotice={onNotice} />
      </LanguageProvider>,
    );

    // Filter forms inbox to "In review", load page 2, open Ava Ramos's form, and type a draft.
    const formsSection = await screen.findByText(translate("en", "steward.formsInboxTitle")).then((el) => el.closest("#steward-forms"));
    fireEvent.click(within(formsSection).getByRole("button", { name: translate("en", "steward.formStatusInReview") }));
    fireEvent.click(await within(formsSection).findByRole("button", { name: translate("en", "steward.loadMore") }));
    fireEvent.click(await within(formsSection).findByRole("button", { name: /Ava Ramos/ }));
    const dialog = await screen.findByRole("dialog", { name: /Ava Ramos/ });
    fireEvent.change(within(dialog).getByPlaceholderText(translate("en", "steward.notePlaceholder")), { target: { value: "Filtered draft" } });

    // Trigger a fresh desk reload returning a new partial default page that omits form-2.
    // usePagedQueue retains the pre-reload filtered rows (still containing form-2) while refetching.
    currentDesk = makeDesk({ formsInbox: [form1], formsCursor: "forms-default-p2", formsTotal: 3 });
    view.rerender(
      <LanguageProvider lang="en">
        <StewardView data={makeData()} api={{ ...api }} onNotice={onNotice} />
      </LanguageProvider>,
    );

    await waitFor(() => expect(api.loadDesk).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(resolveDeferredIdCheck).toBeTypeOf("function"));
    await waitFor(() => expect(resolveFilteredRefetch).toBeTypeOf("function"));

    // Verification MUST stay active (never cancelled by retained stale liveRow); details & actions hidden.
    expect(screen.getByRole("dialog", { name: translate("en", "steward.dialogCheckingTitle") })).toBeInTheDocument();
    expect(screen.queryByText("Telework Tuesdays")).toBeNull();
    expect(screen.queryByRole("button", { name: "Approve" })).toBeNull();

    // Filtered refetch finishes with [] while deferred ID check is still pending -> still verifying!
    await act(async () => { resolveFilteredRefetch({ rows: [], nextCursor: null, total: 0 }); });
    expect(screen.getByRole("dialog", { name: translate("en", "steward.dialogCheckingTitle") })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Approve" })).toBeNull();

    // Deferred ID check settles with no match -> dialog closes and announces access loss.
    await act(async () => { resolveDeferredIdCheck({ rows: [], nextCursor: null, total: 1 }); });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(onNotice).toHaveBeenCalledWith(translate("en", "steward.dialogAccessUnavailable"));
  });

  it("restores a filtered later-page row and preserves its draft when a fresh post-reload response confirms access", async () => {
    const form1 = makeDesk().formsInbox[0];
    const form2 = makeDesk().formsInbox[1];
    const formInReview1 = { ...form1, id: "form-ir-1", memberName: "Samira Patel", status: "in_review" };
    let currentDesk = makeDesk({ formsInbox: [form1], formsCursor: "forms-default-p2", formsTotal: 3 });

    let resolveFilteredRefetch;
    const api = makeApi(() => currentDesk);
    api.loadForms = vi.fn((opts) => {
      if (opts.status === "in_review" && opts.cursor === null && api.loadForms.mock.calls.length === 1) {
        return Promise.resolve({ rows: [formInReview1], nextCursor: "ir-p2", total: 2 });
      }
      if (opts.status === "in_review" && opts.cursor === "ir-p2") {
        return Promise.resolve({ rows: [form2], nextCursor: null, total: 2 });
      }
      if (opts.status === "in_review" && opts.cursor === null) {
        return new Promise((resolve) => { resolveFilteredRefetch = resolve; });
      }
      // Keep the unfiltered ID walk pending to verify fresh post-reload filtered evidence resolves cleanly.
      return new Promise(() => {});
    });
    const onNotice = vi.fn();

    const view = render(
      <LanguageProvider lang="en">
        <StewardView data={makeData()} api={api} onNotice={onNotice} />
      </LanguageProvider>,
    );

    const formsSection = await screen.findByText(translate("en", "steward.formsInboxTitle")).then((el) => el.closest("#steward-forms"));
    fireEvent.click(within(formsSection).getByRole("button", { name: translate("en", "steward.formStatusInReview") }));
    fireEvent.click(await within(formsSection).findByRole("button", { name: translate("en", "steward.loadMore") }));
    fireEvent.click(await within(formsSection).findByRole("button", { name: /Ava Ramos/ }));
    const dialog = await screen.findByRole("dialog", { name: /Ava Ramos/ });
    fireEvent.change(within(dialog).getByPlaceholderText(translate("en", "steward.notePlaceholder")), { target: { value: "Keep filtered draft" } });

    currentDesk = makeDesk({ formsInbox: [form1], formsCursor: "forms-default-p2", formsTotal: 3 });
    view.rerender(
      <LanguageProvider lang="en">
        <StewardView data={makeData()} api={{ ...api }} onNotice={onNotice} />
      </LanguageProvider>,
    );

    await waitFor(() => expect(resolveFilteredRefetch).toBeTypeOf("function"));
    expect(screen.getByRole("dialog", { name: translate("en", "steward.dialogCheckingTitle") })).toBeInTheDocument();

    // Fresh post-reload filtered response returns updated form-2 -> restores dialog and keeps draft.
    await act(async () => {
      resolveFilteredRefetch({
        rows: [{ ...form2, answers: { requested: "Telework Mondays", reason: "Medical appointments" } }],
        nextCursor: null,
        total: 1,
      });
    });
    const restored = await screen.findByRole("dialog", { name: /Ava Ramos/ });
    expect(within(restored).getByText("Telework Mondays")).toBeInTheDocument();
    expect(within(restored).getByDisplayValue("Keep filtered draft")).toBeInTheDocument();
    expect(onNotice).not.toHaveBeenCalled();
  });
});
