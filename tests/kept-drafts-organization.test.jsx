// The organization's other forms on the keeper of typed text
// (src/lib/keptDrafts.jsx): coordination, connection requests, the chart,
// rewards, setup, integrations, announcements, templates and claims.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AdminFormTemplateEditor } from "../src/components/AdminFormTemplateEditor.jsx";
import { ConnectionSuggestions } from "../src/features/connectionSuggestions/ConnectionSuggestions.jsx";
import { createConnectionPreview } from "../src/features/connectionSuggestions/preview.js";
import { ConnectionHandshakeDialog } from "../src/features/connectionSuggestions/ConnectionHandshakeDialog.jsx";
import { CoordinationForm } from "../src/features/coordination/ui/CoordinationForm.jsx";
import { IntegrationControlPlane } from "../src/features/integrations/IntegrationControlPlane.jsx";
import { createActor } from "../src/features/integrations/authorization.js";
import { createIntegrationControlStore } from "../src/features/integrations/store.js";
import { LeadershipClaimsPanel } from "../src/features/governance/LeadershipClaimsPanel.jsx";
import { SetupReviewPage } from "../src/features/orgSetup/SetupReviewPage.jsx";
import { PlatformAnnouncementPublisher } from "../src/features/platformAnnouncements/PlatformAnnouncementPublisher.jsx";
import { announcementCopy } from "../src/features/platformAnnouncements/copy.js";
import { unionNetworkCopy } from "../src/features/unionCatalog/unionNetworkCopy.js";
import { KeptDraftsProvider, useKeeper } from "../src/lib/keptDrafts.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { t } from "../src/lib/i18n.js";
import { allowWorkspaceNavigation } from "../src/lib/navigationGuard.js";
import { useState } from "react";
import { OrganizationIntelligenceView } from "../src/views/OrganizationIntelligenceView.jsx";
import { SiteGuideView } from "../src/views/SiteGuideView.jsx";
import { ORGANIZATION_INTELLIGENCE_PREVIEW_ORGANIZATION } from "./fixtures/retired-pre-bot/src/features/organizationIntelligence/preview.js";

const en = (key, values) => t("en", key, values);
const later = () => { let done, fail; const promise = new Promise((resolve, reject) => { done = resolve; fail = reject; }); return { promise, done, fail }; };
function App({ scope = "one", children }) {
  const keeper = useKeeper(scope);
  return <LanguageProvider lang="en"><KeptDraftsProvider keeper={keeper}>{children}</KeptDraftsProvider></LanguageProvider>;
}
const page = (node, scope) => <App scope={scope}><div key={scope}>{node}</div></App>;
const away = scope => <App scope={scope}><p>Messages</p></App>;
const question = () => screen.queryByRole("dialog", { name: /^Discard unsaved changes to / });
const ask = () => { act(() => { allowWorkspaceNavigation("/m/x", { scopeChange: true, retry: () => {} }); }); return question(); };
const answer = name => fireEvent.click(within(question()).getByRole("button", { name }));
const type = (node, value) => fireEvent.change(node, { target: { value } });
const submit = async node => { const form = node.closest("form"); await act(async () => { fireEvent.submit(form); }); };
const leaveAndReturn = (rerender, node, named, again = node) => {
  rerender(away());
  expect(ask()).toHaveAccessibleName(`Discard unsaved changes to ${named}?`);
  answer("Cancel");
  rerender(page(again));
};
const nothingLeft = rerender => { rerender(away()); expect(ask()).toBeNull(); };
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe("a coordination form", () => {
  function Fixture({ save, version = 1 }) {
    const [kind, setKind] = useState("a");
    const [title, setTitle] = useState("");
    return <CoordinationForm submitLabel="Create" onSubmit={save} onSaved={() => setTitle("")} draft={{ name: "coordination:x", quiet: ["kind"], version, fields: { kind: [kind, setKind], title: [title, setTitle] } }}>
      <select aria-label="Kind" value={kind} onChange={event => setKind(event.target.value)}><option>a</option><option>b</option></select>
      <input aria-label="Title" value={title} onChange={event => setTitle(event.target.value)} />
    </CoordinationForm>;
  }
  it("comes back with every field, says when its record changed, and is forgotten once it is saved", async () => {
    const sent = later();
    const save = vi.fn(async publish => { publish({ ok: (await sent.promise) === "ok", key: "coordination.noticeSaved" }); });
    const { rerender } = render(page(<Fixture save={save} />));
    type(screen.getByLabelText("Kind"), "b");
    rerender(away());
    expect(ask()).toBeNull(); // a choice alone is not worth a question
    rerender(page(<Fixture save={save} />));
    type(screen.getByLabelText("Kind"), "b");
    type(screen.getByLabelText("Title"), "March on Friday");
    leaveAndReturn(rerender, null, "“March on Friday”", <Fixture save={save} version={2} />);
    expect(screen.getByLabelText("Kind")).toHaveValue("b");
    expect(screen.getByLabelText("Title")).toHaveValue("March on Friday");
    expect(screen.getByText(en("leave.changedSince"))).toBeVisible();
    await submit(screen.getByLabelText("Title"));
    rerender(away());
    rerender(page(<Fixture save={save} version={2} />));
    await submit(screen.getByLabelText("Title"));
    expect(save).toHaveBeenCalledTimes(1);
    await act(async () => { sent.done("ok"); });
    expect(screen.getByLabelText("Title")).toHaveValue("");
    nothingLeft(rerender);
  });
});

