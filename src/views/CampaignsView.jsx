import { WorkspaceStatusState } from "../components/WorkspaceStatusState.jsx";
import { useCallback, useContext, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { PlaneHeader } from "../components/PlaneHeader.jsx";
import { useLang } from "../lib/LanguageContext.jsx";
import { inReaderLanguage } from "../lib/bilingualContent.js";
import { formatGroupMoment } from "../lib/i18n/zonedDates.js";
import { formatReaderMoment } from "../lib/i18n/readerMoment.js";
import { useModalIsolation } from "../lib/useModalIsolation.js";
import { returnFocusAfterModal, useModalExit } from "../lib/useTransitionPresence.js";
import { DemoVoiceStudio } from "../components/DemoVoiceStudio.jsx";
import { WorkspaceSection, useWorkspace, useWorkspaceTitle, workspaceHref, WorkspaceListPager, workspaceListRows } from "../components/WorkspacePages.jsx";
import { PageExplainer, PageWithHelp } from "../features/pageExplainers/PageExplainer.jsx";
import { StaffEngagement } from "../features/engagement/StaffEngagement.jsx";
import { SHELL_LOAD_DEADLINE_MS, withLoadDeadline } from "../lib/loadDeadline.js";
import { OfficerRemovalEditor, OfficerRemovalSummary, REMOVAL_LABELS, emptyRemovalDraft, removalDraftFromCampaign } from "../features/governance/OfficerRemovalEditor.jsx";
import { NominationsManager } from "../features/elections/NominationsManager.jsx";
import { ArchivedCampaignDrafts } from "../features/elections/ArchivedCampaignDrafts.jsx";
import { BusyButton, BusyFieldset } from "../components/BusyControls.jsx";
import { DEFAULT_BALLOT_SELECTIONS, MAX_BALLOT_OPTIONS, MIN_CAMPAIGN_OPTIONS, maxCampaignOptions, MULTI_PICK_BALLOT_AUTHORING_OPEN, ballotSelectionLimit } from "../lib/campaignOptions.js";
import { CAMPAIGN_PUBLISH_CLOCK_ALLOWANCE_MS, campaignCloseDatePassed, campaignPublishWithdrawn, isCampaignCloseDateRefusal } from "../lib/campaignPublish.js";
import { publishCampaignPulseResults } from "../lib/campaignApi.js";
import { missedQuorum, quorumTurnoutText } from "../lib/quorumTurnout.js";
import { runBusyWrite } from "../lib/busyWrite.js";
import { isSignInRefusal, rpcRefusalKey, sharedDemoAccountRefusalKey, sharedDemoPracticeRefusalKey } from "../lib/rpcErrorText.js";
import { usePageExplainerAccess } from "../features/pageExplainers/access.js";
import { ArrivalCount, ChartArrival } from "../components/ChartArrival.jsx";
import { KeptClashes } from "../components/KeptClashes.jsx";
import { useKeptAgain, useKeptEdit } from "../lib/keptDrafts.jsx";
import { readStored, sharedEditKeptText, sharedEditStopText } from "../lib/useSharedFormEdit.js";
import { usesFernLayout, WorkspaceThemeContext } from "../lib/workspaceTheme.js";
import "./fern-campaign-workspaces.css";
import "./campaignButtons.css";
import { groupEntryZone, useGroupTimeZones, useViewerTimeZone, viewerTimeZone } from "../lib/groupTimeZones.js";
import { GroupClockNote, GroupInstantInput, unresolvedTime } from "../components/GroupTimeInput.jsx";
import SpokenMessage from "../components/SpokenMessage.jsx";

// These RPCs share 22023 across unrelated validation and stale-data refusals.
// Match the deployed messages behind that code and never render the raw text.
const CAMPAIGN_INPUT_REFUSALS = new Map([
  ["both campaign titles are required", "campaigns.refusal.title"],
  ["campaign details are too long", "campaigns.refusal.details"],
  ["close time is required", "campaigns.refusal.closeTime"],
  ["ballot quorum is required", "campaigns.refusal.quorum"],
  ["campaigns need between 2 and 20 options", "campaigns.refusal.optionCount"],
  ["campaigns need between 2 and 100 options", "campaigns.refusal.ballotOptionCount"],
  ["invalid ballot selection limit", "campaigns.refusal.selectionLimit"],
  ["both option labels are required", "campaigns.refusal.optionLabels"],
  ["campaign not found", "campaigns.refusal.unavailable"],
  ["a removal reason of at least 10 characters is required", "campaigns.refusal.removalReason"],
  ["officer not found in this scope", "campaigns.refusal.officer"],
  ["voting has not ended", "campaigns.refusal.votingOpen"],
  ["removal outcome already recorded", "campaigns.refusal.alreadyRecorded"],
  ["officer is no longer in this organization", "campaigns.refusal.officerLeft"],
]);

// The closed ballot's verdict on its quorum, from the tally's own counts. A
// tally without a readable total, or a ballot without a quorum, says nothing.
function QuorumVerdict({ quorum, t }) {
  if (!Number.isSafeInteger(quorum.totalVotes) || quorum.totalVotes < 0 || !(quorum.quorumTarget > 0)) return null;
  return <p className="cam-quorum-verdict"><strong>{t(missedQuorum(quorum) ? "campaigns.quorumMissed" : "campaigns.quorumMet",
    { votes: quorum.totalVotes, target: quorum.quorumTarget })}</strong></p>;
}

function OpenBallotQuorum({ ballotId, target, client, t }) {
  const [turnout, setTurnout] = useState(null);
  useEffect(() => {
    let stale = false;
    async function readTurnout() {
      // Wait for effect cleanup before dispatching, including a StrictMode replay.
      await Promise.resolve();
      if (stale) return;
      try {
        const { data, error } = await client.rpc("get_ballot_tally", { p_ballot_id: ballotId });
        if (stale || error || !data) return;
        const { totalVotes, quorumTarget } = data;
        if (!Number.isSafeInteger(totalVotes) || totalVotes < 0 || !Number.isSafeInteger(quorumTarget) || quorumTarget <= 0) return;
        setTurnout({ client, quorum: { totalVotes, quorumTarget } });
      } catch {
        // The registry quorum target is the fallback for an unavailable tally.
      }
    }
    void readTurnout();
    return () => { stale = true; };
  }, [ballotId, client]);
  return <dd>{turnout?.client === client ? quorumTurnoutText(t, turnout.quorum) : target}</dd>;
}

function CampaignTally({ campaign, zone, client, deadline, lang, t }) {
  const { id, kind } = campaign;
  const ended = votingEnded(campaign);
  const [tally, setTally] = useState(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let current = true;
    async function read() {
      await Promise.resolve();
      if (!current) return;
      try {
        const request = kind === "ballot"
          ? client.rpc("get_ballot_tally", { p_ballot_id: id })
          : client.rpc("get_campaign_pulse_tally", { p_survey_id: id });
        const { data, error } = await withLoadDeadline(request, deadline);
        if (error && !["22023", "42501"].includes(error.code)) throw error;
        if (current) setTally({
          client, attempt, refused: Boolean(error), options: error ? null : data?.options,
          quorum: error || kind !== "ballot" ? null : { totalVotes: data?.totalVotes, quorumTarget: Number(data?.quorumTarget ?? campaign.quorumTarget) },
          resultsPublished: error ? undefined : data?.resultsPublished,
        });
      } catch {
        if (current) setTally({ client, attempt, failed: true });
      }
    }
    void read();
    return () => { current = false; };
  }, [client, id, kind, deadline, attempt, campaign.quorumTarget]);

  if (tally?.client !== client || tally.attempt !== attempt) return <p role="status">{t("campaigns.resultsLoading")}</p>;
  if (tally.failed) return <div>
    <p role="alert">{t("campaigns.resultsLoadError")}</p>
    <button className="cam-btn cam-btn--quiet" type="button" onClick={() => setAttempt(attempt + 1)}>{t("app.tryAgain")}</button>
  </div>;
  // The server marks every ended pulse as published and leaves the options out
  // when too few people answered, whether anybody ever saw them or not. One
  // line says so, not "withheld" beside "published to members".
  if (kind === "pulse" && tally.resultsPublished === true && !tally.options?.length) {
    return <SpokenMessage>{t("campaigns.pulseResultsTooFew")}</SpokenMessage>;
  }
  // The server gives the totals from the closing time on. An answer without
  // them means that by its clock the vote still runs: no verdict on the quorum
  // yet, and the read is worth another try.
  if (ended && !tally.refused && !tally.options?.length) return <div>
    <SpokenMessage>{t("campaigns.resultsNotReady")}</SpokenMessage>
    <button className="cam-btn cam-btn--quiet" type="button" onClick={() => setAttempt(attempt + 1)}>{t("app.tryAgain")}</button>
  </div>;
  return <>
    {tally.quorum && <QuorumVerdict quorum={tally.quorum} t={t} />}
    {tally.options?.length ? <dl className="cam-card__meta" aria-label={t("voting.resultsKicker")}>
      {tally.options.map((option) => <div key={option.optionId}>
        <dt>{inReaderLanguage(lang, option.label, option.labelEs)}</dt>
        <dd>{option.votes.toLocaleString(lang)}</dd>
      </div>)}
    </dl> : <SpokenMessage>{t(kind === "pulse" ? "campaigns.pulseResultsWithheld" : "campaigns.resultsUnavailable")}</SpokenMessage>}
    {kind === "pulse" && typeof tally.resultsPublished === "boolean" && (
      <PublishPulseResults campaign={campaign} zone={zone} client={client} deadline={deadline} alreadyPublished={tally.resultsPublished} t={t} />
    )}
  </>;
}

