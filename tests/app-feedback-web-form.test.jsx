// #13905 area 3: the website's App feedback form on Member voice.
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { KeptDraftsProvider, useKeeper } from "../src/lib/keptDrafts.jsx";
import { catalogue, loadLanguage } from "../src/lib/i18n.js";
import { AppFeedbackEntry } from "../src/features/appFeedback/AppFeedbackEntry.jsx";
import { readAppFeedbackContext, readMyAppFeedback, sendAppFeedback } from "../src/features/appFeedback/appFeedbackSender.js";
import { webFeedbackDetails } from "../src/features/appFeedback/webFeedbackDetails.js";

const ORG = "a9000000-0000-4000-8000-000000000001";
const publication = vi.hoisted(() => vi.fn(async () => true));
vi.mock("../src/features/appFeedback/feedbackTransport.js", () => ({
  // Like the real transport: a final check, then the dispatch report.
  postFeedback: async (client, action, args, _files, _origin, isCurrent = () => true, onDispatch = () => {}) => {
    if (!isCurrent()) return { error: { code: "42501", message: "feedback unavailable" }, status: 403 };
    onDispatch();
    const answer = await client.rpc(action, args);
    if (!isCurrent()) throw new Error("Feedback visit changed");
    return answer;
  },
}));
vi.mock("../src/features/appFeedback/appFeedbackPublication.js", () => ({ appFeedbackPublished: publication }));
const SCOPE = { organizationId: ORG, chapterId: "cedar", role: "member" };
const KEYS = ["0b0c3a3e-7c1e-4f37-9a39-6b5f0f6c0001", "0b0c3a3e-7c1e-4f37-9a39-6b5f0f6c0002"];
const CONTEXT = { role: "member", union: "Tamarack Workers", replyName: "Ana Ríos", replyEmail: "ana@example.test" };
const ROW = { id: "edbf6831-75c3-441b-8cc4-cf843681fd69", body: "The calendar is hard to find.", createdAt: "2026-12-10T20:00:00Z", readAt: null };
const ROW2 = { id: "948b6351-d08d-4e45-a2af-75c10cbd82b5", body: "Thanks for the dark mode.", createdAt: "2026-12-09T20:00:00Z", readAt: "2026-12-10T01:00:00Z" };
const ok = (data) => ({ data, error: null });
const pgError = (code, message = "refused") => ({ data: null, error: { code, message } });

function makeClient({ destination = () => ok("developers"), context = ok({ released: true, context: CONTEXT }), mine = () => ok({ released: true, rows: [ROW], hasOlder: false }), send = () => ok({ id: ROW.id, createdAt: ROW.createdAt }) } = {}) {
  return {
    rpc: vi.fn(async (name, args) => {
      if (name === "get_app_feedback_destination") return destination();
      if (name === "get_my_app_feedback_context") return typeof context === "function" ? context(args) : context;
      if (name === "get_my_app_feedback") return mine(args);
      if (name === "send_app_feedback") return send(args);
      throw new Error(`unexpected ${name}`);
    }),
  };
}

function renderEntry(client, { lang = "en", makeKey } = {}) {
  let next = 0;
  const key = makeKey ?? (() => KEYS[next++]);
  return render(<LanguageProvider lang={lang}><AppFeedbackEntry client={client} scope={SCOPE} timeZone="America/New_York" makeKey={key} /></LanguageProvider>);
}

async function openForm(name = "App feedback") {
  fireEvent.click(await screen.findByRole("button", { name }));
  return screen.findByRole("dialog");
}

const sends = (client) => client.rpc.mock.calls.filter(([name]) => name === "send_app_feedback").map(([, args]) => args);

beforeAll(async () => { await loadLanguage("es"); });