describe("a connection request", () => {
  it("sent again after a lost answer is the same request", async () => {
    const tr = unionNetworkCopy("en");
    const gone = new TypeError("Failed to fetch");
    const requestHandshake = vi.fn().mockRejectedValueOnce(gone).mockRejectedValueOnce(gone).mockResolvedValue({ status: "pending" });
    const node = <ConnectionHandshakeDialog target={{ id: "o1", displayName: "Harbor Office" }} chapterId="c" adapter={{ requestHandshake }} lang="en" onClose={vi.fn()} onSaved={vi.fn()} />;
    const { rerender } = render(page(node));
    type(screen.getByLabelText(tr("title")), "Joint training");
    type(screen.getByLabelText(tr("purpose")), "Share stewards");
    await submit(screen.getByLabelText(tr("title")));
    leaveAndReturn(rerender, node, "your request to Harbor Office");
    expect(screen.getByLabelText(tr("purpose"))).toHaveValue("Share stewards");
    await submit(screen.getByLabelText(tr("title")));
    expect(requestHandshake.mock.calls[1][3]).toBe(requestHandshake.mock.calls[0][3]);
    leaveAndReturn(rerender, node, "your request to Harbor Office");
    type(screen.getByLabelText(tr("purpose")), "Share stewards and training"); // other words, another request
    await submit(screen.getByLabelText(tr("title")));
    expect(requestHandshake.mock.calls[2][3]).not.toBe(requestHandshake.mock.calls[0][3]);
    nothingLeft(rerender);
  });
});

describe("the organization chart", () => {
  it("keeps a new entry, and Edit on another one asks first", async () => {
    const actor = { userId: "s", organizationId: ORGANIZATION_INTELLIGENCE_PREVIEW_ORGANIZATION, selectedHat: "admin", organizationRoles: ["admin"], membershipStatus: "active", organizationStatus: "active", mfaSatisfied: true };
    const node = <OrganizationIntelligenceView actor={actor} preview />;
    const label = async () => { await screen.findAllByText("Statewide organization"); return document.querySelector('form.oi-form input[maxlength="160"]'); };
    const { rerender } = render(page(node));
    type(await label(), "Night shift council");
    leaveAndReturn(rerender, node, "“Night shift council”");
    expect(await label()).toHaveValue("Night shift council");
    fireEvent.click(screen.getAllByRole("button", { name: /Edit/ })[0]);
    answer("Cancel");
    expect(await label()).toHaveValue("Night shift council");
    fireEvent.click(screen.getAllByRole("button", { name: /Edit/ })[0]);
    answer("Discard changes");
    expect((await label()).value).not.toBe("Night shift council");
  });
});

