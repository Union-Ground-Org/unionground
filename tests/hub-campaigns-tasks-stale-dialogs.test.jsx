import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { catalogue } from "../src/lib/i18n.js";
import { clearDeviceParityState, deviceParityValue } from "../src/lib/deviceParity.js";
import { createChannelControlsApi } from "../src/features/messaging/channelControlsApi.js";
import { ProductHubView } from "../src/views/ProductHubView.jsx";
import { CampaignsView } from "../src/views/CampaignsView.jsx";
import { TasksView } from "../src/views/TasksView.jsx";

function refusal(code, message = "refused", extra = {}) {
  return Object.assign(new Error(message), { code, ...extra });
}

beforeEach(() => {
  clearDeviceParityState();
  window.history.replaceState({}, "", "/m/organize");
});

afterEach(() => {
  cleanup();
  clearDeviceParityState();
  vi.restoreAllMocks();
  window.history.replaceState({}, "", "/m");
});

// ---------------------------------------------------------------------------
// 1. ProductHubView — threadDetail, documentDetail, documentEdit
// ---------------------------------------------------------------------------
describe("ProductHubView stale thread and document dialogs (#14488)", () => {
  const threadA = {
    id: "thread-a",
    space_id: "space-a",
    title: "Overtime roster",
    kind: "issue",
    status: "open",
    posts: [{ id: "post-1", thread_id: "thread-a", author_id: "member-2", body: "Initial note", created_at: "2026-10-01T12:00:00Z" }],
  };
  const docA = {
    id: "doc-a",
    title: "Shift handbook",
    document_type: "policy",
    status: "draft",
    version: 1,
    summary: "Original summary",
    body: "Original body",
    visibility: "chapter",
    updated_at: "2026-10-01T12:00:00Z",
  };
  const archivedDocA = { ...docA, id: "doc-arch", title: "Archived handbook", status: "archived" };

  function makeHubData({ memberId = "member-1", orgId = "org-1", chapterId = "ch-1", threads = [threadA], documents = [docA, archivedDocA] } = {}) {
    return {
      member: { id: memberId, organizationId: orgId, chapterId, initials: "MV", fullName: "Worker Voice" },
      roles: ["steward"],
      conversations: [],
      broadcasts: [],
      workstreams: [{ id: "ws-1", name: "Organizing" }],
      product: {
        spaces: [{ id: "space-a", name: "Workplace", description: "", visibility: "chapter", threads }],
        documents,
        records: [],
        intake: [],
        handshakes: [],
        governance: [],
        partnerOrgs: [],
      },
    };
  }

  function renderHub(initialData = makeHubData(), extraProps = {}, lang = "en") {
    const onNotice = extraProps.onNotice ?? vi.fn();
    const build = (data = initialData, override = {}, nextLang = lang) => (
      <LanguageProvider lang={nextLang}>
        <ProductHubView
          data={data}
          scope={`${data.member.id}:${data.member.organizationId}:${data.member.chapterId}`}
          staffAccess
          onNotice={onNotice}
          onSendPost={vi.fn()}
          onCreateTask={vi.fn()}
          onCreateSpace={vi.fn()}
          onCreateThread={vi.fn()}
          onUpdateDocument={vi.fn()}
          onRestoreDocument={vi.fn()}
          {...extraProps}
          {...override}
        />
      </LanguageProvider>
    );
    const view = render(build());
    return { ...view, onNotice, rebuild: build };
  }

  it.each(["en", "es"])("closes an open space thread dialog on chapter switch and announces in %s", async (lang) => {
    const view = renderHub(makeHubData(), {}, lang);
    fireEvent.click(screen.getByRole("button", { name: /Overtime roster/ }));
    expect(await screen.findByRole("dialog", { name: "Overtime roster" })).toBeInTheDocument();

    view.rerender(view.rebuild(makeHubData({ chapterId: "ch-2", threads: [] }), {}, lang));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Overtime roster" })).toBeNull());
    expect(deviceParityValue("hub.dialog")).toBeNull();
    expect(view.onNotice).toHaveBeenCalledWith(catalogue[lang]["hub.dialogClosedChapterSwitch"]);
    expect(screen.getByRole("status")).toHaveTextContent(catalogue[lang]["hub.dialogClosedChapterSwitch"]);
  });

  it("fences and closes an open thread dialog and hydrated thread landing when chapterTransition starts", async () => {
    const coldThread = {
      id: "5b1f6a53-2c6e-4d0a-8f29-7d3d6f0a1b01",
      space_id: "space-a",
      title: "Linked older thread",
      kind: "issue",
      status: "open",
      posts: [{ id: "post-cold", thread_id: "5b1f6a53-2c6e-4d0a-8f29-7d3d6f0a1b01", author_id: "member-2", body: "Older body", created_at: "2026-06-01T12:00:00Z" }],
    };
    window.history.replaceState({}, "", `/m/organize?thread=${coldThread.id}`);
    const loadChannelLanding = vi.fn().mockResolvedValue({ thread: coldThread, post: coldThread.posts[0] });
    const view = renderHub(makeHubData({ threads: [] }), { messagingApi: { loadChannelLanding } });
    expect(await screen.findByRole("dialog", { name: "Linked older thread" })).toBeInTheDocument();

    view.rerender(view.rebuild(makeHubData({ threads: [] }), { chapterTransition: "loading" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Linked older thread" })).toBeNull());
    expect(deviceParityValue("hub.dialog")).toBeNull();
    expect(view.onNotice).toHaveBeenCalledWith(catalogue.en["hub.dialogClosedChapterSwitch"]);
  });

  it("closes thread dialog on chapter switch in alt shell too and does not leak a notice when signed-in member changes", async () => {
    const view = renderHub(makeHubData(), { alt: true }, "en");
    fireEvent.click(screen.getAllByRole("button", { name: /Overtime roster/ })[0]);
    expect(await screen.findByRole("dialog", { name: "Overtime roster" })).toBeInTheDocument();

    view.rerender(view.rebuild(makeHubData({ chapterId: "ch-2", threads: [] }), { alt: true }, "en"));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Overtime roster" })).toBeNull());
    expect(deviceParityValue("hub.dialog")).toBeNull();
    expect(view.onNotice).toHaveBeenCalledWith(catalogue.en["hub.dialogClosedChapterSwitch"]);

    // Switching signed-in member closes silently with no notice leaked to next user
    view.onNotice.mockClear();
    view.rerender(view.rebuild(makeHubData({ memberId: "member-1", chapterId: "ch-2", threads: [threadA] }), { alt: true }, "en"));
    fireEvent.click(screen.getAllByRole("button", { name: /Overtime roster/ })[0]);
    expect(await screen.findByRole("dialog", { name: "Overtime roster" })).toBeInTheDocument();
    view.rerender(view.rebuild(makeHubData({ memberId: "member-2", chapterId: "ch-2", threads: [threadA] }), { alt: true }, "en"));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Overtime roster" })).toBeNull());
    expect(view.onNotice).not.toHaveBeenCalled();
  });

  it("keeps a hydrated older thread open across a routine same-scope refresh, closes it on 42501 reply refusal, and closes it on chapter switch", async () => {
    const coldThread = {
      id: "5b1f6a53-2c6e-4d0a-8f29-7d3d6f0a1b02",
      space_id: "space-a",
      title: "Rank 201 thread",
      kind: "issue",
      status: "open",
      posts: [{ id: "post-201", thread_id: "5b1f6a53-2c6e-4d0a-8f29-7d3d6f0a1b02", author_id: "member-2", body: "Older thread body", created_at: "2026-05-01T12:00:00Z" }],
    };
    window.history.replaceState({}, "", `/m/organize?thread=${coldThread.id}`);
    const loadChannelLanding = vi.fn().mockResolvedValue({ thread: coldThread, post: coldThread.posts[0] });
    const onSendPost = vi.fn().mockRejectedValueOnce(refusal("42501"));
    const view = renderHub(makeHubData({ threads: [threadA] }), { messagingApi: { loadChannelLanding }, onSendPost });
    expect(await screen.findByRole("dialog", { name: "Rank 201 thread" })).toBeInTheDocument();

    // Routine same-scope refresh where product.spaces does not carry the rank-201 thread
    view.rerender(view.rebuild(makeHubData({ threads: [threadA] }), { messagingApi: { loadChannelLanding }, onSendPost }));
    expect(screen.getByRole("dialog", { name: "Rank 201 thread" })).toBeInTheDocument();

    // 42501 reply refusal closes the hydrated thread and clears landed state
    const dialog = screen.getByRole("dialog", { name: "Rank 201 thread" });
    fireEvent.change(within(dialog).getByRole("textbox", { name: "Reply" }), { target: { value: "Reply to old thread" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Reply" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Rank 201 thread" })).toBeNull());
    expect(screen.getByRole("alert")).toHaveTextContent(catalogue.en["hub.threadClosedPermission"]);
  });

  it.each(["en", "es"])("closes a non-hydrated thread dialog when a same-scope product refresh omits the thread (%s)", async (lang) => {
    const view = renderHub(makeHubData(), {}, lang);
    fireEvent.click(screen.getByRole("button", { name: /Overtime roster/ }));
    expect(await screen.findByRole("dialog", { name: "Overtime roster" })).toBeInTheDocument();

    view.rerender(view.rebuild(makeHubData({ threads: [] }), {}, lang));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Overtime roster" })).toBeNull());
    expect(deviceParityValue("hub.dialog")).toBeNull();
    expect(screen.getByRole("alert")).toHaveTextContent(catalogue[lang]["hub.threadClosedUnavailable"]);
    expect(view.onNotice).toHaveBeenCalledWith(catalogue[lang]["hub.threadClosedUnavailable"]);
  });

  it("preserves an open thread dialog and unsaved reply text across a routine same-scope refresh", async () => {
    const view = renderHub(makeHubData());
    fireEvent.click(screen.getByRole("button", { name: /Overtime roster/ }));
    const dialog = await screen.findByRole("dialog", { name: "Overtime roster" });
    const replyBox = within(dialog).getByRole("textbox", { name: "Reply" });
    fireEvent.change(replyBox, { target: { value: "Unsaved reply draft" } });

    const refreshedThread = {
      ...threadA,
      posts: [...threadA.posts, { id: "post-2", thread_id: "thread-a", author_id: "member-3", body: "New arrival", created_at: "2026-10-01T13:00:00Z" }],
    };
    view.rerender(view.rebuild(makeHubData({ threads: [refreshedThread] })));

    expect(screen.getByRole("dialog", { name: "Overtime roster" })).toBeInTheDocument();
    expect(within(screen.getByRole("dialog", { name: "Overtime roster" })).getByText("New arrival")).toBeInTheDocument();
    expect(within(screen.getByRole("dialog", { name: "Overtime roster" })).getByRole("textbox", { name: "Reply" })).toHaveValue("Unsaved reply draft");
  });

  it.each([
    ["22023", "hub.threadClosedUnavailable"],
    ["42501", "hub.threadClosedPermission"],
  ])("closes thread dialog on %s reply refusal with an honest notice", async (code, key) => {
    const onSendPost = vi.fn().mockRejectedValue(refusal(code));
    const view = renderHub(makeHubData(), { onSendPost });
    fireEvent.click(screen.getByRole("button", { name: /Overtime roster/ }));
    const dialog = await screen.findByRole("dialog", { name: "Overtime roster" });
    fireEvent.change(within(dialog).getByRole("textbox", { name: "Reply" }), { target: { value: "Attempt" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Reply" }));

    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Overtime roster" })).toBeNull());
    expect(deviceParityValue("hub.dialog")).toBeNull();
    expect(screen.getByRole("alert")).toHaveTextContent(catalogue.en[key]);
    expect(view.onNotice).toHaveBeenCalledWith(catalogue.en[key]);
  });

  it("keeps thread dialog open on shared-demo-practice-only 42501 or transient network failure", async () => {
    const onSendPost = vi.fn()
      .mockRejectedValueOnce(refusal("42501", "practice", { hint: "shared-demo-practice-only" }))
      .mockRejectedValueOnce(new Error("network down"));
    renderHub(makeHubData(), { onSendPost });
    fireEvent.click(screen.getByRole("button", { name: /Overtime roster/ }));
    const dialog = await screen.findByRole("dialog", { name: "Overtime roster" });
    fireEvent.change(within(dialog).getByRole("textbox", { name: "Reply" }), { target: { value: "Practice" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Reply" }));

    await waitFor(() => expect(within(dialog).getByRole("alert")).toHaveTextContent(catalogue.en["rpcError.sharedDemoPracticeOnly"]));
    expect(screen.getByRole("dialog", { name: "Overtime roster" })).toBeInTheDocument();

    fireEvent.change(within(dialog).getByRole("textbox", { name: "Reply" }), { target: { value: "Transient" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Reply" }));
    await waitFor(() => expect(within(dialog).getByRole("alert")).toHaveTextContent(catalogue.en["inbox.notSent"]));
    expect(screen.getByRole("dialog", { name: "Overtime roster" })).toBeInTheDocument();
  });

  it.each(["en", "es"])("closes open documentDetail and documentEdit on chapter switch (%s)", async (lang) => {
    const view = renderHub(makeHubData(), {}, lang);
    fireEvent.click(screen.getByRole("button", { name: catalogue[lang]["hub.tab.library"] }));
    fireEvent.click(screen.getByRole("button", { name: /Shift handbook/ }));
    expect(await screen.findByRole("dialog", { name: "Shift handbook" })).toBeInTheDocument();

    // Switch chapter while documentDetail is open
    view.rerender(view.rebuild(makeHubData({ chapterId: "ch-2", documents: [] }), {}, lang));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Shift handbook" })).toBeNull());
    expect(deviceParityValue("hub.dialog")).toBeNull();
    expect(view.onNotice).toHaveBeenCalledWith(catalogue[lang]["hub.dialogClosedChapterSwitch"]);

    // Open documentEdit on ch-2, then switch to ch-3
    const doc2 = { ...docA, id: "doc-2", title: "Chapter 2 handbook" };
    view.rerender(view.rebuild(makeHubData({ chapterId: "ch-2", documents: [doc2] }), {}, lang));
    fireEvent.click(screen.getByRole("button", { name: /Chapter 2 handbook/ }));
    fireEvent.click(within(await screen.findByRole("dialog", { name: "Chapter 2 handbook" })).getByRole("button", { name: catalogue[lang]["hub.edit"] }));
    expect(await screen.findByRole("dialog", { name: catalogue[lang]["hub.editDocument"] })).toBeInTheDocument();

    view.rerender(view.rebuild(makeHubData({ chapterId: "ch-3", documents: [] }), {}, lang));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: catalogue[lang]["hub.editDocument"] })).toBeNull());
    expect(deviceParityValue("hub.dialog")).toBeNull();
  });

  it.each(["en", "es"])("closes documentDetail and documentEdit when a same-scope product refresh omits the document (%s)", async (lang) => {
    const view = renderHub(makeHubData(), {}, lang);
    fireEvent.click(screen.getByRole("button", { name: catalogue[lang]["hub.tab.library"] }));
    fireEvent.click(screen.getByRole("button", { name: /Shift handbook/ }));
    expect(await screen.findByRole("dialog", { name: "Shift handbook" })).toBeInTheDocument();

    view.rerender(view.rebuild(makeHubData({ documents: [archivedDocA] }), {}, lang));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Shift handbook" })).toBeNull());
    expect(screen.getByRole("alert")).toHaveTextContent(catalogue[lang]["hub.documentClosedUnavailable"]);

    // Also test documentEdit omission
    view.rerender(view.rebuild(makeHubData({ documents: [docA] }), {}, lang));
    fireEvent.click(screen.getByRole("button", { name: /Shift handbook/ }));
    fireEvent.click(within(await screen.findByRole("dialog", { name: "Shift handbook" })).getByRole("button", { name: catalogue[lang]["hub.edit"] }));
    expect(await screen.findByRole("dialog", { name: catalogue[lang]["hub.editDocument"] })).toBeInTheDocument();

    view.rerender(view.rebuild(makeHubData({ documents: [] }), {}, lang));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: catalogue[lang]["hub.editDocument"] })).toBeNull());
    expect(screen.getByRole("alert")).toHaveTextContent(catalogue[lang]["hub.documentClosedUnavailable"]);
  });

  it("preserves documentEdit unsaved text across a routine same-scope refresh that retains the document", async () => {
    const view = renderHub(makeHubData());
    fireEvent.click(screen.getByRole("button", { name: "Library" }));
    fireEvent.click(screen.getByRole("button", { name: /Shift handbook/ }));
    fireEvent.click(within(await screen.findByRole("dialog", { name: "Shift handbook" })).getByRole("button", { name: "Edit" }));
    const editDialog = await screen.findByRole("dialog", { name: "Edit document" });
    const titleInput = within(editDialog).getByLabelText("Title");
    fireEvent.change(titleInput, { target: { value: "Unsaved handbook draft" } });

    view.rerender(view.rebuild(makeHubData({ documents: [{ ...docA, summary: "Refreshed summary" }, archivedDocA] })));
    expect(screen.getByRole("dialog", { name: "Edit document" })).toBeInTheDocument();
    expect(within(screen.getByRole("dialog", { name: "Edit document" })).getByLabelText("Title")).toHaveValue("Unsaved handbook draft");
  });

  it("closes documentEdit on 22023/42501 save/republish/archive refusal and closes documentDetail on 22023/42501 restore refusal", async () => {
    const onUpdateDocument = vi.fn().mockRejectedValueOnce(refusal("22023")).mockRejectedValueOnce(refusal("42501"));
    const onRestoreDocument = vi.fn().mockRejectedValueOnce(refusal("22023"));
    renderHub(makeHubData(), { onUpdateDocument, onRestoreDocument });

    fireEvent.click(screen.getByRole("button", { name: "Library" }));
    // 1) documentEdit Save -> 22023
    fireEvent.click(screen.getByRole("button", { name: /Shift handbook/ }));
    fireEvent.click(within(await screen.findByRole("dialog", { name: "Shift handbook" })).getByRole("button", { name: "Edit" }));
    fireEvent.click(within(await screen.findByRole("dialog", { name: "Edit document" })).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Edit document" })).toBeNull());
    expect(screen.getByRole("alert")).toHaveTextContent(catalogue.en["hub.documentClosedUnavailable"]);

    // 2) documentEdit Archive -> 42501
    fireEvent.click(screen.getByRole("button", { name: /Shift handbook/ }));
    fireEvent.click(within(await screen.findByRole("dialog", { name: "Shift handbook" })).getByRole("button", { name: "Edit" }));
    const editDialog2 = await screen.findByRole("dialog", { name: "Edit document" });
    fireEvent.click(within(editDialog2).getByRole("button", { name: "Archive" }));
    fireEvent.click(within(editDialog2).getByRole("button", { name: "Confirm archive" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Edit document" })).toBeNull());
    expect(screen.getByRole("alert")).toHaveTextContent(catalogue.en["hub.documentClosedPermission"]);

    // 3) documentEdit Republish -> 22023, then dismiss banner
    onUpdateDocument.mockRejectedValueOnce(refusal("22023"));
    fireEvent.click(screen.getByRole("button", { name: /Shift handbook/ }));
    fireEvent.click(within(await screen.findByRole("dialog", { name: "Shift handbook" })).getByRole("button", { name: "Edit" }));
    fireEvent.click(within(await screen.findByRole("dialog", { name: "Edit document" })).getByRole("button", { name: "Publish new version" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Edit document" })).toBeNull());
    expect(screen.getByRole("alert")).toHaveTextContent(catalogue.en["hub.documentClosedUnavailable"]);
    fireEvent.click(screen.getByRole("button", { name: catalogue.en["linkedMessage.dismiss"] }));
    expect(screen.queryByText(catalogue.en["hub.documentClosedUnavailable"])).toBeNull();

    // 4) documentDetail Restore -> 22023 closes; 42501 authentication required stays open
    onRestoreDocument.mockRejectedValueOnce(refusal("42501", "authentication required"));
    fireEvent.click(screen.getByRole("button", { name: /Archived handbook/ }));
    fireEvent.click(within(await screen.findByRole("dialog", { name: "Archived handbook" })).getByRole("button", { name: "Restore as draft" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Archived handbook" })).toBeNull());
    expect(screen.getByRole("alert")).toHaveTextContent(catalogue.en["hub.documentRestoreUnavailable"]);

    fireEvent.click(screen.getByRole("button", { name: /Archived handbook/ }));
    const authDialog = await screen.findByRole("dialog", { name: "Archived handbook" });
    fireEvent.click(within(authDialog).getByRole("button", { name: "Restore as draft" }));
    await waitFor(() => expect(within(authDialog).getByRole("alert")).toHaveTextContent(catalogue.en["rpcError.authenticationRequired"]));
    expect(screen.getByRole("dialog", { name: "Archived handbook" })).toBeInTheDocument();
  });

  function makeChannelControlsClient(onSetPinned, controlsResponses = []) {
    let controlsCall = 0;
    const defaultControls = {
      available: true,
      organizationId: "org-1",
      switches: { channelPinning: true, notificationLevels: false, channelMute: false, mentions: false, hereMentions: false, mentionSearch: false, keywordAlerts: false },
      keywordLimit: 20,
      keywordCount: 0,
      canPin: true,
      spaces: {},
    };
    const rpc = vi.fn(async (name, args) => {
      if (name === "get_my_channel_controls") {
        const next = controlsResponses[Math.min(controlsCall, Math.max(0, controlsResponses.length - 1))] ?? defaultControls;
        controlsCall += 1;
        return { data: next, error: null };
      }
      if (name === "heartbeat_member_presence") return { data: null, error: null };
      if (name === "set_chapter_thread_pinned") return onSetPinned(args);
      throw new Error(`unexpected rpc ${name}`);
    });
    return { rpc, defaultControls };
  }

  it.each(["en", "es"])("closes thread dialog, announces permission loss, and reloads controls on 42501 pin refusal (%s)", async (lang) => {
    const canPinControls = {
      available: true,
      organizationId: "org-1",
      switches: { channelPinning: true },
      canPin: true,
      spaces: {},
    };
    const revokedControls = { ...canPinControls, canPin: false };
    const { rpc } = makeChannelControlsClient(
      async () => ({ status: 403, data: null, error: { code: "42501", message: "staff role required", details: null, hint: null } }),
      [canPinControls, revokedControls],
    );
    const view = renderHub(makeHubData(), { channelControlsClient: { rpc } }, lang);

    fireEvent.click(screen.getByRole("button", { name: /Overtime roster/ }));
    const dialog = await screen.findByRole("dialog", { name: "Overtime roster" });
    const pinButton = await within(dialog).findByRole("button", { name: catalogue[lang]["channelControls.pin"] });
    fireEvent.click(pinButton);

    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Overtime roster" })).toBeNull());
    expect(deviceParityValue("hub.dialog")).toBeNull();
    const expected = catalogue[lang]["channelControls.pinPermissionClosed"];
    expect(expected).toBeTruthy();
    expect(screen.getByRole("alert")).toHaveTextContent(expected);
    expect(view.onNotice).toHaveBeenCalledWith(expected);
    expect(view.onNotice).not.toHaveBeenCalledWith(catalogue[lang]["channelControls.pinFailed"]);
    await waitFor(() => expect(rpc.mock.calls.filter(([name]) => name === "get_my_channel_controls")).toHaveLength(2));

    // Reopening the thread after reload does not leave the stale Pin button available.
    fireEvent.click(screen.getByRole("button", { name: /Overtime roster/ }));
    const reopened = await screen.findByRole("dialog", { name: "Overtime roster" });
    expect(within(reopened).queryByRole("button", { name: catalogue[lang]["channelControls.pin"] })).toBeNull();
  });

  it("keeps thread dialog and reply draft open while distinguishing pin limit, disabled, auth, demo, and network failures", async () => {
    const errors = [
      [{ status: 400, data: null, error: { code: "22023", message: "a channel pins at most 10 threads", details: null, hint: null } }, "channelControls.pinLimitReached"],
      [{ status: 403, data: null, error: { code: "42501", message: "Thread pinning is turned off for this organization", details: "feature-disabled", hint: null } }, "channelControls.turnedOff"],
      [{ status: 403, data: null, error: { code: "42501", message: "authentication required", details: null, hint: null } }, "rpcError.authenticationRequired"],
      [{ status: 403, data: null, error: { code: "42501", message: "practice", details: null, hint: "shared-demo-practice-only" } }, "rpcError.sharedDemoPracticeOnly"],
      [{ status: 0, data: null, error: { code: "", message: "TypeError: Failed to fetch", details: null, hint: null } }, "offline.unconfirmed"],
      [{ status: 0, data: null, error: Object.assign(new Error("The operation timed out"), { name: "TimeoutError" }) }, "error.requestTimedOut"],
      [{ status: 503, data: null, error: { code: "42501", message: "staff role required", details: null, hint: null } }, "channelControls.pinFailed"],
      [{ status: 503, data: null, error: Object.freeze({ code: "42501", message: "staff role required", details: "d", hint: "h" }) }, "channelControls.pinFailed"],
      [{ status: 0, data: null, error: Object.freeze(Object.assign(new Error("The operation timed out"), { name: "TimeoutError" })) }, "error.requestTimedOut"],
      [{ status: 503, data: null, error: { code: "22023", message: "space unavailable", details: null, hint: null } }, "channelControls.pinFailed"],
      [{ status: 503, data: null, error: { code: "P0002", message: "thread unavailable", details: null, hint: null } }, "channelControls.pinFailed"],
      [{ status: 502, data: null, error: { code: "42501", message: "Thread pinning is turned off for this organization", details: "feature-disabled", hint: null } }, "channelControls.pinFailed"],
      [{ status: 400, data: null, error: { code: "22023", message: "pin choice required", details: null, hint: null } }, "channelControls.pinFailed"],
    ];
    let index = 0;
    const { rpc } = makeChannelControlsClient(async () => errors[index++][0]);
    const view = renderHub(makeHubData(), { channelControlsClient: { rpc } }, "en");

    fireEvent.click(screen.getByRole("button", { name: /Overtime roster/ }));
    const dialog = await screen.findByRole("dialog", { name: "Overtime roster" });
    const pinButton = await within(dialog).findByRole("button", { name: catalogue.en["channelControls.pin"] });
    const composer = within(dialog).getByRole("textbox");
    fireEvent.change(composer, { target: { value: "Unsaved reply stays intact" } });

    for (const [, key] of errors) {
      view.onNotice.mockClear();
      fireEvent.click(pinButton);
      const expected = catalogue.en[key];
      expect(expected).toBeTruthy();
      await waitFor(() => expect(view.onNotice).toHaveBeenCalledWith(expected));
      expect(view.onNotice).not.toHaveBeenCalledWith(catalogue.en["channelControls.pinPermissionClosed"]);
      expect(within(dialog).getByRole("alert")).toHaveTextContent(expected);
      expect(screen.getByRole("dialog", { name: "Overtime roster" })).toBe(dialog);
      expect(within(dialog).getByRole("textbox")).toHaveValue("Unsaved reply stays intact");
    }
  });

  it("ignores a late 42501 pin refusal after switching to a document draft", async () => {
    let rejectPin;
    const { rpc } = makeChannelControlsClient(() => new Promise((resolve) => {
      rejectPin = () => resolve({ data: null, error: { code: "42501", message: "staff role required", details: null, hint: null } });
    }));
    const view = renderHub(makeHubData(), { channelControlsClient: { rpc } }, "en");

    fireEvent.click(screen.getByRole("button", { name: /Overtime roster/ }));
    const threadDialog = await screen.findByRole("dialog", { name: "Overtime roster" });
    fireEvent.click(await within(threadDialog).findByRole("button", { name: catalogue.en["channelControls.pin"] }));
    fireEvent.click(within(threadDialog).getByRole("button", { name: catalogue.en["dialogs.close"] }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Overtime roster" })).toBeNull());

    fireEvent.click(screen.getByRole("button", { name: catalogue.en["hub.tab.library"] }));
    fireEvent.click(screen.getByRole("button", { name: /Shift handbook/ }));
    fireEvent.click(within(await screen.findByRole("dialog", { name: "Shift handbook" })).getByRole("button", { name: "Edit" }));
    const editDialog = await screen.findByRole("dialog", { name: "Edit document" });
    const titleInput = within(editDialog).getByDisplayValue("Shift handbook");
    fireEvent.change(titleInput, { target: { value: "Unsaved handbook edit" } });

    await act(async () => { rejectPin(); });
    expect(screen.getByRole("dialog", { name: "Edit document" })).toBeInTheDocument();
    expect(within(editDialog).getByDisplayValue("Unsaved handbook edit")).toBeInTheDocument();
    expect(view.onNotice).not.toHaveBeenCalledWith(catalogue.en["channelControls.pinPermissionClosed"]);
  });

  it("preserves status, message, code, details, hint, and prototype on frozen setPinned errors", async () => {
    const frozenPlain = Object.freeze({ code: "42501", message: "staff role required", details: "d", hint: "h" });
    const frozenErr = Object.freeze(Object.assign(new Error("The operation timed out"), { name: "TimeoutError", code: "57014", details: "t", hint: "retry" }));
    const rpc = vi.fn()
      .mockResolvedValueOnce({ status: 403, data: null, error: frozenPlain })
      .mockResolvedValueOnce({ status: 503, data: null, error: frozenErr });
    const api = createChannelControlsApi({ rpc });

    await expect(api.setPinned("thread-a", true)).rejects.toMatchObject({
      code: "42501", message: "staff role required", details: "d", hint: "h", status: 403,
    });
    expect(frozenPlain.status).toBeUndefined();

    let caught;
    try { await api.setPinned("thread-a", true); } catch (error) { caught = error; }
    expect(caught).toBeInstanceOf(Error);
    expect({ name: caught.name, message: caught.message, code: caught.code, details: caught.details, hint: caught.hint, status: caught.status }).toEqual({
      name: "TimeoutError", message: "The operation timed out", code: "57014", details: "t", hint: "retry", status: 503,
    });
    expect(frozenErr.status).toBeUndefined();
  });

  it.each([
    [400, "P0002", "thread unavailable"],
    [400, "22023", "space unavailable"],
  ])("closes thread dialog with unavailable copy on %s %s pin refusal", async (status, code, message) => {
    const { rpc } = makeChannelControlsClient(
      async () => ({ status, data: null, error: { code, message, details: null, hint: null } }),
    );
    const view = renderHub(makeHubData(), { channelControlsClient: { rpc } }, "en");

    fireEvent.click(screen.getByRole("button", { name: /Overtime roster/ }));
    const dialog = await screen.findByRole("dialog", { name: "Overtime roster" });
    fireEvent.click(await within(dialog).findByRole("button", { name: catalogue.en["channelControls.pin"] }));

    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Overtime roster" })).toBeNull());
    expect(screen.getByRole("alert")).toHaveTextContent(catalogue.en["hub.threadClosedUnavailable"]);
    expect(view.onNotice).toHaveBeenCalledWith(catalogue.en["hub.threadClosedUnavailable"]);
  });
});

// ---------------------------------------------------------------------------
// 2. CampaignsView — confirm dialog on list refresh & 22023/42501 refusal
// ---------------------------------------------------------------------------
describe("CampaignsView stale confirm dialog (#14488)", () => {
  const future = new Date(Date.now() + 7 * 86400000).toISOString();
  const past = new Date(Date.now() - 10 * 60000).toISOString();
  const draftCampaign = {
    id: "camp-1",
    kind: "ballot",
    scope: "chapter",
    chapterId: "ch-1",
    titleEn: "Contract vote",
    titleEs: "Votación del contrato",
    closesAt: future,
    quorumTarget: 25,
    state: "draft",
    active: false,
    options: [
      { id: "o1", labelEn: "Yes", labelEs: "Sí", orderIndex: 1 },
      { id: "o2", labelEn: "No", labelEs: "No", orderIndex: 2 },
    ],
  };
  const openCampaign = { ...draftCampaign, id: "camp-open", titleEn: "Open vote", titleEs: "Votación abierta", state: "open", active: true };

  function renderCampaigns(api, lang = "en") {
    const build = (nextApi = api, nextLang = lang) => (
      <LanguageProvider lang={nextLang}><CampaignsView api={nextApi} /></LanguageProvider>
    );
    const view = render(build());
    return { ...view, rebuild: build };
  }

  it.each(["en", "es"])("closes confirm dialog when a registry refresh omits the campaign (%s)", async (lang) => {
    const api1 = { load: vi.fn().mockResolvedValue({ campaigns: [draftCampaign], canManageChapter: true, canManageUnion: false }), publish: vi.fn(), delete: vi.fn() };
    const api2 = { ...api1, load: vi.fn().mockResolvedValue({ campaigns: [], canManageChapter: true, canManageUnion: false }) };
    const view = renderCampaigns(api1, lang);

    fireEvent.click(await screen.findByRole("button", { name: /^(Publish|Publicar) / }));
    expect(screen.getByRole("dialog")).toBeInTheDocument();

    view.rerender(view.rebuild(api2, lang));
    await waitFor(() => expect(view.container.querySelector(".cam-live")).toHaveTextContent(catalogue[lang]["campaigns.confirmClosedUnavailable"]));
    fireEvent.transitionEnd(view.container.querySelector(".cam-dialog-layer"));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("closes confirm dialog when a registry refresh changes state or revokes chapter/union permission", async () => {
    const api1 = { load: vi.fn().mockResolvedValue({ campaigns: [draftCampaign, openCampaign], canManageChapter: true, canManageUnion: true }), publish: vi.fn(), close: vi.fn(), delete: vi.fn() };
    const view = renderCampaigns(api1);

    // State changes from draft -> open while Publish confirm is open
    fireEvent.click(await screen.findByRole("button", { name: /^Publish Contract vote/ }));
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    const apiStateChanged = { ...api1, load: vi.fn().mockResolvedValue({ campaigns: [{ ...draftCampaign, state: "open", active: true }, openCampaign], canManageChapter: true, canManageUnion: true }) };
    view.rerender(view.rebuild(apiStateChanged));
    await waitFor(() => expect(view.container.querySelector(".cam-live")).toHaveTextContent(catalogue.en["campaigns.refusal.unavailable"]));
    fireEvent.transitionEnd(view.container.querySelector(".cam-dialog-layer"));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    // Permission revoked while Close confirm is open
    fireEvent.click(screen.getByRole("button", { name: /^Close voting: Open vote/ }));
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    const apiRevoked = { ...api1, load: vi.fn().mockResolvedValue({ campaigns: [openCampaign], canManageChapter: false, canManageUnion: false }) };
    view.rerender(view.rebuild(apiRevoked));
    await waitFor(() => expect(view.container.querySelector(".cam-live")).toHaveTextContent(catalogue.en["campaigns.confirmClosedPermission"]));
    fireEvent.transitionEnd(view.container.querySelector(".cam-dialog-layer"));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    // Publish close date passes on refresh while Publish confirm is open
    const apiDraft = { ...api1, load: vi.fn().mockResolvedValue({ campaigns: [draftCampaign, openCampaign], canManageChapter: true, canManageUnion: false }) };
    view.rerender(view.rebuild(apiDraft));
    fireEvent.click(await screen.findByRole("button", { name: /^Publish Contract vote/ }));
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    const apiExpired = { ...api1, load: vi.fn().mockResolvedValue({ campaigns: [{ ...draftCampaign, closesAt: past }, openCampaign], canManageChapter: true, canManageUnion: false }) };
    view.rerender(view.rebuild(apiExpired));
    await waitFor(() => expect(view.container.querySelector(".cam-live")).toHaveTextContent(catalogue.en["campaigns.closeDatePassed"]));
    fireEvent.transitionEnd(view.container.querySelector(".cam-dialog-layer"));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    // Archive draft confirm closes when campaign changes from draft -> open, and Close confirm closes when open -> closed
    fireEvent.click(screen.getByRole("button", { name: /^Archive draft Contract vote/ }));
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    const apiNowOpen = { ...api1, load: vi.fn().mockResolvedValue({ campaigns: [{ ...draftCampaign, state: "open" }, openCampaign], canManageChapter: true, canManageUnion: false }) };
    view.rerender(view.rebuild(apiNowOpen));
    await waitFor(() => expect(view.container.querySelector(".cam-live")).toHaveTextContent(catalogue.en["campaigns.refusal.unavailable"]));
    fireEvent.transitionEnd(view.container.querySelector(".cam-dialog-layer"));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    fireEvent.click(screen.getByRole("button", { name: /^Close voting: Open vote/ }));
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    const apiNowClosed = { ...api1, load: vi.fn().mockResolvedValue({ campaigns: [{ ...openCampaign, state: "closed" }], canManageChapter: true, canManageUnion: false }) };
    view.rerender(view.rebuild(apiNowClosed));
    await waitFor(() => expect(view.container.querySelector(".cam-live")).toHaveTextContent(catalogue.en["campaigns.refusal.unavailable"]));
  });

  it("keeps confirm dialog open on shared-demo-practice-only or authentication-required 42501 refusal", async () => {
    const api = {
      load: vi.fn().mockResolvedValue({ campaigns: [draftCampaign], canManageChapter: true, canManageUnion: false }),
      publish: vi.fn()
        .mockRejectedValueOnce(refusal("42501", "practice", { hint: "shared-demo-practice-only" }))
        .mockRejectedValueOnce(refusal("42501", "authentication required")),
    };
    renderCampaigns(api);
    fireEvent.click(await screen.findByRole("button", { name: /^Publish Contract vote/ }));
    const dialog = screen.getByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Publish now" }));
    await waitFor(() => expect(within(dialog).getByRole("alert")).toHaveTextContent(catalogue.en["campaigns.saveError"]));
    expect(screen.getByRole("dialog")).toBeInTheDocument();

    fireEvent.click(within(dialog).getByRole("button", { name: "Publish now" }));
    await waitFor(() => expect(api.publish).toHaveBeenCalledTimes(2));
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });

  it("keeps confirm dialog open across a routine refresh and renders the updated campaign summary", async () => {
    const later = new Date(Date.now() + 10 * 86400000).toISOString();
    const api1 = { load: vi.fn().mockResolvedValue({ campaigns: [draftCampaign], canManageChapter: true, canManageUnion: false }), publish: vi.fn() };
    const updated = {
      ...draftCampaign,
      titleEn: "Updated contract vote",
      closesAt: later,
      quorumTarget: 30,
      options: [...draftCampaign.options, { id: "o3", labelEn: "Abstain", labelEs: "Abstenerse", orderIndex: 3 }],
    };
    const api2 = { ...api1, load: vi.fn().mockResolvedValue({ campaigns: [updated], canManageChapter: true, canManageUnion: false }) };
    const view = renderCampaigns(api1);

    const summaryValue = (dialog, label) => {
      const dt = [...dialog.querySelectorAll(".cam-summary dt")].find((node) => node.textContent === label);
      return dt?.nextElementSibling?.textContent ?? "";
    };

    fireEvent.click(await screen.findByRole("button", { name: /^Publish Contract vote/ }));
    const dialog = screen.getByRole("dialog");
    expect(summaryValue(dialog, catalogue.en["campaigns.summary.campaign"])).toBe("Contract vote");
    expect(summaryValue(dialog, catalogue.en["campaigns.quorum"])).toBe("25 eligible workers");
    expect(summaryValue(dialog, catalogue.en["campaigns.options"])).toBe("2");
    const initialCloses = summaryValue(dialog, catalogue.en["campaigns.summary.closes"]);

    view.rerender(view.rebuild(api2));
    await waitFor(() => expect(summaryValue(dialog, catalogue.en["campaigns.summary.campaign"])).toBe("Updated contract vote"));
    expect(summaryValue(dialog, catalogue.en["campaigns.quorum"])).toBe("30 eligible workers");
    expect(summaryValue(dialog, catalogue.en["campaigns.options"])).toBe("3");
    expect(summaryValue(dialog, catalogue.en["campaigns.summary.closes"])).not.toBe(initialCloses);
    expect(view.container.querySelector(".cam-dialog-layer")).not.toHaveAttribute("data-state", "closing");
  });

  it.each(["en", "es"])("closes confirm dialog and requires fresh confirmation when audience scope changes (%s)", async (lang) => {
    const publish = vi.fn();
    const api1 = { load: vi.fn().mockResolvedValue({ campaigns: [draftCampaign], canManageChapter: true, canManageUnion: true }), publish };
    const unionDraft = { ...draftCampaign, scope: "union", chapterId: null };
    const api2 = { ...api1, load: vi.fn().mockResolvedValue({ campaigns: [unionDraft], canManageChapter: true, canManageUnion: true }) };
    const view = renderCampaigns(api1, lang);

    fireEvent.click(await screen.findByRole("button", { name: /^(Publish|Publicar) / }));
    expect(screen.getByRole("dialog")).toHaveTextContent(catalogue[lang]["campaigns.scope.chapterAudience"]);

    view.rerender(view.rebuild(api2, lang));
    const expected = catalogue[lang]["campaigns.confirmClosedAudience"];
    expect(expected).toBeTruthy();
    await waitFor(() => expect(view.container.querySelector(".cam-dialog-layer")).toHaveAttribute("data-state", "closing"));
    const live = view.container.querySelector(".cam-live");
    // The line sits under the list's heading, inside the section the open window hides.
    expect(live.closest("[aria-hidden='true']")).not.toBeNull();
    expect(live).toBeEmptyDOMElement();
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: catalogue[lang]["campaigns.confirm.publish.button"] }));
    expect(publish).not.toHaveBeenCalled();
    fireEvent.transitionEnd(view.container.querySelector(".cam-dialog-layer"));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(live.closest("[aria-hidden='true'], [inert]")).toBeNull();
    await waitFor(() => expect(live).toHaveTextContent(expected));

    fireEvent.click(screen.getByRole("button", { name: /^(Publish|Publicar) / }));
    expect(screen.getByRole("dialog")).toHaveTextContent(catalogue[lang]["campaigns.scope.unionAudience"]);
  });

  it("closes confirm dialog when target chapterId changes within chapter scope", async () => {
    const api1 = { load: vi.fn().mockResolvedValue({ campaigns: [draftCampaign], canManageChapter: true, canManageUnion: true }), publish: vi.fn() };
    const otherChapterDraft = { ...draftCampaign, chapterId: "ch-2" };
    const api2 = { ...api1, load: vi.fn().mockResolvedValue({ campaigns: [otherChapterDraft], canManageChapter: true, canManageUnion: true }) };
    const view = renderCampaigns(api1, "en");

    fireEvent.click(await screen.findByRole("button", { name: /^Publish Contract vote/ }));
    expect(screen.getByRole("dialog")).toBeInTheDocument();

    view.rerender(view.rebuild(api2, "en"));
    const expected = catalogue.en["campaigns.confirmClosedAudience"];
    expect(expected).toBeTruthy();
    await waitFor(() => expect(view.container.querySelector(".cam-dialog-layer")).toHaveAttribute("data-state", "closing"));
    fireEvent.transitionEnd(view.container.querySelector(".cam-dialog-layer"));
    await waitFor(() => expect(view.container.querySelector(".cam-live")).toHaveTextContent(expected));
    expect(api1.publish).not.toHaveBeenCalled();
  });

  it.each([
    ["22023", "campaigns.refusal.unavailable"],
    ["42501", "campaigns.confirmClosedPermission"],
  ])("closes confirm dialog and reloads registry when transitionNow fails with %s", async (code, key) => {
    const api = {
      load: vi.fn().mockResolvedValue({ campaigns: [draftCampaign], canManageChapter: true, canManageUnion: false }),
      publish: vi.fn().mockRejectedValue(refusal(code, "campaign not found")),
    };
    const view = renderCampaigns(api);
    fireEvent.click(await screen.findByRole("button", { name: /^Publish Contract vote/ }));
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Publish now" }));

    await waitFor(() => expect(view.container.querySelector(".cam-live")).toHaveTextContent(catalogue.en[key]));
    fireEvent.transitionEnd(view.container.querySelector(".cam-dialog-layer"));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    // When the page opened, the look before the publish, and again after it.
    expect(api.load).toHaveBeenCalledTimes(3);
  });
});

// ---------------------------------------------------------------------------
// 3. TasksView — tasks.confirmTask on same-chapter data.tasks refresh
// ---------------------------------------------------------------------------
describe("TasksView stale delete confirm dialog (#14488)", () => {
  const task1 = {
    id: "task-1",
    number: 1,
    title: "Draft leaflet",
    description: "",
    status: "backlog",
    priority: "medium",
    workstream: "Organizing",
    createdBy: "member-1",
    assigneeId: null,
    assigneeIds: [],
    assigneeName: "",
    assigneeNames: [],
    startDate: null,
    dueDate: null,
    progress: 0,
    blocked: false,
    milestone: false,
    updatedAt: "2026-10-01T12:00:00Z",
  };
  const task2 = { ...task1, id: "task-2", number: 2, title: "Book room" };

  function makeTasksData(tasks = [task1, task2]) {
    return {
      member: { id: "member-1", organizationId: "org-1", chapterId: "ch-1", chapterName: "North Campaign", fullName: "Worker Voice" },
      roles: ["steward"],
      workstreams: [{ id: "ws-1", name: "Organizing" }],
      tasks,
      taskMessages: [],
      taskAssignees: [],
      taskDependencies: [],
    };
  }

  function renderTasks(data = makeTasksData(), extraProps = {}, lang = "en") {
    const build = (nextData = data, nextLang = lang) => (
      <LanguageProvider lang={nextLang}>
        <TasksView
          data={nextData}
          staffAccess
          onCreateTask={vi.fn()}
          onUpdateTask={vi.fn()}
          onMoveTask={vi.fn()}
          onDeleteTask={vi.fn().mockResolvedValue({})}
          onSendTaskMessage={vi.fn()}
          {...extraProps}
        />
      </LanguageProvider>
    );
    const view = render(build());
    return { ...view, rebuild: build };
  }

  async function openTaskDeleteConfirm(lang = "en") {
    fireEvent.click(screen.getByText("Draft leaflet"));
    const modal = await screen.findByRole("dialog");
    fireEvent.click(within(modal).getByRole("button", { name: catalogue[lang]["tasks.delete"] }));
    return screen.findByRole("alertdialog");
  }

  it.each(["en", "es"])("closes confirmTask and announces when a same-chapter data.tasks refresh drops the task (%s)", async (lang) => {
    const view = renderTasks(makeTasksData(), {}, lang);
    const confirmDialog = await openTaskDeleteConfirm(lang);
    expect(confirmDialog).toBeInTheDocument();

    // Refresh drops task-1 while keeping same chapter scope
    view.rerender(view.rebuild(makeTasksData([task2]), lang));

    await waitFor(() => expect(deviceParityValue("tasks.confirmTask")).toBeNull());
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent(catalogue[lang]["tasks.deleteClosedUnavailable"]));
    // Buttons disable immediately during exit transition and alertdialog unmounts on transition end
    const backdrop = view.container.querySelector(".task-editor-backdrop");
    if (backdrop) {
      expect(within(confirmDialog).getByRole("button", { name: catalogue[lang]["tasks.removeIt"] })).toBeDisabled();
      fireEvent.transitionEnd(backdrop);
    }
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  });

  it("keeps confirmTask open on a routine same-chapter data.tasks refresh that retains the task", async () => {
    const view = renderTasks(makeTasksData());
    const confirmDialog = await openTaskDeleteConfirm("en");
    expect(confirmDialog).toBeInTheDocument();

    const updatedTask1 = { ...task1, title: "Draft leaflet (updated)" };
    view.rerender(view.rebuild(makeTasksData([updatedTask1, task2]), "en"));

    expect(screen.getByRole("alertdialog")).toBeInTheDocument();
    expect(within(screen.getByRole("alertdialog")).getByRole("button", { name: catalogue.en["tasks.removeIt"] })).not.toBeDisabled();
    expect(deviceParityValue("tasks.confirmTask")).toMatchObject({ id: "task-1" });
    expect(screen.queryByText(catalogue.en["tasks.deleteClosedUnavailable"])).toBeNull();
  });

  it("does not emit the unavailable notice during an active local delete", async () => {
    let resolveDelete;
    const onDeleteTask = vi.fn(() => new Promise((resolve) => { resolveDelete = resolve; }));
    renderTasks(makeTasksData(), { onDeleteTask });
    const confirmDialog = await openTaskDeleteConfirm("en");

    fireEvent.click(within(confirmDialog).getByRole("button", { name: catalogue.en["tasks.removeIt"] }));
    await waitFor(() => expect(onDeleteTask).toHaveBeenCalledWith("task-1"));
    expect(screen.queryByText(catalogue.en["tasks.deleteClosedUnavailable"])).toBeNull();

    await act(async () => { resolveDelete({}); });
    expect(screen.queryByText(catalogue.en["tasks.deleteClosedUnavailable"])).toBeNull();
  });
});
