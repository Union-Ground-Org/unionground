import { GroupTimeZonesProvider } from "../src/lib/groupTimeZones.js";
import { StrictMode } from "react";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { WorkspacePages } from "../src/components/WorkspacePages.jsx";
import { CampaignsView } from "../src/views/CampaignsView.jsx";
import { publishCampaign } from "../src/lib/campaignApi.js";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { WorkspaceThemeContext } from "../src/lib/workspaceTheme.js";
import { t } from "../src/lib/i18n.js";
import { expectHeldWriteFocus, expectOneWriteFromOneTick, expectPendingFocus } from "./helpers/busyWriteFocus.js";
import { setDisclosureOpen } from "./helpers/disclosure.js";

// A SpokenMessage that says something now (#17086).
const SPOKEN = (_text, node) => node.matches('[aria-live="polite"][aria-atomic="true"]:not(:empty)');

const draft = {
  id: "ballot-draft", kind: "ballot", scope: "chapter", chapterId: "wor",
  titleEn: "Contract vote", titleEs: "Votación del contrato", bodyEn: "", bodyEs: "",
  closesAt: new Date(Date.now() + 86400000).toISOString(), quorumTarget: 125, state: "draft", active: false,
  options: [
    { id: "yes", labelEn: "Yes", labelEs: "Sí", orderIndex: 1 },
    { id: "no", labelEn: "No", labelEs: "No", orderIndex: 2 },
  ],
};

function wrap(ui, lang = "en") {
  return render(<LanguageProvider lang={lang}>{ui}</LanguageProvider>);
}