describe("the organization's own page", () => {
  it("keeps a structure being put together", async () => {
    const node = <SetupReviewPage api={{}} data={{ member: { id: "m", organizationId: "o", fullName: "Rae Lin" } }} organization={{ name: "Local 1", chapters: [] }} demo />;
    const { rerender } = render(page(node));
    fireEvent.click(await screen.findByRole("button", { name: en("unions.setup.addRow") }));
    const box = within(await screen.findByRole("dialog"));
    type(box.getByRole("textbox"), "Fleet campaign");
    fireEvent.click(box.getByRole("button", { name: en("unions.setup.addDialogConfirm") }));
    expect(await screen.findByDisplayValue("Fleet campaign")).toBeVisible();
    leaveAndReturn(rerender, node, "your organization structure");
    expect(await screen.findByDisplayValue("Fleet campaign")).toBeVisible();
  });
  it("opens the site guide's editor again", async () => {
    const client = { rpc: vi.fn(async () => ({ data: { state: "ready", enabled: true, canEdit: true, copy: null }, error: null })) };
    const node = <SiteGuideView client={client} onNavigate={vi.fn()} />;
    const intro = () => screen.findByLabelText(en("siteGuide.fieldIntro"));
    const { rerender } = render(page(node));
    fireEvent.click(await screen.findByRole("button", { name: en("siteGuide.edit") }));
    type(await intro(), "Start with your steward.");
    leaveAndReturn(rerender, node, "your site guide");
    expect(await intro()).toHaveValue("Start with your steward.");
  });
});

