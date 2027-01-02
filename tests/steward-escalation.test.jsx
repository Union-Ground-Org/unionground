import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { IntakeByTypeCard } from "../src/components/charts/IntakeByTypeCard.jsx";
import { GroupStepProposals, StewardHelpRequest } from "../src/components/StewardEscalation.jsx";
import { caseDeskPracticeApi, caseDeskPracticeWrites } from "../src/lib/caseDeskApi.js";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { escalationWord, STEWARD_ESCALATION_WORDS } from "../src/lib/stewardEscalation.js";
import { createStewardMessageApi } from "../src/lib/stewardMessageSession.js";
import { StewardCaseDialog } from "../src/views/StewardView.jsx";

// #14158: one tap for help from a case, and
// one step from a repeat problem to a proposal a Grievance coordinator reviews.
const dana = { userId: "u-dana", name: "Dana Ortiz", initials: "DO", named: true };
const server = (people, { error = null, sent = { data: { via: "peer", conversationId: "conv-1", messageId: "m-1" }, error: null } } = {}) => {
  const rpc = vi.fn(async (name) => (name === "send_steward_message" ? sent : { data: people && { recipients: people }, error }));
  return { rpc, api: createStewardMessageApi({ rpc }), sends: () => rpc.mock.calls.filter(([name]) => name === "send_steward_message").map(([, args]) => args) };
};
const page = (lang, children) => render(<LanguageProvider lang={lang}>{children}</LanguageProvider>);
const item = { id: "case-1", reference: "GR-2026-7", title: "Overtime", memberName: "Lena Ortiz", step: "Step 1", caseType: "Pay", articles: "Article 12", status: "active", updates: [], updatesTotal: 0 };
const types = [{ key: "workplace_issue", label: "Workplace issue" }, { key: "pay", label: "Pay" }];
afterEach(() => vi.restoreAllMocks());

describe("Ask for help", () => {
  it.each(["en", "es"])("goes to the named coordinator in one tap and names only the case (%s)", async (lang) => {
    const { api, sends } = server([dana]);
    page(lang, <StewardHelpRequest item={item} api={api} />);
    fireEvent.click(await screen.findByRole("button", { name: escalationWord(lang, "helpLabel", { name: "Dana Ortiz" }) }));
    expect(await screen.findByRole("status")).toHaveTextContent("Dana Ortiz");
    expect(sends()).toEqual([expect.objectContaining({ p_purpose: "case_help", p_case_id: "case-1", p_recipient_user_id: "u-dana", p_body: escalationWord(lang, "helpBody", { reference: "GR-2026-7" }) })]);
    expect(JSON.stringify(sends())).not.toMatch(/Lena|Overtime|Article 12/);
  });

  it("says when it goes to someone who covers the member instead, and when nobody can receive it", async () => {
    const { unmount } = page("en", <StewardHelpRequest item={item} api={server([{ ...dana, named: false }]).api} />);
    expect(await screen.findByText(/It goes to one who covers this worker\./)).toBeVisible();
    unmount();
    page("en", <StewardHelpRequest item={item} api={server([]).api} />);
    expect(await screen.findByText(/No campaign lead can receive a message/)).toBeVisible();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("is in the Steward's case window, and leaves it as it was before the server has the function", async () => {
    const window = (api) => page("en", <StewardCaseDialog item={item} actorId="u-1" fileScope="o-1" api={{ loadCaseDetails: async () => null, ...api }} onNotice={() => {}} onClose={() => {}} />);
    const { unmount } = window(server([dana]).api);
    expect(await screen.findByRole("button", { name: "Ask Dana Ortiz for help" })).toBeVisible();
    unmount();
    const before = server(null, { error: { code: "PGRST202" } });
    window(before.api);
    await waitFor(() => expect(before.rpc).toHaveBeenCalled());
    expect(screen.queryByText("Ask for help")).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("is not offered on a resolved case", () => {
    const { api, rpc } = server([dana]);
    const { container } = page("en", <StewardHelpRequest item={{ ...item, status: "resolved" }} api={api} />);
    expect(container).toBeEmptyDOMElement();
    expect(rpc).not.toHaveBeenCalled();
  });

  it.each([caseDeskPracticeApi, caseDeskPracticeWrites])("sends nothing for a shared demo persona, and says so", async (practice) => {
    const { api, sends } = server([dana]);
    page("en", <StewardHelpRequest item={item} api={practice(api)} />);
    fireEvent.click(await screen.findByRole("button", { name: "Ask Dana Ortiz for help" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Practice only: in the demo nothing is sent.");
    expect(sends()).toEqual([]);
  });
});

describe("Take this up together", () => {
  it("draws nothing for someone who may not propose one, before the server has it, and with no type shown", async () => {
    for (const error of [{ code: "42501", details: "steward_message_unavailable" }, { code: "42883" }]) {
      const { api, rpc } = server(null, { error });
      const { container, unmount } = page("en", <GroupStepProposals types={types} api={api} />);
      await waitFor(() => expect(rpc).toHaveBeenCalled());
      expect(container).toBeEmptyDOMElement();
      unmount();
    }
    const { api, rpc } = server([dana]);
    expect(page("en", <GroupStepProposals types={[]} api={api} />).container).toBeEmptyDOMElement();
    expect(rpc).not.toHaveBeenCalled();
  });

  it("sits under the reports chart and never names a Hidden type", async () => {
    const intake = [...Array.from({ length: 25 }, (_, n) => ({ id: `a${n}`, category: "Pay" })), ...Array.from({ length: 3 }, (_, n) => ({ id: `b${n}`, category: "Safety" }))];
    page("en", <IntakeByTypeCard intake={intake} groupStepApi={server([dana]).api} />);
    expect(await screen.findByRole("button", { name: "Take this up together: Pay" })).toBeVisible();
    expect(screen.queryByRole("button", { name: /Safety/ })).toBeNull();
  });

  it("has every word in both languages, with the same names in it", () => {
    const names = (line) => (line.match(/\{\w+\}/g) ?? []).sort();
    expect(Object.keys(STEWARD_ESCALATION_WORDS.es)).toEqual(Object.keys(STEWARD_ESCALATION_WORDS.en));
    for (const key of Object.keys(STEWARD_ESCALATION_WORDS.en)) expect(names(STEWARD_ESCALATION_WORDS.es[key]), key).toEqual(names(STEWARD_ESCALATION_WORDS.en[key]));
  });
});