describe("CampaignsView", () => {
  it("uses the authorized registry's counts as Fern filters", async () => {
    const open = { ...draft, id: "ballot-open", state: "open", titleEn: "Open ballot" };
    const api = { load: async () => ({ campaigns: [draft, open], canManageUnion: true }) };
    wrap(<WorkspaceThemeContext.Provider value="union-ground"><CampaignsView api={api} /></WorkspaceThemeContext.Provider>);
    const filters = screen.getByRole("group", { name: t("en", "campaigns.filters") });
    const openFilter = await within(filters).findByRole("button", { name: `${t("en", "campaigns.filter.open")} 1` });
    expect(within(filters).getByRole("button", { name: `${t("en", "campaigns.filter.all")} 2` })).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(openFilter);
    expect(openFilter).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("heading", { name: "Open ballot" })).toBeVisible();
    expect(screen.queryByRole("heading", { name: "Contract vote" })).toBeNull();
  });

  it.each([
    ["en", "Closed", "View results", "Yes", "No", "Poll results are unavailable or the response groups are too small to share."],
    ["es", "Cerradas", "Ver resultados", "Sí", "No", "Los resultados de la encuesta no están disponibles o hay muy pocas respuestas en algún grupo para compartirlos."],
  ])("opens published closed results and explains withheld results (%s)", async (lang, closedLabel, action, yes, no, unavailable) => {
    const ballot = { ...draft, id: "ballot-closed", state: "closed" };
    const pulse = { ...ballot, id: "pulse-closed", kind: "pulse", titleEn: "Closed pulse", titleEs: "Encuesta cerrada" };
    const withheld = { ...pulse, id: "pulse-withheld", titleEn: "Small pulse", titleEs: "Encuesta pequeña" };
    const rpc = vi.fn(async (_name, args) => {
      if (args.p_survey_id === withheld.id) return { data: null, error: null };
      return { data: { options: [
        { optionId: "yes", label: "Yes", labelEs: "Sí", votes: 29 },
        { optionId: "no", label: "No", labelEs: "No", votes: 18 },
      ] }, error: null };
    });
    const api = { load: async () => ({ campaigns: [draft, ballot, pulse, withheld], canManageUnion: true }) };
    wrap(<WorkspacePages view="campaigns" location={window.location.href} hat="vp" menu={false}>
      <CampaignsView api={api} engagementClient={{ rpc }} />
    </WorkspacePages>, lang);
    fireEvent.click(await screen.findByRole("button", { name: `${closedLabel} 3` }));
    expect(rpc).not.toHaveBeenCalled();

    const openResults = (campaign) => {
      const title = lang === "es" ? campaign.titleEs : campaign.titleEn;
      const card = within(screen.getByRole("heading", { name: title }).closest("article"));
      fireEvent.click(card.getByRole("button", { name: `${action}: ${title}` }));
      return card;
    };
    for (const campaign of [ballot, pulse]) {
      const card = openResults(campaign);
      expect(await card.findByText(yes)).toBeVisible();
      expect(card.getByText(no)).toBeVisible();
      expect(card.getByText("29")).toBeVisible();
      expect(card.getByText("18")).toBeVisible();
    }
    expect(await openResults(withheld).findByText(unavailable)).toBeVisible();
    expect(rpc.mock.calls).toEqual([
      ["get_ballot_tally", { p_ballot_id: ballot.id }],
      ["get_campaign_pulse_tally", { p_survey_id: pulse.id }],
      ["get_campaign_pulse_tally", { p_survey_id: withheld.id }],
    ]);
  });

  it("requires confirmation before publishing a closed poll and keeps the dialog open after failure", async () => {
    const pulse = { ...draft, id: "pulse-ready", kind: "pulse", state: "closed", titleEs: "Encuesta de turnos" };
    const writes = vi.fn()
      .mockResolvedValueOnce({ error: { code: "503", message: "Unavailable" } })
      .mockResolvedValueOnce({ data: { resultsPublished: true }, error: null });
    const rpc = vi.fn((name, args) => name === "publish_campaign_pulse_results" ? writes(args) : Promise.resolve({
      data: { resultsPublished: false, options: [
        { optionId: "yes", label: "Yes", labelEs: "Sí", votes: 18 },
        { optionId: "no", label: "No", labelEs: "No", votes: 15 },
      ] },
    }));
    const api = { load: async () => ({ campaigns: [pulse], canManageUnion: true }) };
    wrap(<WorkspacePages view="campaigns" location={window.location.href} hat="vp" menu={false}>
      <CampaignsView api={api} engagementClient={{ rpc }} />
    </WorkspacePages>, "es");
    fireEvent.click(await screen.findByRole("button", { name: "Ver resultados: Encuesta de turnos" }));
    fireEvent.click(await screen.findByRole("button", { name: "Publicar los resultados para los trabajadores" }));
    expect(writes).not.toHaveBeenCalled();

    const dialog = within(screen.getByRole("dialog", { name: "¿Publicar los resultados de la encuesta?" }));
    const publish = dialog.getByRole("button", { name: "Publicar los resultados" });
    fireEvent.click(publish);
    expect(await dialog.findByRole("alert")).toHaveTextContent("No pudimos confirmar la publicación");
    fireEvent.click(publish);
    expect(await screen.findByText("Se publicaron los resultados de la encuesta para los trabajadores.")).toBeVisible();
    expect(writes.mock.calls).toEqual([[{ p_survey_id: pulse.id }], [{ p_survey_id: pulse.id }]]);
  });

  // Ledger 1092: the server's small-group refusal reads as withheld, not as an
  // unconfirmed publish, and the dialog stays open with nothing published.
  it("says a publish the server withholds is withheld, not unconfirmed", async () => {
    const pulse = { ...draft, id: "pulse-small", kind: "pulse", state: "closed", titleEn: "Small shift pulse" };
    const writes = vi.fn().mockResolvedValue({ error: { code: "22023", message: "publish_campaign_pulse_results: poll results are withheld" } });
    const rpc = vi.fn((name, args) => name === "publish_campaign_pulse_results" ? writes(args) : Promise.resolve({
      data: { resultsPublished: false, options: [{ optionId: "yes", label: "Yes", votes: 30 }] },
    }));
    const api = { load: async () => ({ campaigns: [pulse], canManageUnion: true }) };
    wrap(<WorkspacePages view="campaigns" location={window.location.href} hat="vp" menu={false}>
      <CampaignsView api={api} engagementClient={{ rpc }} />
    </WorkspacePages>);
    fireEvent.click(await screen.findByRole("button", { name: t("en", "campaigns.viewResultsNamed", { title: "Small shift pulse" }) }));
    fireEvent.click(await screen.findByRole("button", { name: t("en", "campaigns.publishPulseResults") }));
    const dialog = within(screen.getByRole("dialog"));
    fireEvent.click(dialog.getByRole("button", { name: t("en", "campaigns.confirm.publishResults.button") }));
    expect(await dialog.findByRole("alert")).toHaveTextContent(t("en", "campaigns.pulseResultsWithheld"));
    expect(dialog.getByRole("alert")).not.toHaveTextContent(t("en", "campaigns.pulsePublishFailed"));
    expect(screen.queryByText(t("en", "campaigns.pulseResultsPublished"))).toBeNull();
    expect(writes).toHaveBeenCalledTimes(1);
  });

  // Ledger 1092: a pulse with too few answers reads as one line, never as both
  // withheld and published. The server says "published" of every ended pulse, so
  // the line claims neither that members saw the results nor that they no
  // longer do (review of #16190); the whole poll is counted, not a group of
  // answers (ledger 1149).
  it.each([
    ["en", "Too few people answered this poll to show its results. Workers cannot see them either."],
    ["es", "Muy pocas personas respondieron a esta encuesta para mostrar sus resultados. Los trabajadores tampoco pueden verlos."],
  ])("says once that too few people answered to show the results (%s)", async (lang, tooFew) => {
    const pulse = { ...draft, id: "pulse-floor", kind: "pulse", state: "closed", titleEn: "Floor pulse", titleEs: "Encuesta del mínimo" };
    const rpc = vi.fn(() => Promise.resolve({ data: { resultsPublished: true, options: null }, error: null }));
    const api = { load: async () => ({ campaigns: [pulse], canManageUnion: true }) };
    wrap(<WorkspacePages view="campaigns" location={window.location.href} hat="vp" menu={false}>
      <CampaignsView api={api} engagementClient={{ rpc }} />
    </WorkspacePages>, lang);
    fireEvent.click(await screen.findByRole("button", { name: t(lang, "campaigns.viewResultsNamed", { title: lang === "es" ? "Encuesta del mínimo" : "Floor pulse" }) }));
    expect(await screen.findByText(tooFew)).toBeVisible();
    expect(screen.queryByText(t(lang, "campaigns.pulseResultsWithheld"))).toBeNull();
    expect(screen.queryByText(t(lang, "campaigns.pulseResultsPublished"))).toBeNull();
    expect(screen.queryByRole("button", { name: t(lang, "campaigns.publishPulseResults") })).toBeNull();
  });

  it("retries a failed closed result read and clears the disclosure when the selected organization changes", async () => {
    const ballot = { ...draft, id: "ballot-retry", state: "closed" };
    const rpc = vi.fn()
      .mockResolvedValueOnce({ error: { code: "503" } })
      .mockResolvedValueOnce({ data: { options: [{ optionId: "yes", label: "Yes", votes: 0 }] }, error: null });
    const api = { load: async () => ({ campaigns: [ballot], canManageUnion: true }) };
    const client = { rpc };
    const view = (organizationId) => <LanguageProvider lang="en">
      <WorkspacePages view="campaigns" location={window.location.href} hat="vp" menu={false}>
        <CampaignsView api={api} engagementClient={client} data={{ member: { organizationId } }} />
      </WorkspacePages>
    </LanguageProvider>;
    const { rerender } = render(view("organization-a"));
    const button = await screen.findByRole("button", { name: "View results: Contract vote" });
    const card = within(button.closest("article"));
    fireEvent.click(button);
    expect(button).toHaveAttribute("aria-expanded", "true");
    expect(await card.findByRole("alert")).toHaveTextContent("Could not load campaign results.");
    fireEvent.click(card.getByRole("button", { name: "Try again" }));
    expect(await card.findByText("Yes")).toBeVisible();
    expect(card.getByText("0")).toBeVisible();
    rerender(view("organization-b"));
    expect(card.getByRole("button", { name: "View results: Contract vote" })).toHaveAttribute("aria-expanded", "false");
    expect(card.queryByText("Yes")).toBeNull();
    expect(rpc).toHaveBeenCalledTimes(2);
  });

  // #16165: only Close voting writes "closed"; the closing time ends the vote.
  it.each([
    ["en", "Closed", "Open", "Closed", "Quorum not reached. Votes: 47. Needed: 125.", "The totals are not ready yet. Try again later.", "Results are unavailable for this campaign."],
    ["es", "Cerrada", "Abiertas", "Cerradas", "No se alcanzó el quórum. Votos: 47. Necesarios: 125.", "Los totales aún no están listos. Inténtalo de nuevo más tarde.", "Los resultados de esta campaña no están disponibles."],
  ])("reads a ballot or pulse past its closing time as closed, with its result (%s)", async (lang, closed, openLabel, closedLabel, verdict, notReady, unavailable) => {
    const at = (minutes) => new Date(Date.now() + minutes * 60000).toISOString();
    const vote = (id, fields = {}) => ({ ...draft, id, titleEn: id, titleEs: id, state: "open", active: true, closesAt: at(-60), ...fields });
    const campaigns = [
      vote("Running", { closesAt: at(1440) }), vote("Ended ballot"), vote("Ended pulse", { kind: "pulse", quorumTarget: null }),
      vote("Just ended", { closesAt: at(-1) }), vote("Failed read"), vote("Refused read"),
    ];
    const options = [{ optionId: "yes", label: "Yes", labelEs: "Sí", votes: 29 }, { optionId: "no", label: "No", labelEs: "No", votes: 18 }];
    const reads = new Map();
    const rpc = vi.fn(async (name, args) => {
      const id = args.p_ballot_id ?? args.p_survey_id;
      const first = !reads.has(id);
      reads.set(id, true);
      if (id === "Failed read" && first) return { data: null, error: { code: "503" } };
      if (id === "Refused read") return { data: null, error: { code: "42501" } };
      if (name === "get_campaign_pulse_tally") return { data: { resultsPublished: true, options }, error: null };
      return { data: { totalVotes: 47, quorumTarget: 125, options: id === "Just ended" && first ? null : options }, error: null };
    });
    const api = { load: async () => ({ campaigns, canManageUnion: true }), close: vi.fn() };
    wrap(<CampaignsView api={api} engagementClient={{ rpc }} />, lang);
    fireEvent.click(await screen.findByRole("button", { name: `${openLabel} 1` }));
    expect(screen.getByRole("heading", { name: "Running" })).toBeVisible();
    expect(screen.getByRole("button", { name: t(lang, "campaigns.closeNamed", { title: "Running" }) })).toBeVisible();
    expect(screen.queryByRole("heading", { name: "Ended ballot" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: `${closedLabel} 5` }));

    // A device clock may be up to five minutes fast, so only the vote that
    // ended a minute ago still offers Close voting.
    const results = (title, closable = false) => {
      const card = within(screen.getByRole("heading", { name: title }).closest("article"));
      expect(card.getByText(closed)).toHaveClass("cam-status--closed");
      expect(card.queryAllByRole("button", { name: t(lang, "campaigns.closeNamed", { title }) })).toHaveLength(closable ? 1 : 0);
      fireEvent.click(card.getByRole("button", { name: t(lang, "campaigns.viewResultsNamed", { title }) }));
      return card;
    };
    const again = (card) => fireEvent.click(card.getByRole("button", { name: t(lang, "app.tryAgain") }));
    const ballot = results("Ended ballot");
    expect(await ballot.findByText(verdict)).toBeVisible();
    expect(ballot.getByText("29")).toBeVisible();
    expect(await results("Ended pulse").findByText("29")).toBeVisible();
    const early = results("Just ended", true);
    expect(await early.findByText(notReady)).toBeVisible();
    expect(early.queryByText(verdict)).toBeNull();
    again(early);
    expect(await early.findByText(verdict)).toBeVisible();
    const retried = results("Failed read");
    expect(await retried.findByRole("alert")).toHaveTextContent(t(lang, "campaigns.resultsLoadError"));
    again(retried);
    expect(await retried.findByText(verdict)).toBeVisible();
    expect(await results("Refused read").findByText(unavailable)).toBeVisible();
  });

  it("sorts a vote that ended by itself among the closed ones", async () => {
    const at = (days) => new Date(Date.now() + days * 86400000).toISOString();
    const vote = (id, days, state) => ({ ...draft, id, titleEn: id, titleEs: id, state, active: state === "open", closesAt: at(days) });
    const campaigns = [vote("Ended last week", -7, "open"), vote("Closed yesterday", -1, "closed"), vote("Running", 3, "open"), vote("Closed last month", -30, "closed")];
    wrap(<CampaignsView api={{ load: async () => ({ campaigns, canManageUnion: true }) }} />);
    await screen.findByRole("heading", { name: "Running" });
    expect(screen.getAllByRole("heading", { level: 3 }).map((heading) => heading.textContent)).toEqual(["Running", "Closed yesterday", "Ended last week", "Closed last month"]);
  });

  it("keeps keyboard focus when a vote ends on an open page, and asks again whether a removal result can be recorded", async () => {
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"], now: new Date("2026-12-31T12:00:00Z") });
    try {
      const vote = (id, closesAt) => ({ ...draft, id, titleEn: id, titleEs: id, state: "open", active: true, closesAt });
      const campaigns = [vote("Later ballot", "2026-12-31T18:00:00Z"), vote("Removal ballot", "2026-12-31T13:00:00Z")];
      const wait = (ms) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
      const api = {
        load: vi.fn(async () => ({ campaigns, canManageUnion: true })),
        recordRemovalOutcome: vi.fn(),
        removalDetails: vi.fn(async () => ({ enabled: true, byId: new Map([["Removal ballot", {
          targetName: "Dana Officer", targetRole: "vp", reason: "A long enough reason", outcome: null, canRecordOutcome: Date.now() >= Date.parse("2026-12-31T13:00:00Z"),
        }]]) })),
      };
      wrap(<CampaignsView api={api} />);
      await wait(0);
      const closeVoting = (title) => screen.queryByRole("button", { name: `Close voting: ${title}` });
      const removed = () => document.querySelector(".officer-removal-summary__outcomes, .officer-removal-summary .cam-btn--close");
      expect(removed()).toBeNull();
      closeVoting("Later ballot").focus();
      await wait(3600000);
      expect(closeVoting("Later ballot")).toHaveFocus();
      expect(removed()).not.toBeNull();
      expect(api.load).toHaveBeenCalledTimes(2);

      closeVoting("Removal ballot").focus();
      await wait(5 * 60000 + 1);
      expect(closeVoting("Removal ballot")).toBeNull();
      expect(document.getElementById("cam-registry-title")).toHaveFocus();

      // On the Open filter the whole card leaves.
      fireEvent.click(screen.getByRole("button", { name: "Open 1" }));
      closeVoting("Later ballot").focus();
      await wait(5 * 3600000);
      expect(screen.queryByRole("heading", { name: "Later ballot" })).toBeNull();
      expect(document.getElementById("cam-registry-title")).toHaveFocus();
    } finally {
      vi.useRealTimers();
    }
  });

  it("turns an open ballot to closed when its closing time comes, and takes Close voting away five minutes later", async () => {
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"], now: new Date("2026-12-30T12:00:00Z") });
    try {
      const campaign = { ...draft, state: "open", active: true, closesAt: "2026-12-31T13:00:00Z" };
      const wait = (ms) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
      const closeVoting = () => screen.queryByRole("button", { name: "Close voting: Contract vote" });
      wrap(<CampaignsView api={{ load: async () => ({ campaigns: [campaign], canManageUnion: true }) }} engagementClient={{ rpc: vi.fn(async () => ({ data: null, error: null })) }} />);
      await wait(0);
      await wait(25 * 3600000 - 1000);
      expect(screen.getByRole("button", { name: "Open 1" })).toBeVisible();
      expect(screen.queryByRole("button", { name: /View results/ })).toBeNull();
      await wait(1000);
      expect(screen.getByRole("button", { name: "Closed 1" })).toBeVisible();
      expect(screen.getByRole("button", { name: "View results: Contract vote" })).toBeVisible();
      expect(closeVoting()).toBeVisible();
      await wait(5 * 60000 + 1);
      expect(closeVoting()).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it.each([
    ["en", "Dec 31, 2026, 6:30 PM EST"],
    ["es", "31 dic 2026, 6:30 p. m. EST"],
  ])("uses the group time zone for a campaign close in %s", async (lang, stamp) => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-30T12:00:00Z") });
    try {
      const campaign = { ...draft, closesAt: "2026-12-31T23:30:45Z" };
      const api = { load: vi.fn().mockResolvedValue({ campaigns: [campaign], canManageUnion: true, chapterId: "wor" }), publish: vi.fn() };
      wrap(<CampaignsView api={api} />, lang);
      const title = lang === "es" ? campaign.titleEs : campaign.titleEn;
      const card = (await screen.findByRole("heading", { name: title })).closest("article");
      expect.soft(within(card).getByText(t(lang, "campaigns.summary.closes")).nextElementSibling).toHaveTextContent(stamp);

      fireEvent.click(within(card).getByRole("button", { name: t(lang, "campaigns.publishNamed", { title }) }));
      const confirmation = within(screen.getByRole("dialog"));
      expect(confirmation.getByText(t(lang, "campaigns.summary.closes")).nextElementSibling).toHaveTextContent(stamp);
      expect(api.publish).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it.each([
    ["en", "Options", "Add option", "Option 100 in English", "Remove option 100",
      "A ballot can list 2 to 100 options.",
      "This ballot already has 100 options. Remove one to add another."],
    ["es", "Opciones", "Añadir opción", "Opción 100 en inglés", "Eliminar opción 100",
      "Una votación admite entre 2 y 100 opciones.",
      "Esta votación ya tiene 100 opciones. Elimina una para añadir otra."],
  ])("explains the ballot limits before staff reach them (%s)", async (lang, options, add, last, remove, hint, reason) => {
    const campaign = {
      ...draft,
      options: Array.from({ length: 99 }, (_, index) => ({
        id: `option-${index}`, labelEn: `Choice ${index + 1}`, labelEs: `Opción ${index + 1}`,
      })),
    };
    const api = {
      load: vi.fn().mockResolvedValue({ campaigns: [campaign], canManageUnion: false, chapterId: "wor" }),
      nominationsClient: { rpc: vi.fn().mockResolvedValue({ data: { nominations: [] }, error: null }) },
    };
    wrap(<CampaignsView api={api} />, lang);
    fireEvent.click(await screen.findByRole("button", { name: /^(Edit|Editar) / }));
    const choices = screen.getByRole("group", { name: options });
    expect(within(choices).getByText(hint)).toBeVisible();
    expect(choices).toHaveAccessibleDescription(hint);

    // #11547: staff set how many options each voter may choose, 1 to the option count.
    const limit = within(choices).getByRole("spinbutton", { name: lang === "en" ? "Each voter can choose up to" : "Cada votante puede elegir hasta" });
    expect(limit).toHaveValue(1);
    expect(limit).toHaveAttribute("max", String(campaign.options.length));

    const addButton = within(choices).getByRole("button", { name: add });
    expect(addButton).not.toHaveAttribute("aria-disabled");
    fireEvent.click(addButton);
    expect(within(choices).getByLabelText(last)).toBeVisible();
    expect(limit).toHaveAttribute("max", String(campaign.options.length + 1));
    expect(addButton).toHaveAttribute("aria-disabled", "true");
    expect(addButton).toHaveAccessibleDescription(reason);
    expect(within(choices).getByText(reason)).toBeVisible();
    fireEvent.click(addButton);
    expect(within(choices).getAllByRole("textbox")).toHaveLength(200);
    fireEvent.click(within(choices).getByRole("button", { name: remove }));
    expect(addButton).not.toHaveAttribute("aria-disabled");
    expect(within(choices).queryByText(reason)).toBeNull();

    const nominations = screen.getByText(lang === "en" ? "Nominations" : "Nominaciones").closest("details");
    await setDisclosureOpen(nominations, true);
    expect(within(nominations).getByText(hint)).toBeVisible();
  });

  it("uses a labelled section so the application shell remains the only main landmark", () => {
    const api = { load: vi.fn().mockResolvedValue({ campaigns: [], canManageUnion: false, chapterId: "wor" }) };
    const view = wrap(<CampaignsView api={api} />);
    expect(view.container.querySelector("main.campaigns-screen")).toBeNull();
    expect(view.container.querySelector("section.campaigns-screen")).toHaveAccessibleName("Campaigns");
  });

  it.each([
    ["en", "Required quorum", "0 of 125 votes needed for quorum", "Quorum reached: 130 votes, 125 needed", "Next"],
    ["es", "Quórum requerido", "0 de 125 votos necesarios para el quórum", "Quórum alcanzado: 130 votos, se necesitaban 125", "Siguiente"],
  ])("reads turnout for the visible open chapter ballots once per mount (%s)", async (lang, quorumLabel, zeroTurnout, reachedTurnout, nextPage) => {
    const open = (id, days, fields = {}) => ({
      ...draft, id, titleEn: id, titleEs: id, state: "open", active: true,
      closesAt: new Date(Date.now() + days * 86400000).toISOString(), ...fields,
    });
    const campaigns = [
      draft, open("Reported", 9), open("Refused", 8), open("Missing", 7),
      open("Whole organization", 6, { scope: "union" }), open("Pulse", 5, { kind: "pulse" }),
      open("Next page ballot", 4), open("Transport failed", 3),
      open("Expired", -1), open("Closed", 2, { state: "closed", active: false }),
    ];
    const rpc = vi.fn(async (_name, { p_ballot_id: id }) => {
      if (id === "Refused") return { data: null, error: { code: "42501" } };
      if (id === "Missing") return { data: { totalVotes: null, quorumTarget: 125 }, error: null };
      if (id === "Transport failed") throw new Error("offline");
      return { data: { totalVotes: id === "Reported" ? 0 : 130, quorumTarget: 125 }, error: null };
    });
    const api = { load: vi.fn().mockResolvedValue({ campaigns, canManageUnion: true, chapterId: "wor" }) };
    wrap(<StrictMode><WorkspacePages view="campaigns" location={window.location.href} hat="steward" menu={false}>
      <CampaignsView api={api} engagementClient={{ rpc }} />
    </WorkspacePages></StrictMode>, lang);

    const card = (title) => within(screen.getByRole("heading", { name: title }).closest("article"));
    expect(await screen.findByText(zeroTurnout)).toBeVisible();
    expect(card("Reported").getByText(zeroTurnout)).toBeVisible();
    expect(screen.queryByRole("heading", { name: "Next page ballot" })).toBeNull();
    expect(rpc.mock.calls).toEqual(["Reported", "Refused", "Missing"]
      .map((id) => ["get_ballot_tally", { p_ballot_id: id }]));
    for (const title of ["Refused", "Missing", "Whole organization"]) {
      expect(card(title).getByText(quorumLabel).nextElementSibling).toHaveTextContent(/^125$/);
    }

    fireEvent.click(screen.getByRole("button", { name: nextPage }));
    expect(await screen.findByText(reachedTurnout)).toBeVisible();
    expect(card("Next page ballot").getByText(reachedTurnout)).toBeVisible();
    expect(rpc.mock.calls.slice(3)).toEqual(["Next page ballot", "Transport failed"]
      .map((id) => ["get_ballot_tally", { p_ballot_id: id }]));
    for (const title of ["Transport failed", "Expired", "Closed"]) {
      expect(card(title).getByText(quorumLabel).nextElementSibling).toHaveTextContent(/^125$/);
    }
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("renders loading then a truthful empty state and create action", async () => {
    let resolve;
    const api = { load: () => new Promise((done) => { resolve = done; }) };
    wrap(<CampaignsView api={api} />);
    expect(screen.getByText(SPOKEN)).toHaveTextContent("Loading campaigns");
    expect(screen.getByRole("button", { name: "All" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Drafts" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Open" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Closed" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /All 0/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Drafts 0/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Open 0/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Closed 0/ })).not.toBeInTheDocument();
    expect(document.querySelector(".cam-filters")).toHaveAttribute("aria-busy", "true");
    resolve({ campaigns: [], canManageUnion: false, chapterId: "wor" });
    expect(await screen.findByText("No campaigns yet")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "New campaign" })).toBeInTheDocument();
  });

  it("shows load failure with a working retry", async () => {
    const api = { load: vi.fn().mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce({ campaigns: [], canManageUnion: false, chapterId: "wor" }) };
    wrap(<CampaignsView api={api} />);
    expect(await screen.findByRole("alert")).toHaveTextContent("Campaigns are unavailable");
    expect(screen.queryByRole("button", { name: /All 0/ })).not.toBeInTheDocument();
    expect(screen.queryByText("No campaigns yet")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("No campaigns yet")).toBeInTheDocument();
    expect(api.load).toHaveBeenCalledTimes(2);
  });

  it("shows load failure when api.load hangs past the shared deadline", async () => {
    const api = { load: vi.fn(() => new Promise(() => {})) };
    wrap(<CampaignsView api={api} loadDeadlineMs={40} />);
    expect(screen.getByText(SPOKEN)).toHaveTextContent("Loading campaigns");
    expect(await screen.findByRole("alert")).toHaveTextContent("Campaigns are unavailable");
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(api.load).toHaveBeenCalledTimes(2);
  });

  it("edits a bilingual draft and requires confirmation before publishing", async () => {
    const api = {
      load: vi.fn().mockResolvedValue({ campaigns: [draft], canManageUnion: true, chapterId: "wor" }),
      saveDraft: vi.fn().mockResolvedValue({ id: draft.id, state: "draft" }),
      publish: vi.fn().mockResolvedValue({ id: draft.id, state: "open" }),
      close: vi.fn(),
    };
    wrap(<CampaignsView api={api} />);
    fireEvent.click(await screen.findByRole("button", { name: /Edit Contract vote/ }));
    expect(screen.getByRole("heading", { name: "Edit draft" })).toBeInTheDocument();
    expect(screen.getByLabelText("English title")).toHaveValue("Contract vote");
    expect(screen.getByLabelText("Spanish title")).toHaveValue("Votación del contrato");
    fireEvent.change(screen.getByLabelText("English details"), { target: { value: "Review the tentative agreement." } });
    fireEvent.change(screen.getByRole("spinbutton", { name: "Each voter can choose up to" }), { target: { value: "2" } });
    fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
    await waitFor(() => expect(api.saveDraft).toHaveBeenCalledWith(expect.objectContaining({ bodyEn: "Review the tentative agreement.", maxSelections: "2" })));
    fireEvent.click(screen.getByRole("button", { name: /Publish Contract vote/ }));
    const dialog = screen.getByRole("dialog", { name: "Publish campaign?" });
    expect(within(dialog).getByText(/125 eligible workers/)).toBeInTheDocument();
    expect(within(dialog).getByText(/workers in your campaign/i)).toBeInTheDocument();
    expect(api.publish).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole("button", { name: "Publish now" }));
    await waitFor(() => expect(api.publish).toHaveBeenCalledWith("ballot", draft.id));
  });

  // Record 8435, Nov 24 triage:  made the editor's four
  // fieldsets natively disabled while the draft saved, which also disabled the
  // pending controls inside them; Enter in a field lost the keyboard focus.
  it.each(["en", "es"])("keeps focus on a field in every editor fieldset while the draft saves in %s", async (lang) => {
    let release;
    const held = new Promise((resolve) => { release = resolve; });
    const api = {
      load: vi.fn().mockResolvedValue({ campaigns: [draft], canManageUnion: true, chapterId: "wor" }),
      saveDraft: vi.fn(async () => { await held; return { id: draft.id, state: "draft" }; }),
      publish: vi.fn(),
      close: vi.fn(),
    };
    wrap(<CampaignsView api={api} />, lang);
    const title = lang === "es" ? draft.titleEs : draft.titleEn;
    fireEvent.click(await screen.findByRole("button", { name: t(lang, "campaigns.editNamed", { title }) }));
    const form = screen.getByRole("heading", { name: t(lang, "campaigns.editor.edit") }).closest("form");
    const save = screen.getByRole("button", { name: t(lang, "campaigns.saveDraft") });
    fireEvent.click(save);
    await waitFor(() => expect(api.saveDraft).toHaveBeenCalledTimes(1));
    for (const key of ["campaigns.editor.typeScope", "campaigns.editor.copy", "campaigns.editor.timing", "campaigns.options"]) {
      const fieldset = within(form).getByRole("group", { name: t(lang, key) });
      expect(fieldset).toHaveAttribute("aria-busy", "true");
      const input = fieldset.querySelector("input:not([disabled])");
      await expectPendingFocus(input);
      expect(fireEvent.keyDown(input, { key: " " })).toBe(false);
    }
    expect(save).toHaveAccessibleName(t(lang, "campaigns.saving"));
    fireEvent.click(save);
    expect(api.saveDraft).toHaveBeenCalledTimes(1);
    await act(async () => { release(); });
  });

  it("traps confirmation focus, restores the trigger, and confirms close explicitly", async () => {
    const open = { ...draft, id: "ballot-open", state: "open", active: true };
    const api = {
      load: vi.fn().mockResolvedValue({ campaigns: [open], canManageUnion: false, chapterId: "wor" }),
      close: vi.fn().mockResolvedValue({ id: open.id, state: "closed" }),
    };
    wrap(<CampaignsView api={api} />);
    const trigger = await screen.findByRole("button", { name: /Close voting: Contract vote/ });
    trigger.focus();
    fireEvent.click(trigger);
    const dialog = screen.getByRole("dialog", { name: "Close campaign?" });
    const cancel = within(dialog).getByRole("button", { name: "Cancel" });
    const close = within(dialog).getByRole("button", { name: "Close now" });
    await waitFor(() => expect(within(dialog).getByRole("heading", { name: "Close campaign?" })).toHaveFocus());
    fireEvent.keyDown(dialog, { key: "Tab", shiftKey: true });
    expect(close).toHaveFocus();
    close.focus();
    fireEvent.keyDown(dialog, { key: "Tab" });
    expect(cancel).toHaveFocus();
    fireEvent.keyDown(dialog, { key: "Escape" });
    await waitFor(() => expect(trigger).toHaveFocus());
    expect(api.close).not.toHaveBeenCalled();

    fireEvent.click(trigger);
    fireEvent.click(within(screen.getByRole("dialog", { name: "Close campaign?" })).getByRole("button", { name: "Close now" }));
    await waitFor(() => expect(api.close).toHaveBeenCalledWith("ballot", open.id));
  });

  // The confirmation leaves
  // with the 200 ms scrim fade, focus held inside and nothing answered mid-fade.
  it("holds the confirmation for its close fade, ignores a second answer, then returns focus", async () => {
    const open = { ...draft, id: "ballot-open", state: "open", active: true };
    const api = {
      load: vi.fn().mockResolvedValue({ campaigns: [open], canManageUnion: false, chapterId: "wor" }),
      close: vi.fn().mockResolvedValue({ id: open.id, state: "closed" }),
    };
    wrap(<CampaignsView api={api} />);
    const trigger = await screen.findByRole("button", { name: /Close voting: Contract vote/ });
    trigger.focus();
    fireEvent.click(trigger);
    const dialog = screen.getByRole("dialog", { name: "Close campaign?" });
    const layer = dialog.parentElement;
    const cancel = within(dialog).getByRole("button", { name: "Cancel" });
    cancel.focus();
    fireEvent.click(cancel);
    expect(layer).toHaveAttribute("data-state", "closing");
    expect(cancel).toHaveFocus();
    fireEvent.click(within(dialog).getByRole("button", { name: "Close now" }));
    fireEvent.keyDown(dialog, { key: "Escape" });
    fireEvent.mouseDown(layer);
    expect(api.close).not.toHaveBeenCalled();
    fireEvent.transitionEnd(dialog);
    expect(layer.isConnected).toBe(true);
    fireEvent.transitionEnd(layer);
    expect(screen.queryByRole("dialog", { name: "Close campaign?" })).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
  });

  it("closes the confirmation at once under reduced motion", async () => {
    const realMatchMedia = window.matchMedia;
    window.matchMedia = vi.fn((query) => ({ matches: query.includes("prefers-reduced-motion"), media: query, addEventListener: () => {}, removeEventListener: () => {} }));
    try {
      const open = { ...draft, id: "ballot-open", state: "open", active: true };
      const api = { load: vi.fn().mockResolvedValue({ campaigns: [open], canManageUnion: false, chapterId: "wor" }), close: vi.fn() };
      wrap(<CampaignsView api={api} />);
      const trigger = await screen.findByRole("button", { name: /Close voting: Contract vote/ });
      trigger.focus();
      fireEvent.click(trigger);
      fireEvent.keyDown(screen.getByRole("dialog", { name: "Close campaign?" }), { key: "Escape" });
      expect(screen.queryByRole("dialog", { name: "Close campaign?" })).not.toBeInTheDocument();
      expect(trigger).toHaveFocus();
    } finally {
      window.matchMedia = realMatchMedia;
    }
  });

  it("keeps quorum off pulses and labels demo writes as preview-only in Spanish", async () => {
    const api = { load: vi.fn().mockResolvedValue({ campaigns: [], canManageUnion: true, chapterId: "wor" }), saveDraft: vi.fn() };
    wrap(<CampaignsView api={api} demo />, "es");
    expect(await screen.findByText("Vista previa: los cambios se restablecen al salir")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Nueva campaña" }));
    fireEvent.click(screen.getByLabelText("Encuesta rápida"));
    expect(screen.queryByLabelText("Quórum requerido")).not.toBeInTheDocument();
    expect(screen.getByText("Las encuestas rápidas no usan quórum.")).toBeInTheDocument();
  });

  it("shows the SAMPLE Voice studio without falsely labeling backed writes as preview-only", async () => {
    const api = {
      load: vi.fn().mockResolvedValue({
        campaigns: [],
        canManageUnion: true,
        chapterId: "wor",
      }),
    };
    wrap(<CampaignsView api={api} sampleStudio />);
    expect(
      screen.getByRole("heading", { name: "Survey and meeting studio" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByText("Preview: changes reset when you leave"),
    ).not.toBeInTheDocument();
    expect(await screen.findByText("No campaigns yet")).toBeInTheDocument();
  });

  it("builds, reorders, filters, and reports a failed union pulse draft", async () => {
    const open = { ...draft, id: "ballot-open", state: "open", active: true };
    const closed = { ...draft, id: "ballot-closed", state: "closed", active: false };
    const api = {
      load: vi.fn().mockResolvedValue({ campaigns: [closed, open, draft], canManageUnion: true, chapterId: "wor" }),
      saveDraft: vi.fn().mockRejectedValue(new Error("offline")),
    };
    wrap(<CampaignsView api={api} />);

    expect(await screen.findAllByText("Contract vote")).toHaveLength(3);
    fireEvent.click(screen.getByRole("button", { name: /Open 1/ }));
    expect(screen.getAllByText("Contract vote")).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: /All 3/ }));

    fireEvent.click(screen.getByRole("button", { name: "New campaign" }));
    fireEvent.click(screen.getByLabelText("Pulse"));
    fireEvent.click(screen.getByLabelText("Organization-wide"));
    fireEvent.change(screen.getByLabelText("English title"), { target: { value: "Worker pulse" } });
    fireEvent.change(screen.getByLabelText("Spanish title"), { target: { value: "Pulso de trabajadores" } });
    fireEvent.change(screen.getByLabelText("English details"), { target: { value: "Choose one." } });
    fireEvent.change(screen.getByLabelText("Spanish details"), { target: { value: "Elige una." } });
    fireEvent.change(screen.getByLabelText("Option 1 in English"), { target: { value: "Ready" } });
    fireEvent.change(screen.getByLabelText("Option 1 in Spanish"), { target: { value: "Listo" } });
    fireEvent.change(screen.getByLabelText("Option 2 in English"), { target: { value: "Not yet" } });
    fireEvent.change(screen.getByLabelText("Option 2 in Spanish"), { target: { value: "Todavía no" } });
    fireEvent.click(screen.getByRole("button", { name: "Add option" }));
    fireEvent.change(screen.getByLabelText("Option 3 in English"), { target: { value: "Unsure" } });
    fireEvent.change(screen.getByLabelText("Option 3 in Spanish"), { target: { value: "No sé" } });
    fireEvent.click(screen.getByRole("button", { name: "Move option 3 up" }));
    fireEvent.click(screen.getByRole("button", { name: "Move option 2 down" }));
    fireEvent.click(screen.getByRole("button", { name: "Remove option 3" }));
    fireEvent.click(screen.getByRole("button", { name: "Save draft" }));

    await waitFor(() => expect(api.saveDraft).toHaveBeenCalledWith(expect.objectContaining({
      kind: "pulse",
      scope: "union",
      titleEn: "Worker pulse",
      quorumTarget: "",
    })));
    expect(await screen.findByText("That campaign change could not be saved.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("heading", { name: "New campaign" })).not.toBeInTheDocument();
  });

  it("keeps a failed publish confirmation open and reports the error", async () => {
    const api = {
      load: vi.fn().mockResolvedValue({ campaigns: [draft], canManageUnion: false, chapterId: "wor" }),
      publish: vi.fn().mockRejectedValue(new Error("offline")),
    };
    wrap(<CampaignsView api={api} />);
    fireEvent.click(await screen.findByRole("button", { name: /Publish Contract vote/ }));
    fireEvent.click(within(screen.getByRole("dialog", { name: "Publish campaign?" })).getByRole("button", { name: "Publish now" }));
    // #9466: said inside the open window. Tooling ledger 739: only there, so a
    // screen reader hears it once (the page line under the scrim stays quiet).
    expect(await within(screen.getByRole("dialog", { name: "Publish campaign?" })).findByText("That campaign change could not be saved.")).toBeInTheDocument();
    expect(document.querySelector(".cam-live")).not.toHaveTextContent("That campaign change could not be saved.");
  });

  it("confirms an edited draft on its card even while the registry refresh hangs", async () => {
    const api = {
      // The page, and the read right before the save; the refresh hangs.
      load: vi.fn().mockResolvedValueOnce({ campaigns: [draft] }).mockResolvedValueOnce({ campaigns: [draft] }).mockImplementation(() => new Promise(() => {})),
      saveDraft: vi.fn().mockResolvedValue({ id: draft.id }),
    };
    wrap(<CampaignsView api={api} />);
    const edit = await screen.findByRole("button", { name: "Edit Contract vote" });
    fireEvent.click(edit);
    const save = screen.getByRole("button", { name: "Save draft" });
    save.focus();
    fireEvent.click(save);
    expect(await within(edit.closest("article")).findByText("Draft saved.")).toHaveAttribute("aria-live", "polite");
    await waitFor(() => expect(edit).toHaveFocus());
    expect(api.load).toHaveBeenCalledTimes(3);
  });

  it("confirms a draft save once in the registry when its card is filtered away during the write", async () => {
    let finish;
    const api = {
      load: vi.fn().mockResolvedValue({ campaigns: [draft] }),
      saveDraft: vi.fn(() => new Promise((resolve) => { finish = resolve; })),
    };
    wrap(<CampaignsView api={api} />);
    fireEvent.click(await screen.findByRole("button", { name: "Edit Contract vote" }));
    const save = screen.getByRole("button", { name: "Save draft" });
    save.focus();
    fireEvent.click(save);
    const open = screen.getByRole("button", { name: "Open 0" });
    open.focus();
    fireEvent.click(open);
    expect(screen.queryByRole("article")).not.toBeInTheDocument();
    await waitFor(() => expect(finish).toBeTypeOf("function"));
    await act(async () => { finish(); });
    const receipt = screen.getByText(/Contract vote.*Draft saved/);
    expect(receipt).toHaveAttribute("aria-live", "polite");
    expect(open).toHaveFocus();
    fireEvent.click(screen.getByRole("button", { name: "All 1" }));
    expect(screen.queryByText(/Contract vote.*Draft saved/)).not.toBeInTheDocument();
    expect(within(screen.getByRole("article")).getByText("Draft saved.")).not.toHaveAttribute("aria-live");
    expect(within(screen.getByRole("article")).getByText("Draft saved.")).not.toHaveAttribute("role");
    fireEvent.click(open);
    expect(screen.queryByText(/Draft saved/)).not.toBeInTheDocument();
  });

  it("does not restore opener focus after focus leaves and returns to Save during a pending write", async () => {
    let finish;
    const api = {
      load: vi.fn().mockResolvedValue({ campaigns: [draft] }),
      saveDraft: vi.fn(() => new Promise((resolve) => { finish = resolve; })),
    };
    wrap(<CampaignsView api={api} />);
    const edit = await screen.findByRole("button", { name: "Edit Contract vote" });
    fireEvent.click(edit);
    const save = screen.getByRole("button", { name: "Save draft" });
    save.focus();
    fireEvent.click(save);
    screen.getByRole("button", { name: "All 1" }).focus();
    save.focus();
    await waitFor(() => expect(finish).toBeTypeOf("function"));
    await act(async () => { finish(); });
    expect(await within(edit.closest("article")).findByText("Draft saved.")).toBeInTheDocument();
    expect(edit).not.toHaveFocus();
  });

  it("keeps a Spanish permission refusal by Save until the draft changes", async () => {
    const api = {
      load: vi.fn().mockResolvedValue({ campaigns: [draft] }),
      saveDraft: vi.fn().mockRejectedValue({ code: "42501", message: "campaign scope unavailable" }),
    };
    wrap(<CampaignsView api={api} />, "es");
    fireEvent.click(await screen.findByRole("button", { name: "Editar Votación del contrato" }));
    const form = screen.getByRole("heading", { name: "Editar borrador" }).closest("form");
    const title = within(form).getByDisplayValue(draft.titleEn);
    fireEvent.change(title, { target: { value: "Contract vote update" } });
    fireEvent.click(within(form).getByRole("button", { name: "Guardar borrador" }));
    expect(await within(form).findByRole("alert")).toHaveTextContent("Tu rol no permite este cambio");
    expect(title).toHaveValue("Contract vote update");
    fireEvent.change(title, { target: { value: "Revised vote title" } });
    expect(within(form).queryByRole("alert")).not.toBeInTheDocument();
  });
});

// The campaign writes keep focus on their control while they
// run, and a second activation in the same tick starts no second write.
describe("CampaignsView busy writes", () => {
  const api = () => ({
    load: vi.fn().mockResolvedValue({ campaigns: [draft], canManageUnion: true, chapterId: "wor" }),
    saveDraft: vi.fn(async () => ({ id: draft.id, state: "draft" })),
    publish: vi.fn(async () => ({ id: draft.id, state: "open" })),
    close: vi.fn(),
  });

  it("keeps Save draft focused while the draft is saved, and saves it once", async () => {
    const backend = api();
    wrap(<CampaignsView api={backend} />);
    fireEvent.click(await screen.findByRole("button", { name: /Edit Contract vote/ }));
    await expectHeldWriteFocus(backend.saveDraft, screen.getByRole("button", { name: "Save draft" }));
    expect(backend.saveDraft).toHaveBeenCalledTimes(1);
  });

  it("keeps Publish now focused while the campaign is published, and publishes it once", async () => {
    const backend = api();
    wrap(<CampaignsView api={backend} />);
    fireEvent.click(await screen.findByRole("button", { name: /Publish Contract vote/ }));
    const dialog = screen.getByRole("dialog", { name: "Publish campaign?" });
    await expectHeldWriteFocus(backend.publish, within(dialog).getByRole("button", { name: "Publish now" }));
    expect(backend.publish).toHaveBeenCalledExactlyOnceWith("ballot", draft.id);
  });

  it("saves a draft once when Save draft is activated twice in one tick", async () => {
    const backend = api();
    wrap(<CampaignsView api={backend} />);
    fireEvent.click(await screen.findByRole("button", { name: /Edit Contract vote/ }));
    const save = screen.getByRole("button", { name: "Save draft" });
    await expectOneWriteFromOneTick(backend.saveDraft, [() => fireEvent.click(save), () => fireEvent.click(save)]);
  });

  it("publishes once when Publish now is activated twice in one tick", async () => {
    const backend = api();
    wrap(<CampaignsView api={backend} />);
    fireEvent.click(await screen.findByRole("button", { name: /Publish Contract vote/ }));
    const publish = within(screen.getByRole("dialog", { name: "Publish campaign?" })).getByRole("button", { name: "Publish now" });
    await expectOneWriteFromOneTick(backend.publish, [() => fireEvent.click(publish), () => fireEvent.click(publish)]);
  });
});

// Exercise the real view and its wrapped PostgREST refusal.
describe("expired campaign drafts", () => {
  const now = Date.parse("2030-01-01T12:00:00Z");
  const past = new Date(now - 6 * 60000).toISOString();
  const future = new Date(now + 60000).toISOString();
  const reason = {
    en: "The close date has passed. Change it before publishing.",
    es: "La fecha de cierre ya pasó. Cámbiela antes de publicar.",
  };
  afterEach(() => vi.restoreAllMocks());

  for (const lang of ["en", "es"]) for (const kind of ["ballot", "pulse"]) {
    it(`explains the expired ${kind} in ${lang}, keeps Edit, and restores Publish after a date change`, async () => {
      vi.spyOn(Date, "now").mockReturnValue(now);
      let campaign = { ...draft, kind, closesAt: past };
      const api = {
        load: vi.fn(async () => ({ campaigns: [campaign], canManageUnion: true })),
        saveDraft: vi.fn(async (fields) => { campaign = { ...campaign, closesAt: fields.closesAt }; }),
        publish: vi.fn(),
      };
      wrap(<CampaignsView api={api} />, lang);
      expect(await screen.findByText(reason[lang])).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: /^(Publish|Publicar) / })).not.toBeInTheDocument();
      fireEvent.click(screen.getByRole("button", { name: /^(Edit|Editar) / }));
      fireEvent.change(screen.getByLabelText(lang === "es" ? "Cierra el" : "Closes at"), { target: { value: "2030-01-02T12:00" } });
      fireEvent.click(screen.getByRole("button", { name: lang === "es" ? "Guardar borrador" : "Save draft" }));
      expect(await screen.findByRole("button", { name: /^(Publish|Publicar) / })).toBeInTheDocument();
      expect(screen.queryByText(reason[lang])).not.toBeInTheDocument();
      expect(api.publish).not.toHaveBeenCalled();
    });

    it(`shows the same ${lang} reason when ${kind} expires during confirmation`, async () => {
      const clock = vi.spyOn(Date, "now").mockReturnValue(now);
      const client = { rpc: vi.fn(async () => ({ data: null, error: { code: "22023", message: "campaign is not ready to publish" } })) };
      const api = { load: async () => ({ campaigns: [{ ...draft, kind, closesAt: future }] }), publish: (type, id) => publishCampaign(client, type, id) };
      wrap(<CampaignsView api={api} />, lang);
      fireEvent.click(await screen.findByRole("button", { name: /^(Publish|Publicar) / }));
      clock.mockReturnValue(now + 60001);
      fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: lang === "es" ? "Publicar ahora" : "Publish now" }));
      await waitFor(() => expect(document.querySelector(".cam-live")).toHaveTextContent(reason[lang]));
      expect(client.rpc).toHaveBeenCalledWith("publish_vote_campaign", { p_kind: kind, p_campaign_id: draft.id });
      await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
      expect(screen.getByRole("button", { name: /^(Publish|Publicar) / })).toBeInTheDocument();
      expect(screen.getAllByText(reason[lang])).toHaveLength(1);
    });

    it.each([
      ["two minutes past", new Date(now - 2 * 60000).toISOString(), true],
      ["six minutes past", past, false],
      ["two minutes before", new Date(now + 2 * 60000).toISOString(), true],
      ["null close time", null, true],
    ])(`keeps the server in charge for ${kind} in ${lang}: %s`, async (_label, closesAt, publishable) => {
      vi.spyOn(Date, "now").mockReturnValue(now);
      const client = { rpc: vi.fn(async () => ({ data: null, error: { code: "22023", message: "campaign is not ready to publish" } })) };
      const api = { load: async () => ({ campaigns: [{ ...draft, kind, closesAt }] }), publish: (type, id) => publishCampaign(client, type, id) };
      wrap(<CampaignsView api={api} />, lang);
      await screen.findByRole("button", { name: /^(Edit|Editar) / });
      const publish = screen.queryByRole("button", { name: /^(Publish|Publicar) / });
      if (publishable) {
        expect(publish).toBeInTheDocument();
        expect(screen.queryByText(reason[lang])).not.toBeInTheDocument();
      } else {
        expect(publish).not.toBeInTheDocument();
        expect(screen.getByText(reason[lang])).toBeInTheDocument();
      }
      if (_label === "two minutes past") {
        fireEvent.click(publish);
        fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: lang === "es" ? "Publicar ahora" : "Publish now" }));
        await waitFor(() => expect(document.querySelector(".cam-live")).toHaveTextContent(reason[lang]));
        expect(screen.getAllByText(reason[lang])).toHaveLength(1);
        expect(screen.getByRole("button", { name: /^(Publish|Publicar) / })).toBeInTheDocument();
        expect(client.rpc).toHaveBeenCalledWith("publish_vote_campaign", { p_kind: kind, p_campaign_id: draft.id });
      } else expect(client.rpc).not.toHaveBeenCalled();
    });
  }

  it.each([
    ["22023", "campaign not found", true, "This campaign is no longer available for this change. Check its status in the registry."],
    ["42501", "campaign is not ready to publish", true, "Your permission to manage campaigns for that audience changed, so the confirmation was closed."],
    ["22023", "campaign is not ready to publish", false, "This campaign is no longer available for this change. Check its status in the registry."],
    ["", "Network request failed", true, null],
  ])("does not blame close time for unrelated refusal %s / %s (expired: %s)", async (code, message, expires, closedNotice) => {
    const clock = vi.spyOn(Date, "now").mockReturnValue(now);
    const client = { rpc: async () => ({ data: null, error: { code, message } }) };
    const api = { load: async () => ({ campaigns: [{ ...draft, closesAt: future }] }), publish: (type, id) => publishCampaign(client, type, id) };
    wrap(<CampaignsView api={api} />);
    fireEvent.click(await screen.findByRole("button", { name: /^Publish / }));
    if (expires) clock.mockReturnValue(now + 60001);
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Publish now" }));
    if (closedNotice) {
      await waitFor(() => expect(document.querySelector(".cam-live")).toHaveTextContent(closedNotice));
      expect(document.querySelector(".cam-live")).not.toHaveTextContent(reason.en);
    } else {
      const dialog = screen.getByRole("dialog");
      await waitFor(() => expect(within(dialog).getByRole("alert")).toHaveTextContent("That campaign change could not be saved."));
      expect(within(dialog).getByRole("alert")).not.toHaveTextContent(reason.en);
      expect(document.querySelector(".cam-live")).not.toHaveTextContent(reason.en);
    }
  });
});

it("edits a vote on its own chapter clock and saves the second reading of the repeated hour", async () => {
  const zones = { released: true, organization: { timeZone: "Europe/Berlin" }, chapters: [{ chapterId: "wor", timeZone: "America/Los_Angeles" }] };
  const api = {
    load: vi.fn().mockResolvedValue({ campaigns: [{ ...draft, closesAt: "2027-11-07T08:00:00Z" }], canManageUnion: true, chapterId: "other" }),
    saveDraft: vi.fn().mockResolvedValue({ id: draft.id, state: "draft" }),
  };
  wrap(<GroupTimeZonesProvider value={{ ready: true, zones }}><CampaignsView api={api} /></GroupTimeZonesProvider>);
  fireEvent.click(await screen.findByRole("button", { name: /Edit Contract vote/ }));
  const closes = screen.getByLabelText(t("en", "campaigns.closesAt"));
  expect(closes).toHaveValue("2027-11-07T01:00");
  fireEvent.change(closes, { target: { value: "2027-11-07T01:30" } });
  fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
  await waitFor(() => expect(api.saveDraft).toHaveBeenCalledWith(expect.objectContaining({ closesAt: "2027-11-07T09:30:00.000Z" })));
});