describe("integrations", () => {
  const admin = createActor({ userId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", selectedOrganizationId: "11111111-1111-4111-8111-111111111111", roles: ["admin"], membershipStatus: "active", mfaSatisfied: true });
  it("send a text message whose answer was lost under its first key", async () => {
    const base = createIntegrationControlStore();
    const data = base.getSnapshot(admin).data;
    const gone = new TypeError("Failed to fetch");
    const sendSms = vi.fn().mockRejectedValueOnce(gone).mockRejectedValueOnce(gone).mockResolvedValue({ ok: true });
    const store = { ...base, sendSms, searchSmsRecipients: async () => ({ ok: true, data: [{ userId: "j", fullName: "Jordan Lee", phoneLast4: "0123" }] }),
      getSnapshot: () => ({ ok: true, data: { ...data, providers: data.providers.map(row => row.provider === "twilio" ? { ...row, status: "connected", effective: { ...row.effective, enabled: true } } : row) } }) };
    const node = <IntegrationControlPlane store={store} actor={admin} />;
    const message = () => screen.findByLabelText("Message");
    const { rerender } = render(page(node));
    type(await screen.findByLabelText("Find a worker"), "Jordan");
    fireEvent.click(screen.getByRole("button", { name: "Search" }));
    await screen.findByRole("option", { name: /Jordan Lee/ });
    type(screen.getByLabelText("Choose a consented worker"), "j");
    type(await message(), "Meeting moved to 6 PM.");
    await submit(await message());
    leaveAndReturn(rerender, node, "your text message");
    expect(await message()).toHaveValue("Meeting moved to 6 PM.");
    expect(screen.getByLabelText("Choose a consented worker")).toHaveValue("j");
    await submit(await message());
    expect(sendSms.mock.calls[1][1]).toEqual(sendSms.mock.calls[0][1]);
    leaveAndReturn(rerender, node, "your text message");
    type(await message(), "Meeting moved to 7 PM."); // other words, another message
    await submit(await message());
    expect(sendSms.mock.calls[2][1].idempotencyKey).not.toBe(sendSms.mock.calls[0][1].idempotencyKey);
    expect(await message()).toHaveValue("");
    // Text typed while one is sent stays in the form: it is the next message.
    const sent = later();
    sendSms.mockReturnValueOnce(sent.promise);
    type(await message(), "Bring your badge.");
    await submit(await message());
    type(await message(), "Bring your badge and a pen.");
    await act(async () => { sent.done({ ok: true }); });
    expect(await message()).toHaveValue("Bring your badge and a pen.");
    await submit(await message());
    expect(sendSms.mock.calls[4][1].idempotencyKey).not.toBe(sendSms.mock.calls[3][1].idempotencyKey);
    nothingLeft(rerender);
  });
});

describe("the matching profile", () => {
  it("comes back unsaved, asks for the consent again, and is gone once published", async () => {
    const { workspace, profiles } = createConnectionPreview();
    const actor = { userId: "u", organizationId: workspace.organizationId, chapterId: workspace.chapterId, selectedHat: "admin" };
    const adapter = { workspace: async () => workspace, profiles: async () => profiles, save: vi.fn().mockRejectedValueOnce(new TypeError("Failed to fetch")).mockResolvedValue({}) };
    const node = <ConnectionSuggestions actor={actor} adapter={adapter} lang="en" />;
    const metro = () => screen.findByDisplayValue("Fall River");
    const consent = () => screen.getByRole("checkbox", { name: /I am authorized/ });
    const { rerender } = render(page(node));
    fireEvent.click(await screen.findByRole("button", { name: "Edit profile" }));
    const field = screen.getByDisplayValue(workspace.profile.location.metro);
    type(field, "Fall River");
    fireEvent.click(consent());
    leaveAndReturn(rerender, node, "your matching profile");
    await metro();
    expect(consent()).not.toBeChecked();
    fireEvent.click(consent());
    await submit(await metro());
    expect(await metro()).toBeVisible();
    await submit(await metro());
    expect(adapter.save).toHaveBeenCalledTimes(2);
    nothingLeft(rerender);
  });

  it("withdrawn after a refused publish leaves nothing typed behind", async () => {
    const { workspace, profiles } = createConnectionPreview();
    const actor = { userId: "u", organizationId: workspace.organizationId, chapterId: workspace.chapterId, selectedHat: "admin" };
    const adapter = { workspace: async () => workspace, profiles: async () => profiles, save: vi.fn().mockRejectedValueOnce(new TypeError("Failed to fetch")).mockResolvedValue({}) };
    const { rerender } = render(page(<ConnectionSuggestions actor={actor} adapter={adapter} lang="en" />));
    fireEvent.click(await screen.findByRole("button", { name: "Edit profile" }));
    const field = screen.getByDisplayValue(workspace.profile.location.metro);
    type(field, "Fall River");
    fireEvent.click(screen.getByRole("checkbox", { name: /I am authorized/ }));
    await submit(field);
    type(screen.getByDisplayValue("Fall River"), "New Bedford");
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: /Withdraw/ })); });
    expect(adapter.save).toHaveBeenLastCalledWith(workspace.chapterId, {}, false);
    nothingLeft(rerender);
  });
});

// What the page does when the answer to a save comes after the person left and came back.
describe("a form that stays open", () => {
  const landed = async (node, { ready = async () => {}, field, value, was, sent, reply }) => {
    const { rerender } = render(page(node));
    await ready();
    type(await field(), value);
    await submit(await field());
    rerender(away());
    rerender(page(node));
    await waitFor(async () => expect(await field()).toHaveValue(value));
    await act(async () => { sent.done(reply); });
    await waitFor(async () => expect(await field()).toHaveValue(was));
    nothingLeft(rerender);
  };
  it("shows a saved edit in a coordination form, and an empty one for a new record", async () => {
    function Desk({ save, fresh }) {
      const [title, setTitle] = useState("");
      return <CoordinationForm submitLabel="Create" onSubmit={save} onSaved={fresh ? () => setTitle("") : undefined} draft={{ name: "coordination:y", fields: { title: [title, setTitle] } }}>
        <input aria-label="Title" value={title} onChange={event => setTitle(event.target.value)} />
      </CoordinationForm>;
    }
    for (const fresh of [true, false]) {
      const sent = later();
      await landed(<Desk save={() => sent.promise} fresh={fresh} />, { field: async () => screen.getByLabelText("Title"), value: "March", was: fresh ? "" : "March", sent, reply: true });
      cleanup();
    }
  });
});