function PublishPulseResults({ campaign, zone, client, deadline, alreadyPublished, t }) {
  const [confirm, setConfirm] = useState(false);
  const [published, setPublished] = useState(alreadyPublished);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const writeRef = useRef(new Set());
  const confirmExit = useModalExit(confirm ? campaign : null);

  function publish() {
    return runBusyWrite(writeRef, campaign.id, async () => {
      setPending(true);
      setError("");
      try {
        await withLoadDeadline(publishCampaignPulseResults(client, campaign.id), deadline);
        setPublished(true);
        setConfirm(false);
      } catch (cause) {
        const withheld = cause?.code === "22023" && String(cause.message).split(": ").at(-1) === "poll results are withheld";
        setError(withheld ? "campaigns.pulseResultsWithheld" : "campaigns.pulsePublishFailed");
      } finally {
        setPending(false);
      }
    });
  }

  return <>
    {published ? <SpokenMessage>{t("campaigns.pulseResultsPublished")}</SpokenMessage> : (
      <button className="cam-btn cam-btn--go" type="button" onClick={() => {
        setError("");
        setConfirm(true);
      }}>{t("campaigns.publishPulseResults")}</button>
    )}
    {confirmExit.shown && <ConfirmDialog
      campaign={campaign}
      zone={zone}
      action="publishResults"
      busy={pending}
      error={error}
      closing={confirmExit.closing}
      onTransitionEnd={confirmExit.onTransitionEnd}
      onCancel={() => setConfirm(false)}
      onConfirm={publish}
    />}
  </>;
}

function CampaignResults({ campaign, zone, client, deadline, lang, t }) {
  const [open, setOpen] = useState(false);
  const panelId = useId();
  const title = campaignTitle(campaign, lang);
  return <>
    <button className="cam-btn cam-btn--quiet" type="button" aria-expanded={open} aria-controls={panelId}
      aria-label={t("campaigns.viewResultsNamed", { title })} onClick={() => setOpen(!open)}>
      {t("campaigns.viewResults")}
    </button>
    <div id={panelId} hidden={!open}>
      {open && <CampaignTally campaign={campaign} zone={zone} client={client} deadline={deadline} lang={lang} t={t} />}
    </div>
  </>;
}

function isCampaignStaleOrPermissionRefusal(error) {
  const code = error?.code == null ? "" : String(error.code);
  if (code !== "22023" && code !== "42501") return false;
  if (sharedDemoPracticeRefusalKey(error) || sharedDemoAccountRefusalKey(error)) return false;
  if (isSignInRefusal(error)) return false;
  return true;
}

function campaignRefusalKey(error, fallback) {
  const message = String(error?.message ?? "").split(": ").at(-1);
  if (error?.code === "42501" && message === "officer removal ballots are turned off") return "officerRemoval.off";
  const validation = error?.code === "22023" ? CAMPAIGN_INPUT_REFUSALS.get(message) : undefined;
  return rpcRefusalKey(error, validation || fallback);
}

function emptyDraft(scope = "chapter") {
  return {
    id: "", kind: "ballot", scope, titleEn: "", titleEs: "",
    bodyEn: "", bodyEs: "", closesAt: new Date(Math.floor(Date.now() / 60000) * 60000 + (7 * 86400000)).toISOString(),
    // Empty, and the field is required: a ballot never goes out with a quorum
    // of 1 that nobody chose.
    quorumTarget: "",
    maxSelections: DEFAULT_BALLOT_SELECTIONS,
    options: [{ labelEn: "", labelEs: "" }, { labelEn: "", labelEs: "" }],
  };
}

// A Spanish field saved as the English fallback reopens blank, so the editor
// never shows English text in a Spanish box.
function ownSpanish(english, spanish) {
  return spanish && spanish !== english ? spanish : "";
}

export function draftFromCampaign(campaign) {
  return {
    id: campaign.id, kind: campaign.kind, scope: campaign.scope,
    titleEn: campaign.titleEn || "", titleEs: ownSpanish(campaign.titleEn, campaign.titleEs),
    bodyEn: campaign.bodyEn || "", bodyEs: campaign.bodyEs || "",
    closesAt: campaign.closesAt,
    quorumTarget: campaign.kind === "ballot" ? Number(campaign.quorumTarget) || 1 : null,
    maxSelections: campaign.kind === "ballot" ? ballotSelectionLimit(campaign.maxSelections, campaign.options.length) : null,
    options: campaign.options.map((option) => ({ labelEn: option.labelEn || "", labelEs: ownSpanish(option.labelEn, option.labelEs) })),
  };
}

// Of both editors, for "Someone else changed …"; the form's own names.
const draftLabelKey = (name) => DRAFT_LABELS[name.split(".")[1]] ?? REMOVAL_LABELS[name.split(".")[1]] ?? "";
// The choices and how many one may take; a removal's reason, title and text
// about that officer.
const DRAFT_GROUPS = [["draft.options", "draft.maxSelections"],
  ["targetUserId", "reason", "titleEn", "titleEs", "bodyEn", "bodyEs"].map((name) => `removalDraft.${name}`)];
const DRAFT_LABELS = { scope: "campaigns.editor.typeScope", titleEn: "campaigns.titleEn", titleEs: "campaigns.titleEs", bodyEn: "campaigns.bodyEn", bodyEs: "campaigns.bodyEs", closesAt: "campaigns.closesAt", quorumTarget: "campaigns.quorum", maxSelections: "campaigns.maxSelections", options: "campaigns.options" };
function shownDraftValue(t, lang, name, value, zone) {
  if (name === "scope") return t(`campaigns.scope.${value}`);
  if (name === "closesAt") return formatGroupMoment(value, lang, zone);
  if (name === "options") return value.map((option) => [option.labelEn, option.labelEs].filter(Boolean).join(" / ")).join("\n");
  return value;
}

function campaignTitle(campaign, lang) {
  return inReaderLanguage(lang, campaign.titleEn, campaign.titleEs);
}

// Only Close voting writes "closed", but a ballot or pulse past its closing
// time takes no more votes, members read it as Closed, and the server already
// gives staff its totals. Leaders read the same word and result.
function votingEnded(campaign) {
  return campaign.state === "open" && campaignCloseDatePassed(campaign.closesAt);
}

function shownState(campaign) {
  return votingEnded(campaign) ? "closed" : campaign.state;
}

function stateOrder(state) {
  return state === "draft" ? 0 : state === "open" ? 1 : 2;
}

function DraftAction({ feedback, announce = true, children }) {
  return <div className="cam-feedback-action">
    {children}
    <p className="cam-feedback" aria-live={announce ? "polite" : undefined} aria-atomic={announce ? "true" : undefined}>{feedback}</p>
  </div>;
}

function trackPressFocus(control) {
  let moved = false;
  const markMoved = () => { moved = true; };
  const hadFocus = control && document.activeElement === control;
  if (hadFocus) control.addEventListener("blur", markMoved, { once: true });
  return () => {
    if (!hadFocus) return false;
    control.removeEventListener("blur", markMoved);
    return !moved && document.activeElement === control;
  };
}