describe("App feedback on Worker voice (website)", () => {
  it("protects the pending feedback answer and retry key from restored draft discard", async () => {
    const pending = Promise.withResolvers();
    const client = makeClient({ send: vi.fn().mockReturnValueOnce(pending.promise).mockResolvedValue(ok({ id: ROW.id })) });
    const key = vi.fn().mockReturnValueOnce(KEYS[0]).mockReturnValue(KEYS[1]);
    let keeper;
    function Page({ away }) {
      keeper = useKeeper("member");
      return <KeptDraftsProvider keeper={keeper}>
        {!away && <AppFeedbackEntry client={client} scope={SCOPE} makeKey={key} />}
      </KeptDraftsProvider>;
    }
    const { rerender } = render(<Page />);
    const first = within(await openForm());
    fireEvent.change(first.getByLabelText("Your feedback"), { target: { value: "Keep my retry" } });
    fireEvent.click(first.getByRole("button", { name: "Send feedback" }));
    await waitFor(() => expect(sends(client)).toHaveLength(1));
    rerender(<Page away />);
    rerender(<Page />);
    const restored = within(await openForm());
    expect(restored.getByLabelText("Your feedback")).toHaveValue("Keep my retry");
    expect(keeper.hasRestored()).toBe(false);
    await act(async () => pending.resolve(ok(null)));
    await restored.findByText(/We could not confirm your feedback was sent/u);
    fireEvent.click(restored.getByRole("button", { name: "Send feedback" }));
    await restored.findByText("Sent. Thank you.");
    expect(sends(client).map(({ p_client_key }) => p_client_key)).toEqual([KEYS[0], KEYS[0]]);
  });

  it("invalidates a proof still pending across closing and reopening the same mounted dialog", async () => {
    const client = makeClient();
    renderEntry(client);
    const dialog = await openForm();
    await within(dialog).findByText(ROW.body);
    const proof = Promise.withResolvers();
    publication.mockReturnValueOnce(proof.promise);
    fireEvent.change(within(dialog).getByLabelText("Your feedback"), { target: { value: "Keep this" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Send feedback" }));
    fireEvent.click(within(dialog).getByRole("button", { name: /close/iu }));
    const reopened = await openForm();
    await act(async () => proof.resolve(true));
    expect(sends(client)).toHaveLength(0);
    expect(within(reopened).getByLabelText("Your feedback")).toHaveValue("Keep this");
    // Nothing had left, so nothing is said to be uncertain.
    expect(within(reopened).queryByText(/could not confirm/u)).toBeNull();
    fireEvent.click(within(reopened).getByRole("button", { name: "Send feedback" }));
    await within(reopened).findByText("Sent. Thank you.");
    expect(sends(client)).toHaveLength(1);
  });

  it("preserves the uncertain key and editable words when proof is lost until a successful retry", async () => {
    const send = vi.fn().mockResolvedValueOnce(ok(null)).mockResolvedValue(ok({ id: ROW.id }));
    const client = makeClient({ send });
    renderEntry(client);
    const dialog = await openForm();
    const form = within(dialog);
    await form.findByText(ROW.body);
    fireEvent.change(form.getByLabelText("Your feedback"), { target: { value: "Keep these words" } });
    fireEvent.click(form.getByRole("button", { name: "Send feedback" }));
    await form.findByText(/We could not confirm/u);
    publication.mockResolvedValueOnce(false).mockResolvedValueOnce(false);
    fireEvent.click(form.getByRole("button", { name: "Send feedback" }));
    await form.findByText("App feedback could not be loaded.");
    expect(form.getByLabelText("Your feedback")).toHaveValue("Keep these words");
    expect(form.getByRole("button", { name: "Send feedback" })).toHaveAttribute("aria-disabled", "true");
    fireEvent.click(form.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(form.queryByText("App feedback could not be loaded.")).toBeNull());
    fireEvent.click(form.getByRole("button", { name: "Send feedback" }));
    await form.findByText("Sent. Thank you.");
    expect(sends(client).map(row => row.p_client_key)).toEqual([KEYS[0], KEYS[0]]);
  });
  it("offers recovery, not a sender, if the retired topic's replacement is unavailable", async () => {
    for (const context of [ok({ released: false }), pgError("42501"), pgError("XX000"), ok({ released: true, context: { ...CONTEXT, role: "steward" } })]) {
      const client = makeClient({ context });
      const { container, unmount } = renderEntry(client);
      await waitFor(() => expect(client.rpc).toHaveBeenCalledWith("get_my_app_feedback_context", { p_organization_id: ORG, p_chapter_id: "cedar", p_role: "member" }));
      await act(async () => {});
      expect(within(container).queryByRole("button", { name: "App feedback" })).toBeNull();
      expect(within(container).getByRole("button", { name: "Try again" })).toBeTruthy();
      unmount();
    }
  });

  it("says who reads it and shows what goes with the words before sending", async () => {
    const client = makeClient();
    renderEntry(client);
    expect(await screen.findByText(/goes to Union Ground, who make it, not to your campaign/u)).toBeInTheDocument();
    const dialog = await openForm();
    expect(within(dialog).getByText("Union Ground, who make the app, read this. It does not go to your campaign.")).toBeInTheDocument();
    const details = webFeedbackDetails("en");
    expect(within(dialog).getByText("Worker voice")).toBeInTheDocument();
    expect(within(dialog).getByText(details.appVersion)).toBeInTheDocument();
    expect(within(dialog).getByText("English")).toBeInTheDocument();
    expect(within(dialog).getByText("Worker")).toBeInTheDocument();
    expect(within(dialog).getByText("Tamarack Workers")).toBeInTheDocument();
    expect(within(dialog).getByText("Nothing else from your workspace is sent.")).toBeInTheDocument();
    // The reply switch starts off and names what stays hidden.
    expect(within(dialog).getByRole("switch", { name: "The developers may reply to me" })).toHaveAttribute("aria-checked", "false");
    expect(within(dialog).getByText("Your name and email are not shown to the developers.")).toBeInTheDocument();
    // The person's own list, with its read state, is in the form.
    expect(await within(dialog).findByText(ROW.body)).toBeInTheDocument();
    expect(within(dialog).getByText("Not read yet")).toBeInTheDocument();
  });

  it("sends the words with the shown details and no name until a reply is allowed", async () => {
    const client = makeClient();
    renderEntry(client);
    const dialog = await openForm();
    const send = within(dialog).getByRole("button", { name: "Send feedback" });
    expect(send).toHaveAttribute("aria-disabled", "true");
    fireEvent.change(within(dialog).getByRole("textbox", { name: "Your feedback" }), { target: { value: "  The search is slow.  " } });
    fireEvent.click(within(dialog).getByRole("switch", { name: "The developers may reply to me" }));
    expect(within(dialog).getByText("Your name and account email go with it, and a reply comes by email: Ana Ríos, ana@example.test.")).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("button", { name: "Send feedback" }));
    expect(await within(dialog).findByText("Sent. Thank you.")).toBeInTheDocument();
    const details = webFeedbackDetails("en");
    expect(sends(client)).toEqual([{
      p_body: "The search is slow.", p_screen: "Member voice", p_platform: "web", p_app_version: details.appVersion,
      p_device: details.device, p_system: details.system, p_browser: details.browser, p_language: "en",
      p_organization_id: ORG, p_chapter_id: "cedar", p_role: "member", p_reply_allowed: true, p_client_key: KEYS[0],
    }]);
    fireEvent.click(within(dialog).getByRole("button", { name: "Send more feedback" }));
    expect(within(dialog).getByRole("textbox", { name: "Your feedback" })).toHaveValue("");
    expect(within(dialog).getByRole("switch", { name: "The developers may reply to me" })).toHaveAttribute("aria-checked", "false");
  });

  it("keeps the switch off with its reason when the account has no contact", async () => {
    const client = makeClient({ context: ok({ released: true, context: { ...CONTEXT, replyEmail: null } }) });
    renderEntry(client);
    const dialog = await openForm();
    expect(within(dialog).getByRole("switch", { name: "The developers may reply to me" })).toBeDisabled();
    expect(within(dialog).getByText("Your account has no name or email for a reply.")).toBeInTheDocument();
  });

  it("resends an unconfirmed send under the same key and says when it was already kept", async () => {
    const answers = [{ data: null, error: { message: "Failed to fetch", code: "" } }, pgError("22023", "feedback key belongs to a different request")];
    const client = makeClient({ send: () => answers.shift() });
    renderEntry(client);
    const dialog = await openForm();
    fireEvent.change(within(dialog).getByRole("textbox", { name: "Your feedback" }), { target: { value: "Hard to find the calendar." } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Send feedback" }));
    expect(await within(dialog).findByText(/We could not confirm your feedback was sent/u)).toBeInTheDocument();
    expect(within(dialog).getByRole("textbox", { name: "Your feedback" })).toHaveValue("Hard to find the calendar.");
    fireEvent.click(within(dialog).getByRole("button", { name: "Send feedback" }));
    expect(await within(dialog).findByText("Your earlier try was sent, so it was not sent again. Thank you.")).toBeInTheDocument();
    const [first, second] = sends(client);
    expect(second).toEqual(first);
    expect(first.p_client_key).toBe(KEYS[0]);
  });

  it("a changed word after an unconfirmed send is a new request with a new key", async () => {
    const answers = [{ data: null, error: null }, ok({ id: ROW.id })];
    const client = makeClient({ send: () => answers.shift() });
    renderEntry(client);
    const dialog = await openForm();
    const box = within(dialog).getByRole("textbox", { name: "Your feedback" });
    fireEvent.change(box, { target: { value: "First words." } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Send feedback" }));
    await within(dialog).findByText(/We could not confirm/u);
    fireEvent.change(box, { target: { value: "Second words." } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Send feedback" }));
    await within(dialog).findByText("Sent. Thank you.");
    expect(sends(client).map((args) => args.p_client_key)).toEqual(KEYS);
  });

  it("names a refusal, keeps the words and reads the context again", async () => {
    const client = makeClient({ send: () => pgError("42501") });
    renderEntry(client);
    const dialog = await openForm();
    fireEvent.change(within(dialog).getByRole("textbox", { name: "Your feedback" }), { target: { value: "Words." } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Send feedback" }));
    expect(await within(dialog).findByText(/Your feedback was not sent: app feedback is not available right now/u)).toBeInTheDocument();
    expect(within(dialog).getByRole("textbox", { name: "Your feedback" })).toHaveValue("Words.");
    await waitFor(() => expect(client.rpc.mock.calls.filter(([name]) => name === "get_my_app_feedback_context")).toHaveLength(2));
  });

  it("after an unconfirmed send, a refused retry says the earlier try may have been sent, and a failed reread is named", async () => {
    const answers = [{ data: null, error: null }, pgError("42501")];
    const contexts = [ok({ released: true, context: CONTEXT }), pgError("XX000"), ok({ released: true, context: CONTEXT })];
    const client = makeClient({ send: () => answers.shift(), context: () => contexts.shift() });
    renderEntry(client);
    const dialog = await openForm();
    fireEvent.change(within(dialog).getByRole("textbox", { name: "Your feedback" }), { target: { value: "Words." } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Send feedback" }));
    await within(dialog).findByText(/We could not confirm/u);
    fireEvent.click(within(dialog).getByRole("button", { name: "Send feedback" }));
    expect(await within(dialog).findByText(/It could not be sent again.*App feedback is not available right now\./u)).toBeInTheDocument();
    expect(await within(dialog).findByText("App feedback could not be loaded.")).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(within(dialog).queryByText("App feedback could not be loaded.")).not.toBeInTheDocument());
    // The earlier try's key is kept for the next send.
    expect(new Set(sends(client).map((args) => args.p_client_key))).toEqual(new Set([KEYS[0]]));
  });

  it("names a refused retry for want of a reply contact and starts the next send fresh", async () => {
    const answers = [{ data: null, error: null }, pgError("22023", "account reply contact is unavailable"), ok({ id: ROW.id })];
    const client = makeClient({ send: () => answers.shift() });
    renderEntry(client);
    const dialog = await openForm();
    fireEvent.change(within(dialog).getByRole("textbox", { name: "Your feedback" }), { target: { value: "Words." } });
    fireEvent.click(within(dialog).getByRole("switch", { name: "The developers may reply to me" }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Send feedback" }));
    await within(dialog).findByText(/We could not confirm/u);
    fireEvent.click(within(dialog).getByRole("button", { name: "Send feedback" }));
    expect(await within(dialog).findByText(/It could not be sent again.*Your account has no name or email for a reply\./u)).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("button", { name: "Send feedback" }));
    await within(dialog).findByText("Sent. Thank you.");
    expect(sends(client).map((args) => args.p_client_key)).toEqual([KEYS[0], KEYS[0], KEYS[1]]);
  });

  it("names refused words and a browser that cannot make a key, keeping the words", async () => {
    const client = makeClient({ send: () => pgError("22023", "feedback or disclosed context is invalid") });
    const { unmount } = renderEntry(client);
    let dialog = await openForm();
    fireEvent.change(within(dialog).getByRole("textbox", { name: "Your feedback" }), { target: { value: "Words." } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Send feedback" }));
    expect(await within(dialog).findByText(/Your feedback was not sent as written/u)).toBeInTheDocument();
    unmount();
    renderEntry(makeClient(), { makeKey: () => null });
    dialog = await openForm();
    fireEvent.change(within(dialog).getByRole("textbox", { name: "Your feedback" }), { target: { value: "Words." } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Send feedback" }));
    expect(await within(dialog).findByText(/This browser could not start the send/u)).toBeInTheDocument();
    expect(within(dialog).getByRole("textbox", { name: "Your feedback" })).toHaveValue("Words.");
  });

  it("names a failed read of older feedback and keeps the newer page", async () => {
    const client = makeClient({ mine: (args) => args.p_before_id ? pgError("XX000") : ok({ released: true, rows: [ROW], hasOlder: true }) });
    renderEntry(client);
    const dialog = await openForm();
    fireEvent.click(await within(dialog).findByRole("button", { name: "Show older feedback" }));
    expect(await within(dialog).findByText("Older feedback could not be loaded.")).toBeInTheDocument();
    expect(within(dialog).getByText(ROW.body)).toBeInTheDocument();
  });

  it("refuses words over the limit with its reason, counting characters as the server does", async () => {
    const client = makeClient();
    renderEntry(client);
    const dialog = await openForm();
    fireEvent.change(within(dialog).getByRole("textbox", { name: "Your feedback" }), { target: { value: "😀".repeat(4001) } });
    expect(within(dialog).getByText(/4,001 \/ 4,000/u)).toBeInTheDocument();
    const send = within(dialog).getByRole("button", { name: "Send feedback" });
    expect(send).toHaveAttribute("aria-disabled", "true");
    fireEvent.click(send);
    expect(sends(client)).toHaveLength(0);
  });

  const DEMO_LIMIT = { perSession: 5, allSessions: 200, hours: 24, retryAt: null };
  const RETRY_AT = "2099-01-01T15:30:00Z";

  // A demo server: after it refuses a send for the limit, its context says
  // the limit is full until that retry time, and free after it.
  function demoClient(answers, limit = DEMO_LIMIT) {
    let fullUntil = null;
    return makeClient({
      context: () => ok({ released: true, context: { ...CONTEXT, demo: true,
        limit: { ...limit, retryAt: fullUntil && Date.now() < Date.parse(fullUntil) ? fullUntil : limit.retryAt } } }),
      send: () => {
        const answer = answers.shift();
        if (answer?.error?.code === "54000") fullUntil = answer.error.details;
        return answer;
      },
    });
  }

  it("in the demo, says so and states the limits before sending, offers no reply switch, and names when to retry", async () => {
    const client = demoClient([ok({ id: ROW.id }), { data: null, error: { code: "54000", message: "demo feedback limit reached", details: RETRY_AT } }]);
    renderEntry(client);
    const dialog = await openForm();
    expect(within(dialog).getByText(/This is the demo, and your feedback really goes to Union Ground/u)).toBeInTheDocument();
    expect(within(dialog).getByText("In the demo, each visit can send 5 in any 24 hours, and the whole demo 200.")).toBeInTheDocument();
    expect(within(dialog).queryByRole("switch")).not.toBeInTheDocument();
    expect(within(dialog).queryByText(/Ana Ríos/u)).not.toBeInTheDocument();
    fireEvent.change(within(dialog).getByRole("textbox", { name: "Your feedback" }), { target: { value: "Demo words." } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Send feedback" }));
    await within(dialog).findByText("Sent. Thank you.");
    fireEvent.click(within(dialog).getByRole("button", { name: "Send more feedback" }));
    fireEvent.change(within(dialog).getByRole("textbox", { name: "Your feedback" }), { target: { value: "More demo words." } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Send feedback" }));
    expect(await within(dialog).findByText(/Your feedback was not sent: the demo's sending limit has been reached\. You can send again after .*2099.*\. Your words are still here\./u)).toBeInTheDocument();
    expect(within(dialog).getByRole("textbox", { name: "Your feedback" })).toHaveValue("More demo words.");
    // Until then Send is blocked with the same reason, and the words stay.
    const send = within(dialog).getByRole("button", { name: "Send feedback" });
    expect(send).toHaveAttribute("aria-disabled", "true");
    fireEvent.click(send);
    expect(sends(client).map((args) => args.p_reply_allowed)).toEqual([false, false]);
  });

  it("in the demo, blocks a full limit and offers only retry without stated limits", async () => {
    const client = makeClient({ context: ok({ released: true, context: { ...CONTEXT, demo: true, limit: { ...DEMO_LIMIT, retryAt: RETRY_AT } } }) });
    const { unmount } = renderEntry(client);
    const dialog = await openForm();
    fireEvent.change(within(dialog).getByRole("textbox", { name: "Your feedback" }), { target: { value: "Words kept." } });
    expect(within(dialog).getByRole("button", { name: "Send feedback" })).toHaveAttribute("aria-disabled", "true");
    fireEvent.click(within(dialog).getByRole("button", { name: "Send feedback" }));
    expect(sends(client)).toHaveLength(0);
    expect(within(dialog).getByRole("textbox", { name: "Your feedback" })).toHaveValue("Words kept.");
    unmount();
    const bare = makeClient({ context: ok({ released: true, context: { ...CONTEXT, demo: true } }) });
    const { container } = renderEntry(bare);
    await waitFor(() => expect(bare.rpc).toHaveBeenCalled());
    await act(async () => {});
    expect(within(container).queryByRole("button", { name: "App feedback" })).toBeNull();
    expect(within(container).getByRole("button", { name: "Try again" })).toBeTruthy();
  });

  it("in the demo, shows the server's numbers and the retry time on the group clock, and opens Send when the slot frees", async () => {
    const soon = new Date(Date.now() + 1200).toISOString();
    const contexts = [
      ok({ released: true, context: { ...CONTEXT, demo: true, limit: { perSession: 3, allSessions: 50, hours: 12, retryAt: soon } } }),
      ok({ released: true, context: { ...CONTEXT, demo: true, limit: { perSession: 3, allSessions: 50, hours: 12, retryAt: null } } }),
    ];
    const client = makeClient({ context: () => contexts.length > 1 ? contexts.shift() : contexts[0] });
    renderEntry(client);
    const dialog = await openForm();
    expect(within(dialog).getByText("In the demo, each visit can send 3 in any 12 hours, and the whole demo 50.")).toBeInTheDocument();
    fireEvent.change(within(dialog).getByRole("textbox", { name: "Your feedback" }), { target: { value: "Words kept." } });
    expect(within(dialog).getByRole("button", { name: "Send feedback" })).toHaveAttribute("aria-disabled", "true");
    // No typing or other render: the slot frees, the limits are read again and Send opens.
    await waitFor(() => expect(within(dialog).getByRole("button", { name: "Send feedback" })).not.toHaveAttribute("aria-disabled", "true"), { timeout: 4000 });
    expect(within(dialog).getByRole("textbox", { name: "Your feedback" })).toHaveValue("Words kept.");
  });

  it("in the demo, shows the retry time on the group clock and reads the limits again after each send", async () => {
    const client = demoClient([ok({ id: ROW.id }), { data: null, error: { code: "54000", message: "demo feedback limit reached", details: "2099-01-01T15:30:00+00:00" } }]);
    renderEntry(client);
    const dialog = await openForm();
    const contextReads = () => client.rpc.mock.calls.filter(([name]) => name === "get_my_app_feedback_context").length;
    const before = contextReads();
    fireEvent.change(within(dialog).getByRole("textbox", { name: "Your feedback" }), { target: { value: "One." } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Send feedback" }));
    await within(dialog).findByText("Sent. Thank you.");
    await waitFor(() => expect(contextReads()).toBe(before + 1));
    fireEvent.click(within(dialog).getByRole("button", { name: "Send more feedback" }));
    fireEvent.change(within(dialog).getByRole("textbox", { name: "Your feedback" }), { target: { value: "Two." } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Send feedback" }));
    // 15:30 UTC is 10:30 AM on the fixture's America/New_York clock.
    expect(await within(dialog).findByText("Your feedback was not sent: the demo's sending limit has been reached. You can send again after Jan 1, 2099, 10:30 AM EST. Your words are still here.")).toBeInTheDocument();
    expect(within(dialog).getByText("The demo's sending limit has been reached. You can send again after Jan 1, 2099, 10:30 AM EST.")).toBeInTheDocument();
  });

  it("clears a refusal's retry time once the slot has freed", async () => {
    const soon = new Date(Date.now() + 1200).toISOString();
    const client = demoClient([{ data: null, error: { code: "54000", message: "demo feedback limit reached", details: soon } }]);
    renderEntry(client);
    const dialog = await openForm();
    fireEvent.change(within(dialog).getByRole("textbox", { name: "Your feedback" }), { target: { value: "Words." } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Send feedback" }));
    expect((await within(dialog).findAllByText(/You can send again after/u)).length).toBeGreaterThan(0);
    await waitFor(() => expect(within(dialog).queryAllByText(/You can send again after/u)).toHaveLength(0), { timeout: 4000 });
    expect(within(dialog).getByRole("button", { name: "Send feedback" })).not.toHaveAttribute("aria-disabled", "true");
    expect(within(dialog).getByRole("textbox", { name: "Your feedback" })).toHaveValue("Words.");
  });

  it("keeps Send blocked while the server says the limit is full, even when the device clock says the time has passed (#15264)", async () => {
    // A device clock running ahead: the server's retry time is already in the device's past.
    const past = new Date(Date.now() - 60_000).toISOString();
    const client = makeClient({ context: ok({ released: true, context: { ...CONTEXT, demo: true, limit: { ...DEMO_LIMIT, retryAt: past } } }) });
    renderEntry(client);
    const dialog = await openForm();
    fireEvent.change(within(dialog).getByRole("textbox", { name: "Your feedback" }), { target: { value: "Words kept." } });
    expect(within(dialog).getByRole("button", { name: "Send feedback" })).toHaveAttribute("aria-disabled", "true");
    fireEvent.click(within(dialog).getByRole("button", { name: "Send feedback" }));
    expect(sends(client)).toHaveLength(0);
  });

  it.each([180_000, -60_000])("rechecks an unchanged demo limit until the server frees a slot (offset %i)", async (offset) => {
    const retryAt = new Date(Date.now() + offset).toISOString();
    let full = true;
    const context = vi.fn(() => ok({ released: true, context: { ...CONTEXT, demo: true, limit: { ...DEMO_LIMIT, retryAt: full ? retryAt : null } } }));
    // Start the clock before the form reads the limit.
    vi.useFakeTimers();
    try {
      await act(async () => { renderEntry(makeClient({ context })); });
      await act(async () => { fireEvent.click(screen.getByRole("button", { name: "App feedback" })); });
      fireEvent.change(screen.getByRole("textbox", { name: "Your feedback" }), { target: { value: "Words." } });
      const send = screen.getByRole("button", { name: "Send feedback" });
      const advance = (ms) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
      const interval = offset > 0 ? 60_000 : 30_000;
      await advance(interval);
      expect(context).toHaveBeenCalledTimes(2);
      expect(send).toHaveAttribute("aria-disabled", "true");
      full = false;
      await advance(interval - 1);
      expect(context).toHaveBeenCalledTimes(2);
      await advance(1);
      expect(send).not.toHaveAttribute("aria-disabled", "true");
      await advance(120_000);
      expect(context).toHaveBeenCalledTimes(3);
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps the demo refusal through failed limit checks until a successful refresh", async () => {
    const free = ok({ released: true, context: { ...CONTEXT, demo: true, limit: DEMO_LIMIT } });
    const context = vi.fn().mockReturnValueOnce(free).mockReturnValue(pgError("XX000"));
    const client = makeClient({ context, send: () => ({ data: null, error: { code: "54000", details: RETRY_AT } }) });
    renderEntry(client);
    const dialog = await openForm();
    fireEvent.change(within(dialog).getByRole("textbox"), { target: { value: "Words." } });
    const send = within(dialog).getByRole("button", { name: "Send feedback" });
    vi.useFakeTimers();
    try {
      await act(async () => { fireEvent.click(send); });
      await act(async () => { await vi.advanceTimersByTimeAsync(60_000); });
      expect(context).toHaveBeenCalledTimes(3);
      expect(send).toHaveAttribute("aria-disabled", "true");
      expect(within(dialog).getByText(/Your feedback was not sent: the demo's sending limit/u)).toBeInTheDocument();
      context.mockReturnValue(free);
      await act(async () => { await vi.advanceTimersByTimeAsync(60_000); });
      expect(send).not.toHaveAttribute("aria-disabled", "true");
      expect(within(dialog).getByRole("textbox")).toHaveValue("Words.");
    } finally {
      vi.useRealTimers();
    }
  });

  it("stops naming the limit in a retried send's message once the slot frees (#15264)", async () => {
    const soon = new Date(Date.now() + 1200).toISOString();
    const client = demoClient([{ data: null, error: null }, { data: null, error: { code: "54000", message: "demo feedback limit reached", details: soon } }]);
    renderEntry(client);
    const dialog = await openForm();
    fireEvent.change(within(dialog).getByRole("textbox", { name: "Your feedback" }), { target: { value: "Same words." } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Send feedback" }));
    await within(dialog).findByText(/We could not confirm/u);
    fireEvent.click(within(dialog).getByRole("button", { name: "Send feedback" }));
    expect(await within(dialog).findByText(/It could not be sent again.*sending limit has been reached/u)).toBeInTheDocument();
    await waitFor(() => expect(within(dialog).queryByText(/sending limit has been reached/u)).not.toBeInTheDocument(), { timeout: 4000 });
    expect(within(dialog).getByText(/It could not be sent again/u)).toBeInTheDocument();
  });

  it("leaves focus where the person moved it when a slow send finishes (#15264)", async () => {
    let resolve;
    const client = makeClient({ send: () => new Promise((done) => { resolve = done; }) });
    renderEntry(client);
    const dialog = await openForm();
    fireEvent.change(within(dialog).getByRole("textbox", { name: "Your feedback" }), { target: { value: "Words." } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Send feedback" }));
    const close = within(dialog).getByRole("button", { name: /close/iu });
    close.focus();
    await waitFor(() => expect(sends(client)).toHaveLength(1));
    await act(async () => { resolve(ok({ id: ROW.id })); });
    await within(dialog).findByText("Sent. Thank you.");
    await act(async () => {});
    expect(close).toHaveFocus();
  });

  it("does not take a bare date as the demo's retry time", async () => {
    expect((await readAppFeedbackContext({ rpc: async () => ok({ released: true, context: { ...CONTEXT, demo: true, limit: { ...DEMO_LIMIT, retryAt: "2099-01-01" } } }) }, SCOPE)).state).toBe("failed");
    const base = { body: "x", details: webFeedbackDetails("en"), scope: SCOPE, replyAllowed: false, clientKey: KEYS[0] };
    expect(await sendAppFeedback({ rpc: async () => ({ data: null, error: { code: "54000", message: "demo feedback limit reached", details: "2099-01-01" } }) }, base)).toEqual({ kind: "limited", retryAt: null });
  });

  it("moves focus to Send more after Sent, and back to the words after Send more", async () => {
    const client = makeClient();
    renderEntry(client);
    const dialog = await openForm();
    fireEvent.change(within(dialog).getByRole("textbox", { name: "Your feedback" }), { target: { value: "Words." } });
    within(dialog).getByRole("button", { name: "Send feedback" }).focus();
    fireEvent.click(within(dialog).getByRole("button", { name: "Send feedback" }));
    const more = await within(dialog).findByRole("button", { name: "Send more feedback" });
    await waitFor(() => expect(more).toHaveFocus());
    fireEvent.click(more);
    await waitFor(() => expect(within(dialog).getByRole("textbox", { name: "Your feedback" })).toHaveFocus());
  });

  it("counts the words as they are sent, trimmed, against the limit", async () => {
    const client = makeClient();
    renderEntry(client);
    const dialog = await openForm();
    fireEvent.change(within(dialog).getByRole("textbox", { name: "Your feedback" }), { target: { value: `${"a".repeat(4000)}   \n` } });
    expect(within(dialog).getByText("4,000 / 4,000")).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("button", { name: "Send feedback" }));
    await within(dialog).findByText("Sent. Thank you.");
    expect(sends(client)[0].p_body).toHaveLength(4000);
  });

  it("names a failed list read, never an empty one, and recovers with Try again", async () => {
    const reads = [pgError("XX000"), ok({ released: true, rows: [], hasOlder: false })];
    const client = makeClient({ mine: () => reads.shift() });
    renderEntry(client);
    const dialog = await openForm();
    expect(await within(dialog).findByText("What you sent could not be loaded.")).toBeInTheDocument();
    expect(within(dialog).queryByText("You have not sent any feedback yet.")).not.toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("button", { name: "Try again" }));
    expect(await within(dialog).findByText("You have not sent any feedback yet.")).toBeInTheDocument();
  });

  it("pages older feedback by the last row's cursor", async () => {
    const client = makeClient({ mine: (args) => args.p_before_id
      ? ok({ released: true, rows: [ROW2], hasOlder: false })
      : ok({ released: true, rows: [ROW], hasOlder: true }) });
    renderEntry(client);
    const dialog = await openForm();
    fireEvent.click(await within(dialog).findByRole("button", { name: "Show older feedback" }));
    expect(await within(dialog).findByText(ROW2.body)).toBeInTheDocument();
    expect(within(dialog).getByText("Read")).toBeInTheDocument();
    expect(client.rpc).toHaveBeenCalledWith("get_my_app_feedback", { p_before_created_at: ROW.createdAt, p_before_id: ROW.id, p_client_key: null });
    expect(within(dialog).queryByRole("button", { name: "Show older feedback" })).not.toBeInTheDocument();
  });

  it("reads in Spanish in full", async () => {
    const client = makeClient();
    renderEntry(client, { lang: "es" });
    const dialog = await openForm("Comentarios sobre la aplicación");
    expect(within(dialog).getByText("Los lee Union Ground, que hace la aplicación. No van a tu campaña.")).toBeInTheDocument();
    expect(within(dialog).getByRole("textbox", { name: "Tus comentarios" })).toBeInTheDocument();
    expect(within(dialog).getByText("Español")).toBeInTheDocument();
    expect(await within(dialog).findByText("Sin leer todavía")).toBeInTheDocument();
  });

  it("has every string in English and Spanish", () => {
    const keys = Object.keys(catalogue.en).filter((key) => key.startsWith("appFeedback."));
    expect(keys.length).toBeGreaterThan(40);
    for (const key of keys) expect(catalogue.es[key], key).toBeTruthy();
  });
});

describe("App feedback sender transport (website)", () => {
  it("treats only a database refusal as rolled back", async () => {
    const base = { body: "x", details: webFeedbackDetails("en"), scope: SCOPE, replyAllowed: false, clientKey: KEYS[0] };
    const outcome = async (answer) => (await sendAppFeedback({ rpc: async () => answer }, base)).kind;
    expect(await outcome(pgError("42501"))).toBe("refused");
    expect(await outcome(pgError("22023", "account reply contact is unavailable"))).toBe("noContact");
    expect(await outcome(pgError("22023", "feedback or disclosed context is invalid"))).toBe("invalid");
    expect(await outcome(pgError("22023", "feedback key belongs to a different request"))).toBe("keyTaken");
    expect(await outcome({ data: null, error: { message: "Failed to fetch", code: "" } })).toBe("unconfirmed");
    expect(await outcome(pgError("57014"))).toBe("unconfirmed");
    expect(await outcome(pgError("54000", "demo feedback limit reached"))).toBe("limited");
    expect(await sendAppFeedback({ rpc: async () => ({ data: null, error: { code: "54000", message: "demo feedback limit reached", details: "2099-01-01T15:30:00Z" } }) }, base)).toEqual({ kind: "limited", retryAt: "2099-01-01T15:30:00Z" });
    expect(await outcome(ok({}))).toBe("unconfirmed");
    expect((await sendAppFeedback({ rpc: async () => { throw new Error("offline"); } }, base)).kind).toBe("unconfirmed");
  });

  it("treats a send with no answer by its deadline as unconfirmed", async () => {
    vi.useFakeTimers();
    try {
      const base = { body: "x", details: webFeedbackDetails("en"), scope: SCOPE, replyAllowed: false, clientKey: KEYS[0] };
      const pending = sendAppFeedback({ rpc: () => new Promise(() => {}) }, base);
      await vi.advanceTimersByTimeAsync(30_000);
      expect((await pending).kind).toBe("unconfirmed");
    } finally {
      vi.useRealTimers();
    }
  });

  it("rejects a malformed context or list instead of showing it", async () => {
    expect((await readAppFeedbackContext(null, SCOPE)).state).toBe("failed");
    expect((await readAppFeedbackContext({ rpc: async () => ok({ released: true, context: { ...CONTEXT, union: "" } }) }, SCOPE)).state).toBe("failed");
    expect((await readMyAppFeedback({ rpc: async () => ok({ released: true, rows: [{ ...ROW, createdAt: "never" }], hasOlder: false }) })).state).toBe("failed");
    expect((await readMyAppFeedback({ rpc: async () => ok({ released: true, rows: "x", hasOlder: false }) })).state).toBe("failed");
    expect((await readMyAppFeedback({ rpc: async () => pgError("42501") })).state).toBe("refused");
    expect((await readMyAppFeedback({ rpc: async () => ok({ released: false }) })).state).toBe("off");
  });
});

describe("website details sent with feedback", () => {
  const nav = (userAgent) => ({ userAgent });
  const doc = (sha) => ({ querySelector: () => ({ getAttribute: () => sha }) });

  it("names the browser, its system and the build, and nothing else", () => {
    const chrome = webFeedbackDetails("es", { navigator: nav("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36"), document: doc("0123456789abcdef0123456789abcdef01234567") });
    expect(chrome).toEqual({ screen: "Member voice", platform: "web", appVersion: "0123456789ab", device: "Desktop browser", system: "Windows NT 10.0", browser: "Chrome 140", language: "es" });
    const safari = webFeedbackDetails("en", { navigator: nav("Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Mobile/15E148 Safari/604.1"), document: doc("__UNION_GROUND_BUILD_SHA__") });
    expect(safari).toMatchObject({ appVersion: "web", device: "Phone or tablet browser", system: "iOS 18.2", browser: "Safari 18.2" });
    expect(webFeedbackDetails("en", { navigator: nav("Mozilla/5.0 (X11; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0"), document: null })).toMatchObject({ system: "Linux", browser: "Firefox 133" });
    expect(webFeedbackDetails("fr", { navigator: {}, document: null })).toMatchObject({ system: "Unknown system", browser: "Unknown browser", language: "en" });
    expect(webFeedbackDetails("en", { navigator: nav("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.1 Safari/605.1.15 Edg/131.0"), document: null })).toMatchObject({ system: "macOS 10.15.7", browser: "Edge 131" });
    expect(webFeedbackDetails("en", { navigator: nav("Mozilla/5.0 (Linux; Android 14; Pixel 8) Chrome/131.0 Mobile Safari/537.36 OPR/80.0"), document: null })).toMatchObject({ system: "Android 14", browser: "Opera 80", device: "Phone or tablet browser" });
    expect(webFeedbackDetails("en", { navigator: nav("Mozilla/5.0 (X11; CrOS x86_64 14541.0.0) Chrome/131.0"), document: null })).toMatchObject({ system: "ChromeOS" });
  });
});

describe("Worker voice opens App feedback", () => {
  it.each(["login", "role", "chapter"])("cancels an outstanding send proof after a %s change and never transfers the words", async (change) => {
    const { ProductHubView } = await import("../src/views/ProductHubView.jsx");
    let role = "member";
    const client = makeClient({ context: () => ok({ released: true, context: { ...CONTEXT, role } }) });
    const view = (changed) => <LanguageProvider lang="en"><ProductHubView
      data={{ member: { id: "sender", organizationId: ORG, chapterId: changed && change === "chapter" ? "pine" : "cedar" },
        roles: ["member", "steward"], product: {} }}
      institutionalClient={client} connectionActor={{ selectedHat: role }} feedbackLogin={changed && change === "login" ? "B" : "A"}
    /></LanguageProvider>;
    const mounted = render(view(false));
    fireEvent.click(screen.getByRole("button", { name: "Be heard" }));
    const first = within(await openForm());
    await first.findByText(ROW.body);
    fireEvent.change(first.getByLabelText("Your feedback"), { target: { value: "A only" } });
    const proof = Promise.withResolvers();
    const started = Promise.withResolvers();
    publication.mockImplementationOnce(() => { started.resolve(); return proof.promise; });
    fireEvent.click(first.getByRole("button", { name: "Send feedback" }));
    await started.promise;
    if (change === "role") role = "steward";
    mounted.rerender(view(true));
    await act(async () => proof.resolve(true));
    expect(sends(client)).toHaveLength(0);
    const next = within(await openForm());
    expect(next.getByLabelText("Your feedback")).toHaveValue("");
  });
  it("recovers a mounted developer draft and its history across suspension and an explicit reversal", async () => {
    const { ProductHubView } = await import("../src/views/ProductHubView.jsx");
    let route = "chapter";
    let enabled = false;
    let history = ok({ released: true, rows: [ROW], hasOlder: false });
    const client = makeClient({
      destination: () => ok(route), context: () => ok(enabled ? { released: true, context: CONTEXT } : { released: false }),
      mine: () => history, send: () => pgError("42501"),
    });
    const save = vi.fn();
    render(<LanguageProvider lang="en"><ProductHubView
      data={{ member: { id: "sender", organizationId: ORG, chapterId: "cedar" }, roles: ["member"], product: {} }}
      institutionalClient={client} onCreateIntake={save} feedbackLogin="visit-A"
    /></LanguageProvider>);
    fireEvent.click(screen.getByRole("button", { name: "Be heard" }));
    await act(async () => {});
    expect(screen.queryByRole("button", { name: "App feedback" })).toBeNull();
    route = "developers";
    enabled = true;
    fireEvent.focus(window);
    const form = within(await openForm());
    await form.findByText(ROW.body);
    fireEvent.change(form.getByLabelText("Your feedback"), { target: { value: "Only for developers" } });
    enabled = false;
    fireEvent.click(form.getByRole("button", { name: "Send feedback" }));
    await form.findByText(/before refreshing the page/u);
    expect(form.queryByText(ROW.body)).toBeNull();
    expect(form.getByLabelText("Your feedback")).toHaveAttribute("readonly");
    enabled = true;
    history = ok({ released: false });
    fireEvent.click(form.getByRole("button", { name: "Try again" }));
    await form.findByText(catalogue.en["appFeedback.mineFailed"]);
    history = ok({ released: true, rows: [ROW2], hasOlder: false });
    fireEvent.click(form.getByRole("button", { name: "Try again" }));
    await form.findByText(ROW2.body);
    expect(form.getByLabelText("Your feedback")).toHaveValue("Only for developers");
    route = "chapter";
    fireEvent.click(form.getByRole("button", { name: "Send feedback" }));
    await form.findByText(/now goes to your campaign/u);
    expect(form.queryByRole("button", { name: "Send feedback" })).toBeNull();
    expect(form.queryByText(catalogue.en["appFeedback.whoReads"])).toBeNull();
    fireEvent.click(form.getByRole("button", { name: /close/iu }));
    await screen.findByRole("button", { name: "View feedback draft" });
    fireEvent.click(screen.getByRole("button", { name: "Report or ask" }));
    expect(await screen.findByRole("option", { name: "App feedback" })).toBeTruthy();
    expect(screen.getByLabelText("Details")).toHaveValue("");
    expect(sends(client)).toHaveLength(2);
    expect(save).not.toHaveBeenCalled();
  });

  it("keeps the open form and a send in flight while the page returns and the route is read again", async () => {
    const { ProductHubView } = await import("../src/views/ProductHubView.jsx");
    const again = Promise.withResolvers();
    const destination = vi.fn().mockResolvedValueOnce(ok("developers")).mockReturnValueOnce(again.promise).mockResolvedValue(ok("developers"));
    const answer = Promise.withResolvers();
    const client = makeClient({ destination, send: () => answer.promise });
    render(<LanguageProvider lang="en"><ProductHubView
      data={{ member: { id: "sender", organizationId: ORG, chapterId: "cedar" }, roles: ["member"], product: {} }}
      institutionalClient={client} feedbackLogin="visit-A"
    /></LanguageProvider>);
    fireEvent.click(screen.getByRole("button", { name: "Be heard" }));
    const form = within(await openForm());
    await form.findByText(ROW.body);
    fireEvent.change(form.getByLabelText("Your feedback"), { target: { value: "Sent once" } });
    fireEvent.click(form.getByRole("button", { name: "Send feedback" }));
    fireEvent.focus(window);
    await waitFor(() => expect(destination).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(sends(client)).toHaveLength(1));
    expect(form.queryByText(/We could not confirm/u)).toBeNull();
    const contexts = () => client.rpc.mock.calls.filter(([name]) => name === "get_my_app_feedback_context").length;
    const reads = contexts();
    await act(async () => again.resolve(ok("developers")));
    await waitFor(() => expect(contexts()).toBe(reads + 1));
    await act(async () => answer.resolve(ok({ id: ROW.id })));
    expect(await form.findByText("Sent. Thank you.")).toBeTruthy();
    expect(sends(client)).toHaveLength(1);
    // A route that really leaves still closes the form to sending.
    destination.mockResolvedValue(ok("chapter"));
    fireEvent.focus(window);
    await waitFor(() => expect(form.queryByRole("button", { name: "Send more feedback" })).toBeNull());
  });

  // The request has left: only its own answer says what happened to it.
  it.each([
    ["the route can no longer be read", "sent"], ["the route can no longer be read", "lost"],
    ["the topic goes back to the campaign", "sent"], ["the form is closed", "sent"], ["the form is closed", "lost"],
  ])("keeps the answer of a send already on its way when %s (%s)", async (change, result) => {
    const { ProductHubView } = await import("../src/views/ProductHubView.jsx");
    let route = async () => ok("developers");
    const answers = [Promise.withResolvers(), Promise.withResolvers()];
    const send = vi.fn(() => answers[send.mock.calls.length - 1].promise);
    const client = makeClient({ destination: () => route(), send });
    render(<LanguageProvider lang="en"><ProductHubView
      data={{ member: { id: "sender", organizationId: ORG, chapterId: "cedar" }, roles: ["member"], product: {} }}
      institutionalClient={client} feedbackLogin="visit-A"
    /></LanguageProvider>);
    fireEvent.click(screen.getByRole("button", { name: "Be heard" }));
    let form = within(await openForm());
    await form.findByText(ROW.body);
    fireEvent.change(form.getByLabelText("Your feedback"), { target: { value: "Sent once" } });
    fireEvent.click(form.getByRole("button", { name: "Send feedback" }));
    await waitFor(() => expect(sends(client)).toHaveLength(1));
    if (change === "the form is closed") {
      fireEvent.click(form.getByRole("button", { name: /close/iu }));
      form = within(await openForm());
    } else {
      route = change.includes("chapter") ? async () => ok("chapter") : async () => { throw new Error("offline"); };
      fireEvent.focus(window);
      await form.findByText(change.includes("chapter") ? /now goes to your campaign/u : /before refreshing the page/u);
    }
    expect(form.queryByText(/could not confirm/u)).toBeNull();
    await act(async () => { if (result === "sent") answers[0].resolve(ok({ id: ROW.id })); else answers[0].reject(new Error("lost")); });
    if (result === "sent") {
      expect(await form.findByText("Sent. Thank you.")).toBeTruthy();
      expect(form.queryByDisplayValue("Sent once")).toBeNull();
      expect(sends(client)).toHaveLength(1);
      return;
    }
    expect(await form.findByText(/could not confirm/u)).toBeTruthy();
    route = async () => ok("developers");
    if (change !== "the form is closed") fireEvent.click(form.getByRole("button", { name: "Try again" }));
    fireEvent.click(await form.findByRole("button", { name: "Send feedback" }));
    await waitFor(() => expect(sends(client)).toHaveLength(2));
    expect(sends(client)[1]).toEqual(sends(client)[0]);
  });

  it("still says Sent when the form was closed and the route was lost before the answer came", async () => {
    const { ProductHubView } = await import("../src/views/ProductHubView.jsx");
    let route = "developers";
    const answer = Promise.withResolvers();
    const client = makeClient({ destination: () => ok(route), send: () => answer.promise });
    render(<LanguageProvider lang="en"><ProductHubView
      data={{ member: { id: "sender", organizationId: ORG, chapterId: "cedar" }, roles: ["member"], product: {} }}
      institutionalClient={client} feedbackLogin="visit-A"
    /></LanguageProvider>);
    fireEvent.click(screen.getByRole("button", { name: "Be heard" }));
    const form = within(await openForm());
    await form.findByText(ROW.body);
    fireEvent.change(form.getByLabelText("Your feedback"), { target: { value: "Sent once" } });
    fireEvent.click(form.getByRole("button", { name: "Send feedback" }));
    await waitFor(() => expect(sends(client)).toHaveLength(1));
    fireEvent.click(form.getByRole("button", { name: /close/iu }));
    route = "chapter";
    fireEvent.focus(window);
    await screen.findByRole("button", { name: "View feedback draft" });
    await act(async () => answer.resolve(ok({ id: ROW.id })));
    expect(await screen.findByText("Sent. Thank you.")).toBeVisible();
    expect(screen.queryByRole("button", { name: "View feedback draft" })).toBeNull();
    expect(sends(client)).toHaveLength(1);
  });

  it("drops the old login's draft and ignores its delayed history for the same persona", async () => {
    const { ProductHubView } = await import("../src/views/ProductHubView.jsx");
    const late = Promise.withResolvers();
    const mine = vi.fn().mockReturnValueOnce(late.promise).mockResolvedValue(ok({ released: true, rows: [ROW2], hasOlder: false }));
    const client = makeClient({ mine });
    const view = (login) => <LanguageProvider lang="en"><ProductHubView
      data={{ member: { id: "persona", organizationId: ORG, chapterId: "cedar" }, roles: ["member"], product: {} }}
      institutionalClient={client} feedbackLogin={login}
    /></LanguageProvider>;
    const mounted = render(view("visit-A"));
    fireEvent.click(screen.getByRole("button", { name: "Be heard" }));
    const first = within(await openForm());
    fireEvent.change(first.getByLabelText("Your feedback"), { target: { value: "A only" } });
    await waitFor(() => expect(mine).toHaveBeenCalledOnce());
    mounted.rerender(view("visit-A"));
    expect(first.getByLabelText("Your feedback")).toHaveValue("A only");
    mounted.rerender(view("visit-B"));
    const second = within(await openForm());
    await second.findByText(ROW2.body);
    await act(async () => late.resolve(ok({ released: true, rows: [ROW], hasOlder: false })));
    expect(second.getByLabelText("Your feedback")).toHaveValue("");
    expect(second.queryByText(ROW.body)).toBeNull();
  });
  it("keeps four topics during uncertainty and ignores a late chapter answer after retirement", async () => {
    const { ProductHubView } = await import("../src/views/ProductHubView.jsx");
    const pending = Promise.withResolvers();
    const destination = vi.fn().mockReturnValueOnce(pending.promise).mockResolvedValue(ok("developers"));
    const client = makeClient({ destination });
    render(<LanguageProvider lang="en"><ProductHubView
      data={{ member: { id: "sender", organizationId: ORG, chapterId: "cedar" }, roles: ["member"], product: {} }}
      institutionalClient={client} onCreateIntake={vi.fn()}
    /></LanguageProvider>);
    fireEvent.click(screen.getByRole("button", { name: "Be heard" }));
    await waitFor(() => expect(destination).toHaveBeenCalledOnce());
    fireEvent.click(screen.getByRole("button", { name: "Report or ask" }));
    const dialog = within(screen.getByRole("dialog"));
    expect(dialog.getAllByRole("option")).toHaveLength(4);
    fireEvent.change(dialog.getByLabelText("Details"), { target: { value: "Keep me" } });
    // Nothing has failed yet, so nothing says so.
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
    fireEvent.focus(window);
    await waitFor(() => expect(destination).toHaveBeenCalledTimes(2));
    await act(async () => pending.resolve(ok("chapter")));
    expect(dialog.queryByRole("option", { name: "App feedback" })).toBeNull();
    expect(dialog.getByLabelText("Details")).toHaveValue("Keep me");
  });
  // The website deploys before the database change does.
  it.each([
    ["en", "PGRST202"], ["en", "42883"], ["es", "PGRST202"], ["es", "42883"],
  ])("shows what people saw before while the database has no destination function (%s, %s)", async (lang, code) => {
    const { ProductHubView } = await import("../src/views/ProductHubView.jsx");
    const client = makeClient({ destination: () => pgError(code, "Could not find the function") });
    const save = vi.fn(async () => {});
    render(<LanguageProvider lang={lang}><ProductHubView
      data={{ member: { id: "sender", organizationId: ORG, chapterId: "cedar" }, roles: ["member"], product: {} }}
      institutionalClient={client} onCreateIntake={save} feedbackLogin="visit-A"
    /></LanguageProvider>);
    const words = catalogue[lang];
    fireEvent.click(screen.getByRole("button", { name: words["hub.tab.voice"] }));
    expect(screen.queryByRole("status")).toBeNull();
    await waitFor(() => expect(client.rpc).toHaveBeenCalledTimes(1));
    await act(async () => {});
    fireEvent.click(screen.getByRole("button", { name: words["hub.report"] }));
    const dialog = within(screen.getByRole("dialog"));
    const select = dialog.getByRole("combobox");
    expect([...select.options].map((option) => option.value)).toEqual(["workplace_issue", "safety", "question", "app_feedback", "other"]);
    fireEvent.change(select, { target: { value: "app_feedback" } });
    // Coming back to the page reads again; the choice does not flicker.
    fireEvent.focus(window);
    expect(select).toHaveValue("app_feedback");
    await waitFor(() => expect(client.rpc).toHaveBeenCalledTimes(2));
    await act(async () => {});
    expect(select).toHaveValue("app_feedback");
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.queryByRole("status")).toBeNull();
    for (const key of ["appFeedback.retry", "appFeedback.title", "appFeedback.draft"]) {
      expect(screen.queryByRole("button", { name: words[key] })).toBeNull();
    }
    expect(client.rpc.mock.calls.map(([name]) => name)).toEqual(Array(2).fill("get_app_feedback_destination"));
    fireEvent.change(dialog.getByLabelText(words["hub.titleField"]), { target: { value: "Menu" } });
    fireEvent.change(dialog.getByLabelText(words["hub.details"]), { target: { value: "Too long" } });
    fireEvent.click(dialog.getByRole("button", { name: words["hub.submit"] }));
    await waitFor(() => expect(save).toHaveBeenCalledWith({ category: "app_feedback", title: "Menu", details: "Too long" }, expect.any(String)));
  });

  it("names any other failed read of the destination, keeps four topics and recovers on Try again", async () => {
    const { ProductHubView } = await import("../src/views/ProductHubView.jsx");
    const destination = vi.fn().mockResolvedValueOnce(pgError("42501")).mockRejectedValueOnce(new Error("offline")).mockResolvedValue(ok("chapter"));
    render(<LanguageProvider lang="en"><ProductHubView
      data={{ member: { id: "sender", organizationId: ORG, chapterId: "cedar" }, roles: ["member"], product: {} }}
      institutionalClient={makeClient({ destination })} onCreateIntake={vi.fn()}
    /></LanguageProvider>);
    fireEvent.click(screen.getByRole("button", { name: "Be heard" }));
    for (const reads of [1, 2]) {
      expect(await screen.findByText(catalogue.en["hub.intake.checkTopic"], { exact: false })).toBeTruthy();
      expect(destination).toHaveBeenCalledTimes(reads);
      fireEvent.click(screen.getByRole("button", { name: "Try again" }));
      await waitFor(() => expect(destination).toHaveBeenCalledTimes(reads + 1));
    }
    await waitFor(() => expect(screen.queryByRole("status")).toBeNull());
    fireEvent.click(screen.getByRole("button", { name: "Report or ask" }));
    expect(screen.getByRole("option", { name: "App feedback" })).toBeTruthy();
  });

  // A restricted PIN session (#15572): Try again could never change the answer.
  it("leaves the topic out with no alert and no Try again when the server names no destination", async () => {
    const { ProductHubView } = await import("../src/views/ProductHubView.jsx");
    const client = makeClient({ destination: () => ok(null) });
    render(<LanguageProvider lang="en"><ProductHubView
      data={{ member: { id: "sender", organizationId: ORG, chapterId: "cedar" }, roles: ["member"], product: {} }}
      institutionalClient={client} onCreateIntake={vi.fn()} feedbackLogin="visit-A"
    /></LanguageProvider>);
    fireEvent.click(screen.getByRole("button", { name: "Be heard" }));
    await waitFor(() => expect(client.rpc).toHaveBeenCalledTimes(1));
    await act(async () => {});
    fireEvent.click(screen.getByRole("button", { name: "Report or ask" }));
    expect([...screen.getByRole("combobox").options].map((option) => option.value)).toEqual(["workplace_issue", "safety", "question", "other"]);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.queryByRole("status")).toBeNull();
    for (const name of ["Try again", "App feedback"]) expect(screen.queryByRole("button", { name })).toBeNull();
    expect(client.rpc.mock.calls.map(([name]) => name)).toEqual(["get_app_feedback_destination"]);
  });

  it("says the topic is retired after the server refuses it, even if the next read fails", async () => {
    const { ProductHubView } = await import("../src/views/ProductHubView.jsx");
    const destination = vi.fn().mockResolvedValueOnce(ok("chapter")).mockRejectedValue(new Error("offline"));
    const save = vi.fn().mockRejectedValue({ code: "42501", hint: "chapter-feedback-retired" });
    render(<LanguageProvider lang="en"><ProductHubView
      data={{ member: { id: "sender", organizationId: ORG, chapterId: "cedar" }, roles: ["member"], product: {} }}
      institutionalClient={makeClient({ destination })} onCreateIntake={save}
    /></LanguageProvider>);
    fireEvent.click(screen.getByRole("button", { name: "Be heard" }));
    fireEvent.click(screen.getByRole("button", { name: "Report or ask" }));
    await screen.findByRole("option", { name: "App feedback" });
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "app_feedback" } });
    fireEvent.change(screen.getByLabelText("Title"), { target: { value: "Menu" } });
    fireEvent.change(screen.getByLabelText("Details"), { target: { value: "Keep these words" } });
    fireEvent.click(screen.getByRole("button", { name: "Submit" }));
    expect(await screen.findByText(/no longer takes app feedback/u)).toBeTruthy();
    expect(screen.getByRole("combobox")).toHaveValue("");
    expect(screen.getByLabelText("Details")).toHaveValue("Keep these words");
    expect(screen.queryByRole("option", { name: "App feedback" })).toBeNull();
  });

  it("never restores the chapter topic or sends when developer proof lapses", async () => {
    const { ProductHubView } = await import("../src/views/ProductHubView.jsx");
    const client = makeClient();
    publication.mockResolvedValueOnce(false);
    render(<LanguageProvider lang="en"><ProductHubView
      data={{ member: { id: "sender", organizationId: ORG, chapterId: "cedar" }, roles: ["member"], product: {} }}
      institutionalClient={client}
    /></LanguageProvider>);
    fireEvent.click(screen.getByRole("button", { name: "Be heard" }));
    await act(async () => {});
    expect(screen.queryByRole("button", { name: "App feedback" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Report or ask" }));
    expect(screen.queryByRole("option", { name: "App feedback" })).toBeNull();
    publication.mockResolvedValueOnce(false);
    expect(await sendAppFeedback(client, { scope: SCOPE, details: webFeedbackDetails("en") })).toEqual({ kind: "refused" });
    expect(await sendAppFeedback(client, {}, () => false)).toEqual({ kind: "refused" });
    expect(sends(client)).toEqual([]);
  });

  it("retires only the selectable topic and never silently retargets an open draft", async () => {
    const { ProductHubView } = await import("../src/views/ProductHubView.jsx");
    const destination = vi.fn().mockResolvedValueOnce(ok("chapter")).mockResolvedValue(ok("developers"));
    const client = makeClient({ destination });
    const save = vi.fn().mockRejectedValueOnce({ code: "42501", hint: "chapter-feedback-retired" });
    const intake = [{ id: "old", title: "Earlier report", category: "app_feedback", status: "new", details: "Prior words" }];
    render(<LanguageProvider lang="en"><ProductHubView
      data={{ member: { id: "sender", organizationId: ORG, chapterId: "cedar" }, roles: ["member"], product: { intake } }}
      institutionalClient={client} onCreateIntake={save}
    /></LanguageProvider>);
    fireEvent.click(screen.getByRole("button", { name: "Be heard" }));
    fireEvent.click(screen.getByRole("button", { name: "Report or ask" }));
    const select = screen.getByRole("combobox", { name: "Category" });
    await screen.findByRole("option", { name: "App feedback" });
    fireEvent.change(select, { target: { value: "app_feedback" } });
    fireEvent.change(screen.getByLabelText("Title"), { target: { value: "My draft" } });
    fireEvent.change(screen.getByLabelText("Details"), { target: { value: "Keep these words" } });
    fireEvent.click(screen.getByRole("button", { name: "Submit" }));
    expect(await screen.findByText(/no longer takes app feedback/u)).toBeTruthy();
    await waitFor(() => expect(select).toHaveValue(""));
    expect([...select.options].filter((o) => !o.disabled).map((o) => o.value)).toEqual(["workplace_issue", "safety", "question", "other"]);
    fireEvent.click(screen.getByRole("button", { name: "Submit" }));
    expect(save).toHaveBeenCalledTimes(1);
    fireEvent.change(select, { target: { value: "question" } });
    fireEvent.click(screen.getByRole("button", { name: "Submit" }));
    await waitFor(() => expect(save).toHaveBeenCalledWith({ category: "question", title: "My draft", details: "Keep these words" }, expect.any(String)));
    expect(screen.getByText("Earlier report").closest("article")).toHaveTextContent("App feedback");
    expect(await screen.findByRole("button", { name: "App feedback" })).toBeTruthy();
  });

  it("asks for the reader's own organization, chapter and worn role", async () => {
    const { ProductHubView } = await import("../src/views/ProductHubView.jsx");
    const client = makeClient({ context: ok({ released: true, context: { ...CONTEXT, role: "steward" } }) });
    render(<LanguageProvider lang="en"><ProductHubView
      data={{ member: { id: "sender", organizationId: ORG, chapterId: "cedar" }, roles: ["member", "steward"], product: {} }}
      institutionalClient={client} connectionActor={{ selectedHat: "steward" }}
    /></LanguageProvider>);
    fireEvent.click(screen.getByRole("button", { name: "Be heard" }));
    const dialog = await openForm();
    expect(within(dialog).getByText("Committee member")).toBeInTheDocument();
    expect(client.rpc).toHaveBeenCalledWith("get_my_app_feedback_context", { p_organization_id: ORG, p_chapter_id: "cedar", p_role: "steward" });
  });
});