describe("the platform's desks", () => {
  it("keep an announcement, and a correction asks first", async () => {
    const c = announcementCopy("en");
    const post = { id: "p", revision: 1, state: "published", title_en: "Example", title_es: "Ejemplo", body_en: "Notes", body_es: "Notas", expires_at: "2099-12-31T15:00:00Z" };
    const node = <PlatformAnnouncementPublisher api={{ workspace: async () => ({ posts: [post], audit: [] }) }} locale="en" initial={{ posts: [post], audit: [] }} />;
    const title = () => screen.getByLabelText(c.titleEn);
    const { rerender } = render(page(node));
    type(title(), "New look on Monday");
    leaveAndReturn(rerender, node, "“New look on Monday”");
    expect(title()).toHaveValue("New look on Monday");
    fireEvent.click(screen.getByRole("button", { name: c.correct }));
    answer("Discard changes");
    expect(title()).toHaveValue("Example");
  });
  it("keep a form template, and another one asks first", async () => {
    const row = { key: "grievance", version: 1, label_en: "Workplace issue report", label_es: "Asunto", blurb_en: "x", blurb_es: "x", icon: "", points: 1, active: true, sort: 1, field_schema: { steps: [] } };
    const node = <AdminFormTemplateEditor api={{ loadFormTemplates: async () => [row] }} />;
    const name = () => screen.findByDisplayValue("Safety report");
    const { rerender } = render(page(node));
    fireEvent.click(await screen.findByRole("button", { name: en("admin.templates.new") }));
    type(screen.getByLabelText(en("admin.templates.labelEn")), "Safety report");
    leaveAndReturn(rerender, node, "“Safety report”");
    expect(await name()).toBeVisible();
    fireEvent.click(await screen.findByRole("button", { name: en("admin.templates.edit") }));
    expect(question()).not.toBeNull();
    answer("Cancel");
    expect(await name()).toBeVisible();
  });

  it("take a note with the leadership claim it was about, and keep the other one", async () => {
    const claims = ["c1", "c2"].map(id => ({ id, status: "pending", chapterId: id, chapterName: `${id} Campaign`, claimantName: "Casey", claimedAt: "2026-10-02T12:00:00.000Z", effectiveAt: "2026-10-05T12:00:00.000Z", inactiveLeaderCount: 2 }));
    const sent = later();
    const reject = vi.fn(() => sent.promise);
    const node = <LeadershipClaimsPanel api={{ listLeadershipClaims: async () => ({ enabled: true, inactivityMonths: 6, coolingOffHours: 72, items: claims }), rejectLeadershipClaim: reject }} />;
    const notes = () => screen.findAllByLabelText(en("leadershipClaims.note"));
    const { rerender } = render(page(node));
    type((await notes())[0], "Not elected");
    type((await notes())[1], "Ask the board");
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Reject Casey's claim for c1 Campaign" })); });
    rerender(away());
    await act(async () => { sent.done(); });
    expect(reject).toHaveBeenCalledWith("c1", "Not elected");
    rerender(page(node));
    expect((await notes()).map(field => field.value)).toEqual(["", "Ask the board"]);
    type((await notes())[1], "");
    nothingLeft(rerender);
  });
});