function hasResultAction(rows, removalDetails, campaign, isOutcome) {
  return rows.some((row) => row.id === campaign.id && row.kind === campaign.kind
    && (isOutcome ? removalDetails.has(row.id) : row.state === "draft"));
}

// The confirmation closes with the prototype modal's 200 ms scrim fade
//: it keeps focus
// and ignores every further answer until it has gone, then hands focus back
// to the control that opened it, or to the registry heading when a publish or
// close took that control away.
function ConfirmDialog({ campaign, action, zone, busy, error = "", closing = false, onTransitionEnd, onCancel, onConfirm }) {
  const { t, lang } = useLang();
  const viewerZone = useViewerTimeZone();
  const layerRef = useRef(null);
  const headingRef = useRef(null);
  const returnFocusRef = useRef(typeof document === "undefined" ? null : document.activeElement);
  useModalIsolation(layerRef);
  useEffect(() => {
    const returnFocus = returnFocusRef.current;
    headingRef.current?.focus();
    return () => {
      returnFocusAfterModal(returnFocus?.isConnected ? returnFocus : document.getElementById("cam-registry-title"));
    };
  }, []);
  const publishing = action === "publish" || action === "publishResults";
  const settled = !busy && !closing;
  const cancel = () => { if (settled) onCancel(); };
  const onKeyDown = (event) => {
    if (event.key === "Escape") {
      if (busy && !closing) return;
      event.preventDefault();
      cancel();
      return;
    }
    if (event.key !== "Tab") return;
    const focusable = [...event.currentTarget.querySelectorAll("button:not([disabled]), [href], [tabindex]:not([tabindex='-1'])")];
    if (!focusable.length) {
      event.preventDefault();
      headingRef.current?.focus();
      return;
    }
    const [first] = focusable;
    const last = focusable.at(-1);
    if (event.shiftKey && (document.activeElement === first || document.activeElement === headingRef.current)) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  };
  return (
    <div
      ref={layerRef}
      className="cam-dialog-layer"
      data-state={closing ? "closing" : undefined}
      onTransitionEnd={onTransitionEnd}
      onMouseDown={(event) => {
        if (event.target !== event.currentTarget) return;
        event.preventDefault();
        cancel();
      }}
    >
      <section className="cam-dialog" role="dialog" aria-modal="true" aria-labelledby="cam-confirm-title" onKeyDown={onKeyDown}>
        <p className="cam-kicker">{t(`campaigns.confirm.${action}.kicker`)}</p>
        <h2 id="cam-confirm-title" ref={headingRef} tabIndex="-1">{t(`campaigns.confirm.${action}.title`)}</h2>
        <p>{t(`campaigns.confirm.${action}.body`)}</p>
        <dl className="cam-summary">
          <div><dt>{t("campaigns.summary.campaign")}</dt><dd>{campaignTitle(campaign, lang)}</dd></div>
          <div><dt>{t("campaigns.summary.eligible")}</dt><dd>{t(campaign.scope === "union" ? "campaigns.scope.unionAudience" : "campaigns.scope.chapterAudience")}</dd></div>
          <div><dt>{t("campaigns.summary.closes")}</dt><dd>{formatReaderMoment(campaign.closesAt, lang, viewerZone, zone)}</dd></div>
          {campaign.kind === "ballot" && <div><dt>{t("campaigns.quorum")}</dt><dd>{t("campaigns.quorumCount", { count: campaign.quorumTarget })}</dd></div>}
          <div><dt>{t("campaigns.options")}</dt><dd>{campaign.options.length}</dd></div>
        </dl>
        {error && <p className="cam-help" role="alert">{t(error)}</p>}
        <div className="cam-actions">
          <BusyButton className="cam-btn cam-btn--quiet" type="button" onClick={cancel} pending={busy}>{t("campaigns.cancel")}</BusyButton>
          <BusyButton className={`cam-btn ${publishing ? "cam-btn--go" : "cam-btn--close"}`} type="button" onClick={() => { if (!closing) onConfirm(); }} pending={busy}>
            {busy ? t("campaigns.saving") : t(`campaigns.confirm.${action}.button`)}
          </BusyButton>
        </div>
      </section>
    </div>
  );
}

function CampaignEditor({ kept, draft, setDraft, canManageUnion, canManageChapter = true, busy, error = "", zoneFor, onCancel, onSave }) {
  const { t, lang } = useLang();
  const clockNoteId = useId();
  const optionHelpId = useId();
  const selectionHelpId = useId();
  const quorumHelpId = useId();
  const titleRef = useRef(null);
  const isBallot = draft.kind === "ballot";
  const maxOptions = maxCampaignOptions(draft.kind);
  const optionsFull = draft.options.length >= maxOptions;
  useEffect(() => { titleRef.current?.focus(); }, []);
  const set = (key, value) => setDraft((current) => ({ ...current, [key]: value }));
  const updateOption = (index, key, value) => set("options", draft.options.map((option, at) => at === index ? { ...option, [key]: value } : option));
  const moveOption = (index, by) => {
    const to = index + by;
    if (to < 0 || to >= draft.options.length) return;
    const next = [...draft.options];
    [next[index], next[to]] = [next[to], next[index]];
    set("options", next);
  };
  const submit = (event) => {
    event.preventDefault();
    if (zoneFor(draft) && draft.closesAt && !unresolvedTime(draft.closesAt)) onSave(draft);
  };
  return (
    <form className="cam-editor" onSubmit={submit} aria-busy={busy}>
      <div className="cam-editor__head">
        <div><p className="cam-kicker">{t("campaigns.editor.kicker")}</p><h2 ref={titleRef} tabIndex="-1">{t(draft.id ? "campaigns.editor.edit" : "campaigns.editor.new")}</h2></div>
        <BusyButton className="cam-btn cam-btn--quiet" type="button" onClick={onCancel} pending={busy}>{t("campaigns.cancel")}</BusyButton>
      </div>
      <BusyFieldset className="cam-fieldset" pending={busy}><legend>{t("campaigns.editor.typeScope")}</legend>
        <div className="cam-choice-row">
          <label><input type="radio" name="cam-kind" checked={draft.kind === "ballot"} onChange={() => set("kind", "ballot")} disabled={Boolean(draft.id)} /> {t("campaigns.kind.ballot")}</label>
          <label><input type="radio" name="cam-kind" checked={draft.kind === "pulse"} onChange={() => set("kind", "pulse")} disabled={Boolean(draft.id)} /> {t("campaigns.kind.pulse")}</label>
        </div>
        <div className="cam-choice-row">
          {canManageChapter && <label><input type="radio" name="cam-scope" checked={draft.scope === "chapter"} onChange={() => set("scope", "chapter")} /> {t("campaigns.scope.chapter")}</label>}
          {canManageUnion && <label><input type="radio" name="cam-scope" checked={draft.scope === "union"} onChange={() => set("scope", "union")} /> {t("campaigns.scope.union")}</label>}
        </div>
        <p className="cam-help">{t(draft.scope === "union" ? "campaigns.scope.unionHelp" : "campaigns.scope.chapterHelp")}</p>
      </BusyFieldset>
      <BusyFieldset className="cam-fieldset" pending={busy}><legend>{t("campaigns.editor.copy")}</legend>
        <p className="cam-help">{t("campaigns.spanishOptional")}</p>
        <div className="cam-grid">
          <label className="cam-field"><span>{t("campaigns.titleEn")}</span><input value={draft.titleEn} onChange={(e) => set("titleEn", e.target.value)} minLength="3" maxLength="160" required /></label>
          <label className="cam-field"><span>{t("campaigns.titleEs")}</span><input value={draft.titleEs} onChange={(e) => set("titleEs", e.target.value)} minLength="3" maxLength="160" /></label>
          <label className="cam-field"><span>{t("campaigns.bodyEn")}</span><textarea value={draft.bodyEn} onChange={(e) => set("bodyEn", e.target.value)} maxLength="1000" /></label>
          <label className="cam-field"><span>{t("campaigns.bodyEs")}</span><textarea value={draft.bodyEs} onChange={(e) => set("bodyEs", e.target.value)} maxLength="1000" /></label>
        </div>
      </BusyFieldset>
      <BusyFieldset className="cam-fieldset" pending={busy}><legend>{t("campaigns.editor.timing")}</legend>
        <div className="cam-grid cam-grid--timing">
          <label className="cam-field"><span>{t("campaigns.closesAt")}</span><GroupInstantInput value={draft.closesAt} onChange={(value) => set("closesAt", value)} zone={zoneFor(draft)} noteId={clockNoteId} required /></label>
          <GroupClockNote id={clockNoteId} zone={zoneFor(draft)} />
          {draft.kind === "ballot" ? <label className="cam-field"><span>{t("campaigns.quorum")}</span><input type="number" value={draft.quorumTarget} min="1" max="1000000" onChange={(e) => set("quorumTarget", e.target.value)} aria-describedby={quorumHelpId} required /></label> : <p className="cam-help cam-help--boxed">{t("campaigns.pulseNoQuorum")}</p>}
        </div>
        {isBallot && <p className="cam-help" id={quorumHelpId}>{t("campaigns.quorumHelp")}</p>}
      </BusyFieldset>
      <BusyFieldset className="cam-fieldset" pending={busy} aria-describedby={isBallot ? optionHelpId : undefined}><legend>{t("campaigns.options")}</legend>
        {isBallot && <p className="cam-help" id={optionHelpId}>{t("campaigns.ballotOptionLimits", { min: MIN_CAMPAIGN_OPTIONS, max: MAX_BALLOT_OPTIONS })}</p>}
        <div className="cam-options">
          {draft.options.map((option, index) => <div className="cam-option" key={`option-${index}`}>
            <span className="cam-option__number">{index + 1}</span>
            <label className="cam-field"><span>{t("campaigns.optionEn", { count: index + 1 })}</span><input value={option.labelEn} onChange={(e) => updateOption(index, "labelEn", e.target.value)} maxLength="160" required /></label>
            <label className="cam-field"><span>{t("campaigns.optionEs", { count: index + 1 })}</span><input value={option.labelEs} onChange={(e) => updateOption(index, "labelEs", e.target.value)} maxLength="160" /></label>
            <div className="cam-order">{/* blocked-control: the option's number at the start of its row, 1, shows it is already first */}<BusyButton type="button" className="cam-icon-btn" aria-label={t("campaigns.moveUp", { count: index + 1 })} pending={busy} disabled={index === 0} onClick={() => moveOption(index, -1)}>↑</BusyButton>{/* blocked-control: the option's number at the start of its row is the highest, so it is already last */}<BusyButton type="button" className="cam-icon-btn" aria-label={t("campaigns.moveDown", { count: index + 1 })} pending={busy} disabled={index === draft.options.length - 1} onClick={() => moveOption(index, 1)}>↓</BusyButton><BusyButton type="button" className="cam-icon-btn cam-icon-btn--danger" aria-label={t("campaigns.removeOption", { count: index + 1 })} pending={busy} disabled={draft.options.length === MIN_CAMPAIGN_OPTIONS} disabledReason={t("campaigns.minOptionsReached", { min: MIN_CAMPAIGN_OPTIONS })} onClick={() => set("options", draft.options.filter((_, at) => at !== index))}>×</BusyButton></div>
          </div>)}
        </div>
        {/* The rule shows once under the list; each Remove still reads it out. */}
        {draft.options.length === MIN_CAMPAIGN_OPTIONS && <p className="cam-help" aria-hidden="true">{t("campaigns.minOptionsReached", { min: MIN_CAMPAIGN_OPTIONS })}</p>}
        <BusyButton
          type="button"
          className="cam-btn cam-btn--quiet"
          pending={busy}
          disabled={optionsFull}
          disabledReason={isBallot && optionsFull ? t("campaigns.ballotOptionLimitReached", { max: maxOptions }) : null}
          onClick={() => set("options", [...draft.options, { labelEn: "", labelEs: "" }])}
        >
          {t("campaigns.addOption")}
        </BusyButton>
        {isBallot && MULTI_PICK_BALLOT_AUTHORING_OPEN && <div className="cam-grid">
          <label className="cam-field"><span>{t("campaigns.maxSelections")}</span><input type="number" value={draft.maxSelections ?? DEFAULT_BALLOT_SELECTIONS} min="1" max={draft.options.length} step="1" onChange={(e) => set("maxSelections", e.target.value)} aria-describedby={selectionHelpId} required /></label>
          <p className="cam-help" id={selectionHelpId}>{t("campaigns.maxSelectionsHelp")}</p>
        </div>}
      </BusyFieldset>
      <KeptClashes className="cam-feedback cam-feedback--error" kept={kept} label={(name) => t(DRAFT_LABELS[name.replace("draft.", "")])} show={(name, value) => shownDraftValue(t, lang, name.replace("draft.", ""), value, zoneFor(draft))} />
      <div className="cam-actions cam-actions--sticky">
        {error && <p className="cam-feedback cam-feedback--error" role="alert">{error}</p>}
        <BusyButton className="cam-btn cam-btn--go" type="submit" pending={busy}>{busy ? t("campaigns.saving") : t("campaigns.saveDraft")}</BusyButton>
      </div>
    </form>
  );
}

const ENGAGEMENT_ORGANIZATION_ROLES = ["steward", "coordinator", "advisor", "admin", "vp"];