// Somebody else changed the record while the words waited.
describe("over a newer record", () => {
  const clashes = () => screen.queryAllByText(/^Someone else changed “.* Your version is still here/).map(line => line.textContent);
  const now = value => [expect.stringContaining(`It is now “${value}”`)];
  const back = (rerender, node) => { rerender(away()); rerender(page(node)); };

  it("a coordination form brings back only what was changed in it", () => {
    function Desk({ record, save }) {
      const [title, setTitle] = useState(record.title);
      const [open, setOpen] = useState(record.open);
      return <CoordinationForm submitLabel="Save" onSubmit={save} draft={{ name: "coordination:z", version: record.version, fields: { title: [title, setTitle], open: [open, setOpen] } }}>
        <input aria-label="Title" value={title} onChange={event => setTitle(event.target.value)} />
        <input type="checkbox" aria-label="Open to all" checked={open} onChange={event => setOpen(event.target.checked)} />
      </CoordinationForm>;
    }
    const save = vi.fn();
    const { rerender } = render(page(<Desk record={{ version: 1, title: "March", open: true }} save={save} />));
    type(screen.getByLabelText("Title"), "March on Friday");
    back(rerender, <Desk record={{ version: 2, title: "March", open: false }} save={save} />);
    expect(screen.getByLabelText("Title")).toHaveValue("March on Friday");
    expect(screen.getByLabelText("Open to all")).not.toBeChecked();
    expect(screen.getByText(en("leave.changedSince"))).toBeVisible();
  });

  it("an entry in the chart keeps its newer place, and names the label both changed", async () => {
    const { ORGANIZATION_INTELLIGENCE_PREVIEW_SNAPSHOT: snapshot } = await import("./fixtures/retired-pre-bot/src/features/organizationIntelligence/preview.js");
    expect(snapshot).toBeTruthy();
    const actor = { userId: "s", organizationId: ORGANIZATION_INTELLIGENCE_PREVIEW_ORGANIZATION, selectedHat: "admin", organizationRoles: ["admin"], membershipStatus: "active", organizationStatus: "active", mfaSatisfied: true };
    const node = <OrganizationIntelligenceView actor={actor} preview />;
    const label = async () => { await screen.findAllByText("Statewide organization"); return document.querySelector('form.oi-form input[maxlength="160"]'); };
    const { rerender } = render(page(node));
    await label();
    fireEvent.click(screen.getAllByRole("button", { name: /Edit/ })[0]);
    const was = (await label()).value;
    type(await label(), `${was}, renamed`);
    back(rerender, node); // the same record: nothing to say
    expect(await label()).toHaveValue(`${was}, renamed`);
    expect(clashes()).toEqual([]);
  });

  it("the site guide keeps the newer title, and names the introduction both changed", async () => {
    let copy = { title: "Guide", intro: "Old", helpTitle: "", helpBody: "", sections: {} };
    const client = { rpc: vi.fn(async (name, args) => (/save|set|update/.test(name) ? { data: { saved: true, args }, error: null } : { data: { state: "ready", enabled: true, canEdit: true, copy }, error: null })) };
    const node = <SiteGuideView client={client} onNavigate={vi.fn()} />;
    const intro = () => screen.findByLabelText(en("siteGuide.fieldIntro"));
    const { rerender } = render(page(node));
    fireEvent.click(await screen.findByRole("button", { name: en("siteGuide.edit") }));
    type(await intro(), "Start with your steward.");
    copy = { ...copy, title: "How this works", intro: "Ask your steward." };
    back(rerender, node);
    expect(await intro()).toHaveValue("Start with your steward.");
    expect(screen.getByLabelText(en("siteGuide.fieldTitle"))).toHaveValue("How this works");
    expect(clashes()).toEqual(now("Ask your steward."));
  });

  it("the matching profile keeps the newer sectors, and names the area both changed", async () => {
    const { workspace, profiles } = createConnectionPreview();
    let profile = workspace.profile;
    const actor = { userId: "u", organizationId: workspace.organizationId, chapterId: workspace.chapterId, selectedHat: "admin" };
    const adapter = { workspace: async () => ({ ...workspace, profile }), profiles: async () => profiles, save: vi.fn(async () => ({})) };
    const node = <ConnectionSuggestions actor={actor} adapter={adapter} lang="en" />;
    const { rerender } = render(page(node));
    fireEvent.click(await screen.findByRole("button", { name: "Edit profile" }));
    type(screen.getByDisplayValue(profile.location.metro), "Fall River");
    profile = { ...profile, shareAnalyzedIssues: !profile.shareAnalyzedIssues, location: { ...profile.location, metro: "New Bedford" } };
    back(rerender, node);
    const metro = await screen.findByDisplayValue("Fall River");
    expect(clashes()).toEqual(now("New Bedford"));
    fireEvent.click(screen.getByRole("checkbox", { name: /I am authorized/ }));
    await submit(metro);
    expect(JSON.stringify(adapter.save.mock.calls[0])).toContain(`"shareAnalyzedIssues":${profile.shareAnalyzedIssues}`);
  });

  it("an announcement is saved against the version read last, and names the title both changed", async () => {
    const c = announcementCopy("en");
    let post = { id: "p", revision: 1, state: "draft", title_en: "Example", title_es: "Ejemplo", body_en: "Notes", body_es: "Notas", expires_at: "2099-12-31T15:00:00Z", supersedes_id: null };
    const save = vi.fn(async () => ({ id: "p", revision: 3 }));
    const node = () => <PlatformAnnouncementPublisher api={{ workspace: async () => ({ posts: [post], audit: [] }), save }} locale="en" initial={{ posts: [post], audit: [] }} />;
    const title = () => screen.getByLabelText(c.titleEn);
    const { rerender } = render(page(node()));
    fireEvent.click(screen.getByRole("button", { name: c.edit }));
    type(title(), "New look on Monday");
    post = { ...post, revision: 2, title_en: "New look", body_en: "Longer notes" };
    back(rerender, node());
    expect(title()).toHaveValue("New look on Monday");
    expect(clashes()).toEqual(now("New look"));
    await submit(title());
    expect(save).toHaveBeenCalledWith(expect.objectContaining({ p_expected_revision: 2, p_title_en: "New look on Monday", p_body_en: "Longer notes" }));
  });

  it("a form template keeps its newer steps, and names the English name both changed", async () => {
    const step = (en) => ({ title: { en, es: "" }, fields: [{ key: `what_${en.toLowerCase()}`, type: "text", label: { en: "What happened", es: "" }, required: true, maxLength: 200 }] });
    let row = { key: "grievance", version: 1, label_en: "Workplace issue report", label_es: "Asunto", blurb_en: "x", blurb_es: "x", icon: "", points: 1, active: true, sort: 1, field_schema: { steps: [step("One")] } };
    const upsertFormTemplate = vi.fn(async () => ({}));
    const node = <AdminFormTemplateEditor api={{ loadFormTemplates: async () => [row], upsertFormTemplate }} />;
    const { rerender } = render(page(node));
    fireEvent.click(await screen.findByRole("button", { name: en("admin.templates.edit") }));
    type(screen.getByLabelText(en("admin.templates.labelEn")), "Grievance form");
    back(rerender, node); // read again unchanged: nothing to say
    expect(await screen.findByDisplayValue("Grievance form")).toBeVisible();
    await act(async () => {});
    expect(clashes()).toEqual([]);
    row = { ...row, version: 2, label_en: "Report a grievance", field_schema: { steps: [step("One"), step("Two")] } };
    back(rerender, node);
    await waitFor(() => expect(clashes()).toEqual(now("Report a grievance")));
    await submit(screen.getByLabelText(en("admin.templates.labelEn")));
    expect(upsertFormTemplate.mock.calls[0][0]).toMatchObject({ labelEn: "Grievance form", fieldSchema: { steps: [{ title: { en: "One" } }, { title: { en: "Two" } }] } });
  });
});