export function CampaignsView({ api, data = null, demo = false, sampleStudio = false, onProfile, onAssistant, engagementClient = null, engagementSession = null, onAppNotice = () => {}, onEngagementChanged = null, loadDeadlineMs = SHELL_LOAD_DEADLINE_MS }) {
  const fern = usesFernLayout(useContext(WorkspaceThemeContext));
  const workspace = useWorkspace();
  // A chapter's vote closes on the chapter's clock, an organization's on the organization's.
  const groupClock = useGroupTimeZones();
  // The organization-wide engagement snapshot admits only an organization-wide
  // staff role (private.engagement_require_staff: has_organization_role over
  // these five); with the account's organization roles known and none of them
  // held, the studio skips that refused read . Unknown roles keep the
  // read, whose refusal still falls back to the chapter-only Weekly pool.
  const organizationRoles = data?.member?.organizationRoles;
  // No selected organization in the account data (memberApi leaves the roles
  // empty then) also counts as unknown: the server may still admit the account.
  const organizationSnapshot = !Array.isArray(organizationRoles) || Boolean(data?.rolesUnknown) || !data?.member?.organizationId
    || organizationRoles.some((role) => ENGAGEMENT_ORGANIZATION_ROLES.includes(role));
  // The sample studio exists only in the fixture preview. Signed in to a real
  // organization its address used to show the retired preview's "only in the
  // preview" card while the organization's own engagement studio sat one tab
  // away, so the address now opens that studio, keeping the tab when both
  // studios have it
  // (BUG-UG-CAMPAIGNS-SAMPLE-STUDIO-ADDRESS-SHOWS-RETIRED-PREVIEW-COPY-20261106).
  const studioRedirect = Boolean(workspace) && workspace.section === "campaigns-studio" && !sampleStudio && !demo;
  useEffect(() => {
    if (!studioRedirect) return;
    const tab = window.location.pathname.split("/")[4];
    const engagementTab = ["surveys", "weekly"].includes(tab) ? tab : "surveys";
    workspace.open(`/m/campaigns/engagement/${engagementTab}`, undefined, true);
  }, [studioRedirect, workspace]);
  const { t, lang } = useLang();
  const pageTitle = useWorkspaceTitle(t("nav.campaigns"));
  const [registry, setRegistry] = useState(null);
  const zoneFor = ({ scope, chapterId, id }) => {
    if (scope === "union") return groupEntryZone(groupClock);
    const selected = chapterId ?? registry?.campaigns?.find((row) => row.id === id)?.chapterId
      ?? registry?.chapterId ?? data?.member?.chapterId;
    if (!selected && groupClock?.zones?.released) return null;
    return groupEntryZone(groupClock, { chapterId: selected });
  };
  const [error, setError] = useState("");
  const [filter, setFilter] = useState("all");
  const [visibleEnd, setVisibleEnd] = useState(6);
  const [draft, setDraft] = useState(null);
  const [confirm, setConfirm] = useState(null);
  // A failure belongs to the confirmation it came from; a new one starts clear.
  const [confirmError, setConfirmError] = useState("");
  const pendingConfirmNoticeRef = useRef("");
  useEffect(() => {
    setConfirmError("");
    if (confirm) pendingConfirmNoticeRef.current = "";
  }, [confirm]);
  const [running, setBusy] = useState(false);
  const newCampaignBusyReason = useId();
  // Synchronous write locks (record 8435): a second activation before React
  // commits the busy state is refused. Each key names the record a write
  // changes, and each lock is released only by its own write.
  const busyWriteRef = useRef(new Set());
  const [notice, setNotice] = useState("");
  // A save that also kept a newer setting says both in the notice line, and the
  // receipt beside it stays quiet: of two lines that arrive together Orca may
  // say only one.
  const [leftSaid, setLeftSaid] = useState("");
  const saysBoth = Boolean(notice) && notice === leftSaid;
  // A publish, close or archive takes away the button that opened its window,
  // after focus went back to it. Focus then goes to the list's heading, right
  // above the line that says what happened.
  const [focusRegistry, setFocusRegistry] = useState(0);
  // REQ-UG-OFFICER-REMOVAL-BALLOTS-20261001: removal details ride beside
  // the registry (get_officer_removal_ballot_details); without them every
  // ballot renders exactly as before.
  const [removal, setRemoval] = useState({ enabled: false, byId: new Map() });
  const [removalDraft, setRemovalDraft] = useState(null);
  const [draftError, setDraftError] = useState(null);
  const [draftReceipt, setDraftReceipt] = useState(null);
  const [removalFeedback, setRemovalFeedback] = useState(new Map());
  const [registryReceipt, setRegistryReceipt] = useState(null);
  const draftTrigger = useRef(null);
  const registryHeading = useRef(null);
  const latestLoad = useRef(0);
  const visibleActions = useRef(null);
  // A menu press keeps the open editor's words and brings them back; Cancel or
  // opening another campaign over them asks first (src/lib/keptDrafts.jsx).
  const storedEditor = () => {
    const campaign = registry?.campaigns?.find((row) => row.state === "draft" && row.id === (draft ?? removalDraft)?.id);
    if (!campaign) return null;
    if (draft) return { draft: draftFromCampaign(campaign), removalDraft: null };
    const detail = removal.byId.get(campaign.id);
    return detail ? { draft: null, removalDraft: removalDraftFromCampaign(campaign, detail) } : null;
  };
  const keptEditor = useKeptEdit("campaign.editor", { draft, removalDraft }, (value) => { setDraft(value.draft); setRemovalDraft(value.removalDraft); }, ({ draft: kept }) => {
    const title = inReaderLanguage(lang, kept?.titleEn, kept?.titleEs)?.trim() || kept?.titleEs?.trim();
    return title ? t("leave.quoted", { text: title }) : t("leave.campaign");
  }, { saved: storedEditor(), groups: DRAFT_GROUPS });
  const { forget: forgetDraft, leave: leaveDraft, save: saveDraftText, saving: draftSaving } = keptEditor;
  const closeEditor = () => keptEditor.start({ draft: null, removalDraft: null });
  const closeEditorRef = useRef(closeEditor);
  closeEditorRef.current = closeEditor;
  const openDraftKey = useRef("");
  openDraftKey.current = draft ? `${draft.kind}:${draft.id}` : removalDraft ? `ballot:${removalDraft.id}` : "";
  const busy = running || draftSaving;
  // `stored` is the saved draft when `next` already differs from it.
  const openDraft = (next, trigger, isRemoval = false, stored = next) => {
    if (busyWriteRef.current.size) return;
    leaveDraft(() => {
      draftTrigger.current = trigger;
      setDraftError(null);
      setDraftReceipt(null);
      keptEditor.start(isRemoval ? { draft: null, removalDraft: stored } : { draft: stored, removalDraft: null });
      if (stored !== next) setDraft(next);
    });
  };
  useEffect(() => {
    if (draftReceipt?.restoreFocus) returnFocusAfterModal(draftTrigger.current?.isConnected ? draftTrigger.current : registryHeading.current);
  }, [draftReceipt]);

  const load = useCallback(async () => {
    const request = ++latestLoad.current;
    setError("");
    try {
      const next = await withLoadDeadline(api.load(), loadDeadlineMs);
      if (request !== latestLoad.current) return;
      setRegistry(next);
      if (api.removalDetails) {
        const ballotIds = (next?.campaigns || []).filter((campaign) => campaign.kind === "ballot").map((campaign) => campaign.id);
        const details = await withLoadDeadline(api.removalDetails(ballotIds), loadDeadlineMs);
        if (request === latestLoad.current) setRemoval(details);
      }
    } catch { if (request === latestLoad.current) setError(t("campaigns.error")); }
  }, [api, t, loadDeadlineMs]);
  useEffect(() => { load(); }, [load]);
  useKeptAgain("campaign.editor", () => load());
  // Sorted on every render: a vote joins the closed ones when its time comes.
  const campaigns = [...(registry?.campaigns || [])]
    .sort((a, b) => stateOrder(shownState(a)) - stateOrder(shownState(b)) || new Date(b.closesAt) - new Date(a.closesAt));
  // A page left open turns a vote to Closed when its closing time comes, and
  // takes Close voting away once the clock allowance after it is over.
  const [closings, setClosings] = useState(0);
  const campaignList = useRef(null);
  const focusAtClosing = useRef(null);
  useEffect(() => {
    const waits = (registry?.campaigns || []).filter((campaign) => campaign.state === "open")
      .flatMap(({ closesAt }) => [0, CAMPAIGN_PUBLISH_CLOCK_ALLOWANCE_MS + 1].map((after) => Date.parse(closesAt) + after - Date.now()));
    const next = Math.min(...waits.filter((wait) => wait > 0));
    if (next === Infinity) return undefined;
    // A longer wait than setTimeout can hold looks again after a day.
    const timer = setTimeout(() => {
      focusAtClosing.current = campaignList.current?.contains(document.activeElement) ? document.activeElement : null;
      setClosings((count) => count + 1);
      // Whether an officer removal result may be recorded is the server's answer.
      if ((registry?.campaigns || []).some((campaign) => removal.byId.has(campaign.id) && votingEnded(campaign))) void load();
    }, Math.min(next, 86400000));
    return () => clearTimeout(timer);
  }, [registry, removal.byId, closings, load]);
  // The card a person was on may have moved or left the filter, or its Close
  // voting may be gone: focus goes back to it, or to the list's heading.
  useLayoutEffect(() => {
    const held = focusAtClosing.current;
    focusAtClosing.current = null;
    if (held) returnFocusAfterModal(held.isConnected ? held : registryHeading.current);
  }, [closings]);
  const filtered = filter === "all" ? campaigns : campaigns.filter((campaign) => shownState(campaign) === filter);
  const shownCampaigns = workspace ? workspaceListRows(filtered, visibleEnd, true) : filtered;
  useLayoutEffect(() => {
    visibleActions.current = (campaign, isOutcome) => hasResultAction(shownCampaigns, removal.byId, campaign, isOutcome);
  }, [shownCampaigns, removal.byId]);
  // Once the originating action returns, let it show the receipt as text.
  // A later filter change must not replay the registry announcement.
  const receiptActionVisible = registryReceipt && hasResultAction(shownCampaigns, removal.byId, registryReceipt.campaign, registryReceipt.isOutcome);
  useEffect(() => {
    if (receiptActionVisible) setRegistryReceipt(null);
  }, [receiptActionVisible]);
  const reloadAfter = async (message) => { await load(); setNotice(message); };
  const [archiveVersion, setArchiveVersion] = useState(0);
  // save_vote_campaign_draft replaces the whole draft and asks for no version,
  // so an edit first reads the stored one. One that is no draft any
  // more goes on to the server, which says why it refuses.
  const readBeforeSave = async (id, isRemoval) => {
    const row = await readStored(async () => (await withLoadDeadline(api.load(), loadDeadlineMs))?.campaigns?.find((campaign) => campaign.id === id));
    if (row.state !== "draft") return null;
    if (!isRemoval) return keptEditor.check({ draft: draftFromCampaign(row), removalDraft: null });
    const detail = (await readStored(() => withLoadDeadline(api.removalDetails([id]), loadDeadlineMs))).byId.get(id);
    return keptEditor.check({ draft: null, removalDraft: removalDraftFromCampaign(row, detail) });
  };
  const saveEditor = (given, isRemoval = false) => {
    const kind = isRemoval ? "ballot" : given.kind;
    const id = given.id || (isRemoval ? "new-removal" : "new");
    let fields = given;
    let submittedDraft = isRemoval ? removalDraft : draft;
    let left = "";
    if (draftSaving) return undefined;
    return runBusyWrite(busyWriteRef, `campaign:${kind}:${id}`, async () => {
      const active = document.activeElement;
      const finishFocus = trackPressFocus(active?.closest(".cam-editor") ? active : null);
      let restoreFocus;
      setBusy(true); setNotice(""); setDraftError(null); setRegistryReceipt(null);
      try {
        const checked = given.id ? await readBeforeSave(given.id, isRemoval) : null;
        if (checked) {
          submittedDraft = isRemoval ? checked.form.removalDraft : checked.form.draft;
          fields = submittedDraft;
          left = sharedEditKeptText(lang, [...new Set([...keptEditor.taken, ...checked.kept])].filter((name) => draftLabelKey(name)), (name) => t(draftLabelKey(name)));
        }
        await saveDraftText(async () => (isRemoval ? api.saveRemovalDraft(fields) : api.saveDraft(fields)));
      } catch (error) {
        const stopped = sharedEditStopText(lang, error);
        if (stopped) setDraftError({ draft: error.form ? error.form.draft ?? error.form.removalDraft : submittedDraft, text: stopped });
        else setDraftError({
          draft: submittedDraft,
          key: campaignRefusalKey(error, isRemoval ? "officerRemoval.saveFailed" : "campaigns.saveError"),
        });
        return;
      } finally {
        restoreFocus = finishFocus();
        setBusy(false);
      }
      // Saved after the person left for another page: nothing to bring back.
      forgetDraft((kept) => JSON.stringify(kept.form.draft ?? kept.form.removalDraft) === JSON.stringify(submittedDraft));
      closeEditor();
      const key = demo ? "campaigns.savedDemo" : "campaigns.saved";
      const campaign = { ...fields, kind };
      const viaRegistry = Boolean(fields.id && !visibleActions.current(campaign, false));
      setDraftReceipt({ action: id, kind, key, viaRegistry, restoreFocus });
      if (viaRegistry) setRegistryReceipt({ campaign, key, isOutcome: false });
      if (left) { setNotice(left); setLeftSaid(left); }
      void load();
    });
  };
  const recordRemoval = (campaign, outcome, control) => runBusyWrite(busyWriteRef, `campaign:${campaign.kind}:${campaign.id}`, () => recordRemovalNow(campaign, outcome, control));
  const recordRemovalNow = async (campaign, outcome, control) => {
    const finishFocus = trackPressFocus(control);
    let focusOutcome;
    setBusy(true); setNotice(""); setRegistryReceipt(null);
    const updateFeedback = (result) => setRemovalFeedback((current) => new Map(current).set(campaign.id, result));
    updateFeedback(null);
    try {
      await api.recordRemovalOutcome(campaign.id, outcome);
    } catch (error) {
      const key = campaignRefusalKey(error, "officerRemoval.recordFailed");
      const viaRegistry = !visibleActions.current(campaign, true);
      updateFeedback({ failedOutcome: outcome, error: key, viaRegistry });
      if (viaRegistry) setRegistryReceipt({ campaign, key, isOutcome: true });
      return;
    } finally {
      focusOutcome = finishFocus();
      setBusy(false);
    }
    // A result can only be recorded once. Hide both controls immediately,
    // including when a refresh is slow or returns an older snapshot.
    const viaRegistry = !visibleActions.current(campaign, true);
    updateFeedback({ outcome, viaRegistry, focusOutcome: focusOutcome && !viaRegistry });
    if (viaRegistry) setRegistryReceipt({ campaign, key: `officerRemoval.outcome.${outcome}`, isOutcome: true });
    void load();
  };
  const draftFeedback = (action, kind) => (
    draftReceipt?.action === action && (!kind || kind === draftReceipt.kind) ? t(draftReceipt.key) : ""
  );
  const canDraftRemoval = Boolean(api.saveRemovalDraft && removal.enabled);
  //: a steward limited to one unit may author no chapter-wide campaign.
  // The registry says so with canManageChapter: false; an answer without the
  // field keeps every control and lets the server decide. Until the registry
  // has answered, who may author is unknown, so no create control shows
  const registryAnswered = registry !== null;
  const canManageChapter = registryAnswered && registry.canManageChapter !== false;
  const canAuthor = registryAnswered && (canManageChapter || Boolean(registry.canManageUnion));
  const authorScope = canManageChapter ? "chapter" : "union";
  // About this page names New campaign only once the registry lets this
  // reader author.
  usePageExplainerAccess({ campaignAuthoring: registryAnswered ? canAuthor : undefined });
  // An editor or confirmation opened under an earlier answer closes when a
  // later answer refuses its scope, removes the campaign, or changes its state
  // or audience so the action no longer applies, and the live notice says why. Routine refreshes where the row stays eligible with the
  // same audience keep it open and render the refreshed summary.
  const { activeConfirm, confirmCloseKey } = useMemo(() => {
    if (!confirm) return { activeConfirm: null, confirmCloseKey: "" };
    if (!registry) return { activeConfirm: confirm, confirmCloseKey: "" };
    const allowed = (scope) => (scope === "union" ? Boolean(registry.canManageUnion) : registry.canManageChapter !== false);
    const live = (registry.campaigns || []).find((row) => row.id === confirm.campaign.id && row.kind === confirm.campaign.kind) || null;
    if (!allowed(live?.scope ?? confirm.campaign.scope)) return { activeConfirm: null, confirmCloseKey: "campaigns.confirmClosedPermission" };
    if (!live) return { activeConfirm: null, confirmCloseKey: "campaigns.confirmClosedUnavailable" };
    if (confirm.action === "publish" && live.state === "draft" && campaignPublishWithdrawn(live.closesAt)) {
      return { activeConfirm: null, confirmCloseKey: "campaigns.closeDatePassed" };
    }
    if (
      (confirm.action === "publish" && live.state !== "draft")
      || (confirm.action === "delete" && (live.state !== "draft" || (live.kind === "ballot" && removal.byId.has(live.id))))
      || (confirm.action === "close" && live.state !== "open")
    ) {
      return { activeConfirm: null, confirmCloseKey: "campaigns.refusal.unavailable" };
    }
    const audienceChanged = live.scope !== confirm.campaign.scope
      || (Object.hasOwn(confirm.campaign, "chapterId") && Object.hasOwn(live, "chapterId") && live.chapterId !== confirm.campaign.chapterId);
    if (audienceChanged) return { activeConfirm: null, confirmCloseKey: "campaigns.confirmClosedAudience" };
    const nextConfirm = live === confirm.campaign ? confirm : { ...confirm, campaign: live };
    return { activeConfirm: nextConfirm, confirmCloseKey: "" };
  }, [registry, removal.byId, confirm]);
  const confirmExit = useModalExit(activeConfirm);
  useEffect(() => {
    if (!registry) return;
    const allowed = (scope) => (scope === "union" ? Boolean(registry.canManageUnion) : registry.canManageChapter !== false);
    const closeDraft = Boolean(draft) && !allowed(draft.scope);
    const closeRemoval = Boolean(removalDraft) && !allowed(removalDraft.scope);
    if (!closeDraft && !closeRemoval && !confirmCloseKey) return;
    if (closeDraft || closeRemoval) closeEditorRef.current();
    if (confirmCloseKey) setConfirm(null);
    const nextNotice = t(closeDraft || closeRemoval ? "campaigns.editorClosedPermission" : confirmCloseKey);
    if (!closeDraft && !closeRemoval && confirmCloseKey === "campaigns.confirmClosedAudience" && confirmExit.shown) {
      pendingConfirmNoticeRef.current = confirmCloseKey;
      return;
    }
    pendingConfirmNoticeRef.current = "";
    setNotice(nextNotice);
  }, [registry, draft, removalDraft, confirmCloseKey, confirmExit.shown, t]);
  useEffect(() => {
    if (focusRegistry && !confirmExit.shown) returnFocusAfterModal(registryHeading.current);
  }, [focusRegistry, confirmExit.shown]);
  useEffect(() => {
    if (confirmExit.shown || !pendingConfirmNoticeRef.current) return;
    const nextKey = pendingConfirmNoticeRef.current;
    pendingConfirmNoticeRef.current = "";
    setNotice(t(nextKey));
  }, [confirmExit.shown, t]);
  const transition = () => {
    const target = activeConfirm;
    if (!target) return;
    return runBusyWrite(busyWriteRef, `campaign:${target.campaign.kind}:${target.campaign.id}`, () => transitionNow(target));
  };
  const transitionNow = async ({ action, campaign }) => {
    // "Draft saved." is over once this ballot is published, closed or archived.
    setBusy(true); setNotice(""); setConfirmError(""); setDraftReceipt(null); setRegistryReceipt(null);
    try {
      // Publishing sends only the id: what the person read on this page must be
      // what goes out to the members.
      if (action === "publish") {
        const seen = removal.byId.get(campaign.id);
        const [next, details] = await Promise.all([withLoadDeadline(api.load(), loadDeadlineMs), seen ? withLoadDeadline(api.removalDetails([campaign.id]), loadDeadlineMs) : null])
          .catch(() => [null, null]); // swallow-ok: said in the window, and nothing is published
        if (!next || (seen && !details)) { setConfirmError("campaigns.publishUnchecked"); return; }
        const live = next.campaigns?.find((row) => row.id === campaign.id && row.kind === campaign.kind && row.state === "draft");
        const shown = (row, detail) => JSON.stringify([draftFromCampaign(row), detail ? removalDraftFromCampaign(row, detail) : null]);
        if (live && shown(live, details?.byId.get(campaign.id)) !== shown(campaign, seen)) {
          setRegistry(next);
          if (details) setRemoval((current) => ({ ...current, byId: new Map([...current.byId, ...details.byId]) }));
          setConfirm(null);
          setNotice(t("campaigns.publishChanged"));
          return;
        }
      }
      await api[action](campaign.kind, campaign.id);
      setConfirm(null);
      if (action === "delete") setArchiveVersion((version) => version + 1);
      // A deleted or published draft can no longer be saved as a draft, so an
      // editor still open on it closes instead of saving into a missing row.
      if (action !== "close" && openDraftKey.current === `${campaign.kind}:${campaign.id}`) closeEditorRef.current();
      await reloadAfter(t(action === "publish" ? "campaigns.published" : action === "delete" ? "campaigns.deleted" : "campaigns.closed"));
      setFocusRegistry((count) => count + 1);
    } catch (error) {
      if (action === "publish" && isCampaignCloseDateRefusal(error, campaign.closesAt)) {
        setConfirm(null);
        setNotice(t("campaigns.closeDatePassed"));
      } else if (isCampaignStaleOrPermissionRefusal(error)) {
        setConfirm(null);
        setNotice(t(String(error?.code) === "42501" ? "campaigns.confirmClosedPermission" : "campaigns.refusal.unavailable"));
        void load();
      } else {
        // The page line is under this window's scrim, which cannot close
        // while this runs (its Cancel waits), so the window says it. Tooling
        // Only the window says it, so it is heard once.
        setConfirmError("campaigns.saveError");
      }
    } finally { setBusy(false); }
  };

  return <section className="campaigns-screen" data-testid="campaigns-screen" aria-label={t("nav.campaigns")} data-fern-campaign-workspace={fern ? "" : undefined}>
    <PlaneHeader title={pageTitle} onProfile={onProfile} onAssistant={onAssistant} />
    {demo && <p className="cam-demo-note">{t("campaigns.demo")}</p>}
    {workspace && <nav className="workspace-subpages" aria-label={t("workspace.pages")}>
      {[["/m/campaigns", t("campaigns.registry.title"), "overview"], ...(!demo ? [["/m/campaigns/engagement/surveys", t("workspace.engagement"), "campaigns-engagement"]] : []), ...(sampleStudio ? [["/m/campaigns/studio/surveys", t("workspace.sampleStudio"), "campaigns-studio"]] : [])].map(([path, label, section]) => <a key={path} href={workspaceHref(path)} aria-current={workspace.section === section ? "page" : undefined} onClick={(event) => { if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return; event.preventDefault(); workspace.open(path); }}>{label}</a>)}
    </nav>}
    {/* The sample studio exists only in the fixture, so only here is it explained. */}
    <PageWithHelp help={sampleStudio && workspace?.section === "campaigns-studio" && <PageExplainer pathname={window.location.pathname} hat={workspace?.hat || "member"} view="campaigns" allowDeferred />}>
      {sampleStudio && <WorkspaceSection name="campaigns-studio"><DemoVoiceStudio lang={lang} /></WorkspaceSection>}
    </PageWithHelp>
    {!demo && <WorkspaceSection name="campaigns-engagement"><StaffEngagement client={engagementClient} session={engagementSession} onNotice={onAppNotice} onSnapshotChanged={onEngagementChanged} organizationSnapshot={organizationSnapshot} /></WorkspaceSection>}
    {/* A subpage this workspace cannot back names the dependency and a way
        back (audit P0 APP-STEWARD-06): the engagement studio needs a live
        organization, and the sample studio exists only in the preview. */}
    {workspace && workspace.section === "campaigns-engagement" && demo && <WorkspaceStatusState title={t("campaigns.engagementUnavailableTitle")} body={t("campaigns.engagementUnavailableBody")} hint={t("campaigns.engagementUnavailableWho")} links={[{ label: t("campaigns.backToCampaigns"), path: "/m/campaigns" }]} />}
    {workspace && workspace.section === "campaigns-studio" && !sampleStudio && demo && <WorkspaceStatusState title={t("campaigns.studioUnavailableTitle")} body={t("campaigns.studioUnavailableBody")} links={[{ label: t("campaigns.openEngagement"), path: "/m/campaigns/engagement/surveys" }, { label: t("campaigns.backToCampaigns"), path: "/m/campaigns" }]} />}
    <WorkspaceSection name="overview"><div className={`cam-shell${draft || removalDraft ? "" : " cam-shell--single"}`}>
      <section className="cam-registry" aria-labelledby="cam-registry-title">
        <div className="cam-registry__head">
          <div><p className="cam-kicker">{t("campaigns.registry.kicker")}</p><h2 id="cam-registry-title" ref={registryHeading} tabIndex="-1">{t("campaigns.registry.heading")}</h2></div>
          {canAuthor && <div className="cam-actions cam-actions--feedback">
            <DraftAction feedback={draftFeedback("new")}>
              <BusyButton className="cam-btn cam-btn--go" type="button" pending={busy} aria-describedby={busy ? newCampaignBusyReason : undefined} onClick={(event) => openDraft(emptyDraft(authorScope), event.currentTarget)}>{t("campaigns.new")}</BusyButton>
              {busy && <span className="busy-reason" id={newCampaignBusyReason}>{t("campaigns.saving")}</span>}
            </DraftAction>
            {canDraftRemoval && <DraftAction feedback={draftFeedback("new-removal")}>
              <BusyButton className="cam-btn cam-btn--quiet" type="button" pending={busy} onClick={(event) => openDraft(emptyRemovalDraft(authorScope), event.currentTarget, true)}>{t("officerRemoval.new")}</BusyButton>
            </DraftAction>}
          </div>}
        </div>
        {/* What just happened, under the heading focus returns to, not at the
            foot of the page below every card. */}
        <p className="cam-live" aria-live="polite" aria-atomic="true">{saysBoth && <span className="sr-only">{t(demo ? "campaigns.savedDemo" : "campaigns.saved")} </span>}{notice}</p>
        {registryAnswered && !canAuthor && <p className="cam-help" data-testid="campaigns-leadership-only">{t("campaigns.chapterLeadershipOnly")}</p>}
        {/*  (B-43): organization-wide ballots and pulses are left out of
            this registry for a reader who cannot manage that scope; members
            still see them on Voting, so the page says where they are. */}
        {registryAnswered && registry.canManageUnion === false && <p className="cam-help" data-testid="campaigns-organization-elsewhere">{t("campaigns.organizationVotesElsewhere")}</p>}
        <div className="cam-filters" role={fern ? "group" : undefined} aria-label={t("campaigns.filters")} aria-busy={registry === null && !error ? true : undefined}>
          {["all", "draft", "open", "closed"].map((state, index) => {
            const count = state === "all" ? campaigns.length : campaigns.filter((item) => shownState(item) === state).length;
            return <button type="button" key={state} aria-pressed={filter === state} onClick={() => { setFilter(state); setVisibleEnd(6); }}>
              {t(`campaigns.filter.${state}`)}
              {registry != null && <> {fern ? <ChartArrival as="span" name={`fern-staff-campaign-count-${state}`} className="fern-campaign-filter-count"><ArrivalCount value={count} index={index} /></ChartArrival> : <span>{count}</span>}</>}
            </button>;
          })}
        </div>
        <p className={registry === null && !error ? "cam-state" : "cam-feedback"} aria-live={saysBoth ? undefined : "polite"} aria-atomic={saysBoth ? undefined : "true"}>
          {registry === null && !error ? t("campaigns.loading") : registryReceipt && !receiptActionVisible
            ? `${campaignTitle(registryReceipt.campaign, lang)} — ${t(registryReceipt.key)}` : ""}
        </p>
        {error && <div className="cam-state cam-state--error" role="alert"><p>{error}</p><button className="cam-btn" type="button" onClick={load}>{t("app.tryAgain")}</button></div>}
        {registry && filtered.length === 0 && <div className="cam-state"><h3>{t("campaigns.empty")}</h3><p>{t("campaigns.emptyBody")}</p></div>}
        <div className="cam-list" ref={campaignList}>{shownCampaigns.map((campaign) => <article className="cam-card" key={`${campaign.kind}-${campaign.id}`}>
          <div className="cam-card__top"><span className={`cam-status cam-status--${shownState(campaign)}`}>{t(`campaigns.state.${shownState(campaign)}`)}</span><span className="cam-kind">{t(`campaigns.kind.${campaign.kind}`)}</span></div>
          <h3>{campaignTitle(campaign, lang)}</h3>
          <p>{t(campaign.scope === "union" ? "campaigns.scope.unionAudience" : "campaigns.scope.chapterAudience")}</p>
          {campaign.kind === "ballot" && removal.byId.has(campaign.id) && <OfficerRemovalSummary
            scope={campaign.scope}
            detail={removal.byId.get(campaign.id)}
            canRecord={Boolean(api.recordRemovalOutcome)}
            busy={busy}
            recordError={removalFeedback.get(campaign.id)?.error}
            failedOutcome={removalFeedback.get(campaign.id)?.failedOutcome}
            recordedOutcome={removalFeedback.get(campaign.id)?.outcome}
            announceOutcome={!removalFeedback.get(campaign.id)?.viaRegistry}
            focusOutcome={removalFeedback.get(campaign.id)?.focusOutcome}
            onRecord={(outcome, control) => recordRemoval(campaign, outcome, control)}
          />}
          <dl className="cam-card__meta">
            <div><dt>{t("campaigns.summary.closes")}</dt><dd>{formatReaderMoment(campaign.closesAt, lang, viewerTimeZone(groupClock?.zones), zoneFor(campaign))}</dd></div>
            {campaign.kind === "ballot" && <div>
              <dt>{t("campaigns.quorum")}</dt>
              {engagementClient && campaign.scope === "chapter" && campaign.state === "open" && campaign.active && !campaignCloseDatePassed(campaign.closesAt)
                ? <OpenBallotQuorum ballotId={campaign.id} target={campaign.quorumTarget} client={engagementClient} t={t} />
                : <dd>{campaign.quorumTarget}</dd>}
            </div>}
            <div><dt>{t("campaigns.options")}</dt><dd>{campaign.options.length}</dd></div>
          </dl>
          {shownState(campaign) === "closed" && engagementClient && !demo && <CampaignResults
            key={JSON.stringify([data?.member?.organizationId, data?.member?.chapterId, campaign.state])}
            campaign={campaign} zone={zoneFor(campaign)} client={engagementClient} deadline={loadDeadlineMs} lang={lang} t={t}
          />}
          {campaign.state === "draft" && campaignPublishWithdrawn(campaign.closesAt) && <p className="cam-help">{t("campaigns.closeDatePassed")}</p>}
          {/* The nominations disclosure comes before the
              card's actions, so every card ends with its actions; the card's
              stylesheet pins them to the foot, level across a row. */}
          {api.nominationsClient && campaign.kind === "ballot" && campaign.state === "draft" && !removal.byId.has(campaign.id) && <NominationsManager zone={zoneFor(campaign)} client={api.nominationsClient} campaign={campaign} onUseNominees={(names) => openDraft({
            ...draftFromCampaign(campaign), options: names.map((name) => ({ labelEn: name, labelEs: "" })),
          }, document.activeElement, false, draftFromCampaign(campaign))} />}
          <div className="cam-actions cam-actions--feedback">{campaign.state === "draft" && <><DraftAction feedback={draftFeedback(campaign.id, campaign.kind)} announce={!saysBoth && !(draftReceipt?.viaRegistry && draftReceipt.action === campaign.id && draftReceipt.kind === campaign.kind)}><BusyButton className="cam-btn cam-btn--quiet" type="button" pending={busy} aria-label={t("campaigns.editNamed", { title: campaignTitle(campaign, lang) })} onClick={(event) => {
            const detail = campaign.kind === "ballot" && removal.byId.get(campaign.id);
            if (detail) openDraft(removalDraftFromCampaign(campaign, detail), event.currentTarget, true);
            else openDraft(draftFromCampaign(campaign), event.currentTarget);
          }}>{t("campaigns.edit")}</BusyButton></DraftAction>{!campaignPublishWithdrawn(campaign.closesAt) && <button className="cam-btn cam-btn--go" type="button" aria-label={t("campaigns.publishNamed", { title: campaignTitle(campaign, lang) })} onClick={() => setConfirm({ action: "publish", campaign })}>{t("campaigns.publish")}</button>}{api.delete && !(campaign.kind === "ballot" && removal.byId.has(campaign.id)) && <button className="cam-btn cam-btn--quiet" type="button" aria-label={t("campaigns.deleteNamed", { title: campaignTitle(campaign, lang) })} onClick={() => setConfirm({ action: "delete", campaign })}>{t("campaigns.delete")}</button>}</>}{/* A device clock may be fast: Close voting stays for the allowance Publish has too. */}{campaign.state === "open" && !campaignPublishWithdrawn(campaign.closesAt) && <button className="cam-btn cam-btn--quiet" type="button" aria-label={t("campaigns.closeNamed", { title: campaignTitle(campaign, lang) })} onClick={() => setConfirm({ action: "close", campaign })}>{t("campaigns.close")}</button>}</div>
        </article>)}</div>
        <WorkspaceListPager count={filtered.length} end={visibleEnd} onChange={setVisibleEnd} />
        {/* Inside the registry column, so an open editor keeps
            the second column of the two-column shell. */}
        {api.listArchived && api.restore && <ArchivedCampaignDrafts api={api} onRestored={reloadAfter} refreshKey={archiveVersion} />}
      </section>
      {draft && <CampaignEditor zoneFor={zoneFor} kept={keptEditor} draft={draft} setDraft={setDraft} canManageUnion={registry?.canManageUnion} canManageChapter={canManageChapter} busy={busy} error={draftError?.draft === draft ? draftError.text ?? t(draftError.key) : ""} onCancel={() => leaveDraft(closeEditor)} onSave={saveEditor} />}
      {removalDraft && <OfficerRemovalEditor zoneFor={zoneFor} kept={keptEditor} draft={removalDraft} setDraft={setRemovalDraft} canManageUnion={registry?.canManageUnion} canManageChapter={canManageChapter} busy={busy} error={draftError?.draft === removalDraft ? draftError.text ?? t(draftError.key) : ""} loadTargets={api.removalTargets} onCancel={() => leaveDraft(closeEditor)} onSave={(fields) => saveEditor(fields, true)} />}
    </div>
    </WorkspaceSection>
    {confirmExit.shown && <ConfirmDialog zone={zoneFor(confirmExit.value.campaign)} campaign={confirmExit.value.campaign} action={confirmExit.value.action} busy={busy} error={confirmError} closing={confirmExit.closing} onTransitionEnd={confirmExit.onTransitionEnd} onCancel={() => setConfirm(null)} onConfirm={transition} />}
  </section>;
}
