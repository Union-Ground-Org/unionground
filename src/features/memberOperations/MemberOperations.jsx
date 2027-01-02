import { useRoutedTab, RoutedTabLink } from "../../components/WorkspacePages.jsx";
import { useCallback, useEffect, useLayoutEffect, useId, useMemo, useRef, useState } from "react";
import { useLang } from "../../lib/LanguageContext.jsx";
import { useEvidenceUploadPractice } from "../../lib/evidenceUploadPractice.js";
import {
  GRIEVANCE_IMPORT_FIELDS,
  MEMBER_IMPORT_FIELDS,
  OPERATIONAL_PROFILE_FIELDS,
} from "./contract.js";
import { DIRECTORY_ROLES, normalizeMemberOperationsActor } from "./authorization.js";
import { ROLE_LABEL_KEYS } from "../../lib/staffPlaneStyles.js";
import { createMemberOperationsAdapter } from "./adapter.js";
import { regionalDatePattern } from "../../lib/regionalFormats.js";
import { MEMBER_OPERATIONS_IMPORT_BATCH_ROWS, MEMBER_OPERATIONS_IMPORT_MAX_ROWS, importBatchFilename, importFileRow, importRows, matchImportColumns, memberImportPhonePreview, parseMemberOperationsCsv, unknownLanguageCells, validateMemberOperationsMapping } from "./csv.js";
import { csvProblemText, memberOperationsImportText, unknownLanguageText } from "../../lib/i18n/memberOperationsImport.js";
import { ImportPhonePreview } from "./ImportPhonePreview.jsx";
import { saveExampleMemberImport } from "./exampleImport.js";
import { loadEngagementDeliveryStatus } from "../engagement/api.js";
import { featureActorIdentityKey } from "../../lib/featureActorIdentity.js";
import "./member-operations.css";
import { Chip } from "../../components/Chip.jsx";

// An import batch's state is a toned chip, so the
// history rows no longer look identical: imported green, checked blue,
// uploaded and waiting amber, failed red, discarded neutral.
const BATCH_TONES = new Map([["committed", "ok"], ["validated", "info"], ["uploaded", "due"], ["failed", "danger"]]);
import { BusyButton } from "../../components/BusyControls.jsx";
import { runBusyWrite } from "../../lib/busyWrite.js";
import { rpcRefusalKey } from "../../lib/rpcErrorText.js";
import { uploadPracticeErrorKey, UPLOAD_PRACTICE_NOTICE_KEY } from "../../lib/attachmentPracticeHint.js";
import { isOfflineError } from "../../lib/outbox.js";
import { saveMayHaveLanded } from "../../lib/lostReply.js";
import { useLeaveGuard } from "../../components/useLeaveGuard.jsx";
import { TAB_PAGE_GROUPS } from "../../lib/workspacePages.js";
import { ImportArchive } from "./ImportArchive.jsx";
import { SharedEditClashes, ignoreHeldKey, ignoreSecondClick, pressOnce, sharedEditDescription, useStopHold } from "../../components/SharedEditClashes.jsx";
import { SharedEditStop, sharedEditKeptText, sharedEditStopText, useSharedFormEdit } from "../../lib/useSharedFormEdit.js";
import { sentFor } from "../../lib/sharedFormEdit.js";
import { readWelcomeStep, saveWelcomeStepEdit, setWelcomeCampaignState, setWelcomeEnrollmentState, switchWelcomeStep, welcomeStepValues } from "./welcomeSaves.js";
import { useStickySideLayout } from "../../lib/stickySideLayout.js";
import SpokenMessage from "../../components/SpokenMessage.jsx";

class ImportRevalidationError extends Error {}
class ImportStageRecoveryError extends Error {}
const leavesMemberOperations = ({ path = "", scopeChange = false }) => scopeChange || !path.startsWith(TAB_PAGE_GROUPS.memberOperations.base);
const LOADING_WORKSPACE = { state: "loading", directory: { items: [] }, campaigns: [], imports: [] };

function memberOperationsFailureKey(error, fallbackKey) {
  const practiceKey = uploadPracticeErrorKey(error);
  if (practiceKey) return practiceKey;
  if (error instanceof ImportRevalidationError) return "memberOperations.imports.revalidationError";
  if (error instanceof ImportStageRecoveryError) return error.message;
  if (error?.code === "42501" && error.message === "admin role and MFA required") return "memberOperations.errors.adminVerification";
  if (error?.code === "42501" && /mfa required/i.test(error.message)) return "rpcError.authenticationRequired";
  if (error?.code === "P0002") return "memberOperations.errors.recordUnavailable";
  if (error?.code === "22023" && fallbackKey === "memberOperations.errors.save") return "memberOperations.errors.checkValues";
  if (fallbackKey === "memberOperations.errors.save" && saveMayHaveLanded(error)) return "offline.unconfirmed";
  return rpcRefusalKey(error, fallbackKey);
}

const PROFILE_MAX_LENGTHS = {
  memberNumber: 80,
  jobTitle: 160,
  department: 160,
  workLocation: 200,
  membershipClass: 120,
};

function labelled(t, prefix, value, fallback) {
  const key = `${prefix}.${value}`;
  const translated = t(key);
  return translated === key ? (fallback ?? t("memberOperations.labelUnavailable")) : translated;
}

function importErrorLabel(t, error) {
  if (error.code === "too_long") {
    // Validation reports a field-specific limit. Keep the number, not the server sentence.
    const limit = / (?:is|are) limited to ([0-9,]+) characters$/u.exec(error.message)?.[1]?.replaceAll(",", "");
    if (limit) return t("memberOperations.imports.error.too_long.limit", { limit });
  }
  return labelled(t, "memberOperations.imports.error", error.code, t("memberOperations.imports.errorDetailsUnavailable"));
}

function welcomeAttemptLabel(delivery, t) {
  const attempts = t(delivery.attemptCount === 1 ? "memberOperations.welcome.attemptOne" : "memberOperations.welcome.attempts", { count: delivery.attemptCount });
  const reason = labelled(t, "memberOperations.welcome.deliveryReason", delivery.errorCode, "");
  return reason ? t("memberOperations.welcome.attemptWithReason", { attempts, reason }) : attempts;
}

function LanguageOptions({ t, includeNotSet = false }) {
  return <>
    {includeNotSet && <option value="">{t("memberOperations.languageName.notSet")}</option>}
    <option value="en">{t("memberOperations.languageName.en")}</option>
    <option value="es">{t("memberOperations.languageName.es")}</option>
  </>;
}

function State({ state, actor, retry, t }) {
  if (state === "loading") return <p className="member-operations-state" role="status">{t("memberOperations.state.loading")}</p>;
  if (state === "ready") return null;
  const text = state === "mfa_required" ? t("memberOperations.state.mfaRequired")
    : state === "unauthorized" ? t(actor.selectedHat === "admin" ? "memberOperations.state.accessUnverified" : "memberOperations.state.unauthorized")
      : state === "unavailable" ? t("memberOperations.state.unavailable")
        : t("memberOperations.state.loadError");
  return <SpokenMessage as="div" className="member-operations-state"><p>{text}</p><button type="button" onClick={retry}>{t("memberOperations.state.tryAgain")}</button></SpokenMessage>;
}

const DIRECTORY_SEARCH_MINIMUM = 2;

function Directory({ workspace, actor, adapter, busy, commit, reload, onNotice, t }) {
  const [query, setQuery] = useState("");
  // The detail pane is as tall as its
  // content and stays in view beside the long member list.
  const stickySideRef = useStickySideLayout(".member-operations-editor");
  const trimmedQuery = query.trim();
  const searchTooShort = query.length > 0 && trimmedQuery.length < DIRECTORY_SEARCH_MINIMUM;
  // The rendered listing carries the generation it belongs to. Every
  // replacement (workspace synchronization or a search result) starts a new
  // generation, so a next-page request or response is matched to the listing
  // whose cursor produced it: a page that settles after its listing was
  // replaced continues a superseded query and must not append rows or a
  // cursor onto the replacement, and a Load next page activated from a
  // rendering that was already replaced but not yet re-rendered is ignored.
  // One in-flight request per cursor keeps a repeated Load next page from
  // appending the same page twice.
  const [listing, setListing] = useState(() => ({ directory: workspace.directory, generation: 0 }));
  const directory = listing.directory;
  const syncedWorkspaceDirectory = useRef(workspace.directory);
  const listingGeneration = useRef(0);
  const pendingPage = useRef(null);
  const replaceDirectory = (next) => {
    const generation = listingGeneration.current + 1;
    listingGeneration.current = generation;
    pendingPage.current = null;
    setListing({ directory: next, generation });
  };
  const [selected, setSelected] = useState(null);
  const [draft, setDraft] = useState({});
  const [checked, setChecked] = useState([]);
  const [bulkField, setBulkField] = useState("department");
  const [bulkValue, setBulkValue] = useState("");
  const unsavedProfile = Boolean(selected) && OPERATIONAL_PROFILE_FIELDS.some((field) => (draft[field] || "") !== (selected.profile?.[field] || ""));
  const leaveGuard = useLeaveGuard({ atRisk: unsavedProfile, name: selected?.fullName || t("memberOperations.tab.directory"), onNotice });
  useEffect(() => {
    // Mount state already contains this directory. Reapplying it in a delayed
    // passive effect can overwrite a page loaded immediately after the commit.
    if (syncedWorkspaceDirectory.current === workspace.directory) return;
    syncedWorkspaceDirectory.current = workspace.directory;
    replaceDirectory(workspace.directory);
  }, [workspace.directory]);

  async function search(event) {
    event.preventDefault();
    if (searchTooShort) return;
    try {
      const result = await adapter.listDirectory(actor, { query: trimmedQuery || null });
      replaceDirectory(result);
      setChecked([]);
    } catch (error) {
      onNotice(t(memberOperationsFailureKey(error, "memberOperations.errors.search")));
    }
  }

  async function choose(item) {
    try {
      const detail = await adapter.loadProfile(actor, item.userId);
      setSelected(detail);
      setDraft(detail.profile || {});
    } catch (error) {
      onNotice(t(memberOperationsFailureKey(error, "memberOperations.errors.profileLoad")));
    }
  }

  async function nextPage() {
    const { generation } = listing;
    const cursor = directory.nextCursor;
    // A cursor from a rendering whose listing was already replaced belongs to
    // a superseded query; do not request its page at all.
    if (!cursor || generation !== listingGeneration.current || pendingPage.current?.cursorId === cursor.id) return;
    const request = { cursorId: cursor.id, generation };
    pendingPage.current = request;
    try {
      const next = await adapter.listDirectory(actor, {
        query: query.trim() || null,
        afterName: cursor.name,
        afterId: cursor.id,
      });
      // The listing may have been replaced while the request was in flight;
      // a superseded page is discarded, never merged into the replacement.
      setListing((latest) => (latest.generation === generation
        ? { directory: { items: [...latest.directory.items, ...(next.items || [])], nextCursor: next.nextCursor }, generation }
        : latest));
    } catch (error) {
      if (listingGeneration.current === generation) onNotice(t(memberOperationsFailureKey(error, "memberOperations.errors.nextPage")));
    } finally {
      if (pendingPage.current === request) pendingPage.current = null;
    }
  }

  return <section className="member-operations-section" aria-labelledby="member-operations-directory-title">
    {leaveGuard.question}
    <div className="member-operations-heading"><div><p>{t("memberOperations.directory.eyebrow")}</p><h3 id="member-operations-directory-title">{t("memberOperations.directory.title")}</h3></div><span>{t("memberOperations.directory.shown", { count: directory.items.length })}</span></div>
    <form className="member-operations-search" onSubmit={search}>
      <label><span className="sr-only">{t("memberOperations.directory.searchLabel")}</span><input type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder={t("memberOperations.directory.searchPlaceholder")} minLength={DIRECTORY_SEARCH_MINIMUM} /></label>
      <div>
        <BusyButton type="submit" pending={busy} disabled={searchTooShort} disabledReason={t("admin.searchMinimum", { min: DIRECTORY_SEARCH_MINIMUM })}>
          {t("memberOperations.directory.search")}
        </BusyButton>
      </div>
    </form>
    <div className="member-operations-directory" ref={stickySideRef} data-sticky-side-layout="">
      <div className="member-operations-list" aria-label={t("memberOperations.directory.listLabel")}>
        {directory.items.length === 0 && <p className="member-operations-empty">{t("memberOperations.directory.empty")}</p>}
        {directory.items.map((item) => <div className="member-operations-row" key={item.userId}>
          <label className="member-operations-check"><input type="checkbox" checked={checked.includes(item.userId)} onChange={(event) => setChecked((current) => event.target.checked ? [...new Set([...current, item.userId])] : current.filter((id) => id !== item.userId))} /><span className="sr-only">{t("memberOperations.directory.selectMember", { name: item.fullName })}</span></label>
          <button type="button" className="member-operations-row__main" onClick={() => leaveGuard.leave(() => choose(item))}>
            {/* The secondary line is regular weight, job
                title first, on one line; its whole text stays in the button's name. */}
            <strong>{item.fullName}</strong><span className="member-operations-row__sub" title={[item.profile?.jobTitle, item.profile?.department, item.chapterName].filter(Boolean).join(" · ") || undefined}>{[item.profile?.jobTitle, item.profile?.department, item.chapterName].filter(Boolean).join(" · ") || t("memberOperations.directory.profileNotStarted")}</span>
            {/* Search and next-page rows come from the server unnormalized, so the
                line keeps only the directory roles, in their order, on every page. */}
            {DIRECTORY_ROLES.some((role) => item.roles?.includes(role)) && <span className="member-operations-row__sub">{DIRECTORY_ROLES.filter((role) => item.roles.includes(role)).map((role) => t(ROLE_LABEL_KEYS[role])).join(", ")}</span>}
          </button>
          <span className="member-operations-status">{t("memberOperations.directory.version", { version: item.version })}</span>
        </div>)}
        {directory.nextCursor && <button type="button" className="member-operations-secondary" onClick={nextPage}>{t("memberOperations.directory.loadNext")}</button>}
      </div>
      <div className="member-operations-editor">
        {!selected ? <p className="member-operations-empty">{t("memberOperations.directory.editorEmpty")}</p> : <form onSubmit={(event) => {
          event.preventDefault();
          commit(() => leaveGuard.during(() => adapter.saveProfile(actor, { memberUserId: selected.userId, expectedVersion: selected.version, fields: draft })), t("memberOperations.directory.saved"), () => { setSelected(null); reload(); });
        }}>
          <div className="member-operations-heading"><div><p>{t("memberOperations.directory.selectedEyebrow")}</p><h4>{selected.fullName}</h4></div><span>{t("memberOperations.directory.version", { version: selected.version })}</span></div>
          {OPERATIONAL_PROFILE_FIELDS.map((field) => <label key={field}>{t(`memberOperations.profileLabels.${field}`)}
            {field === "administrativeNotes" ? <textarea maxLength={4000} value={draft[field] || ""} onChange={(event) => setDraft((current) => ({ ...current, [field]: event.target.value }))} />
              : field === "preferredLanguage" ? <select value={draft[field] || ""} onChange={(event) => setDraft((current) => ({ ...current, [field]: event.target.value }))}><LanguageOptions t={t} includeNotSet /></select>
                : <input type={field === "hireDate" ? "date" : "text"} maxLength={PROFILE_MAX_LENGTHS[field]} value={draft[field] || ""} onChange={(event) => setDraft((current) => ({ ...current, [field]: event.target.value }))} />}
          </label>)}
          <div className="member-operations-actions"><BusyButton type="submit" pending={busy}>{t("memberOperations.directory.save")}</BusyButton><button type="button" className="member-operations-secondary" onClick={() => setSelected(null)}>{t("memberOperations.directory.cancel")}</button></div>
        </form>}
      </div>
    </div>
    <form className="member-operations-bulk" onSubmit={(event) => {
      event.preventDefault();
      if (!checked.length) return;
      commit(() => adapter.bulkUpdateProfiles(actor, { memberUserIds: checked, field: bulkField, value: bulkValue }), t("memberOperations.bulk.updated", { count: checked.length }), () => { setChecked([]); setBulkValue(""); reload(); });
    }}>
      <strong>{t("memberOperations.bulk.title")}</strong>
      <label>{t("memberOperations.bulk.field")}<select value={bulkField} onChange={(event) => { setBulkField(event.target.value); setBulkValue(""); }}><option value="department">{t("memberOperations.bulk.fields.department")}</option><option value="workLocation">{t("memberOperations.bulk.fields.workLocation")}</option><option value="membershipClass">{t("memberOperations.bulk.fields.membershipClass")}</option><option value="preferredLanguage">{t("memberOperations.bulk.fields.preferredLanguage")}</option></select></label>
      <label>{t("memberOperations.bulk.newValue")}{bulkField === "preferredLanguage"
        ? <select value={bulkValue} onChange={(event) => setBulkValue(event.target.value)}><LanguageOptions t={t} includeNotSet /></select>
        : <input value={bulkValue} maxLength={PROFILE_MAX_LENGTHS[bulkField]} onChange={(event) => setBulkValue(event.target.value)} />}</label>
      <div>
        <BusyButton type="submit" pending={busy} disabled={checked.length === 0} disabledReason={t("memberOperations.bulk.selectRequired")}>
          {checked.length ? t("memberOperations.bulk.update", { count: checked.length }) : t("memberOperations.bulk.updateSelected")}
        </BusyButton>
      </div>
    </form>
  </section>;
}

// REQ-UG-NAVIGATION-HELP-AND-SETUP-COPY-20261030 (finding 74): the
// create form takes the welcome message directly. The server keeps a message
// as a campaign step with a subject, so the message is saved as the first
// step (day 0, the page language) under a plain default subject; the step
// form below still edits it like any other step.
const NEW_CAMPAIGN = Object.freeze({ name: "", state: "draft", message: "" });
const WELCOME_MEMBER_SEARCH_MINIMUM = 2;

// A campaign saved before its message failed is kept (createdId): the next
// Create retries only the message, so a retry never makes a second campaign,
// and the list reloads at once so the saved campaign shows (#6640).
async function createWelcomeCampaign(adapter, actor, campaign, lang, subject, { onCreated = null, reload = null } = {}) {
  let campaignId = campaign.createdId || null;
  let saved = null;
  if (!campaignId) {
    saved = await adapter.saveWelcomeCampaign(actor, { name: campaign.name, state: campaign.state });
    campaignId = saved?.id ?? null;
    onCreated?.(campaignId);
  }
  const body = campaign.message.trim();
  if (body) {
    try {
      await adapter.saveWelcomeStep(actor, { campaignId, position: 0, delayDays: 0, locale: lang === "es" ? "es" : "en", subject, body, active: true });
    } catch (error) {
      if (saved) reload?.();
      throw error;
    }
  }
  return saved ?? { id: campaignId };
}

const STEP_FIELD_LABELS = { locale: "language", body: "message" };
const STEP_WORDS = ["subject", "body", "locale"];

// Saving a step replaces all of it, so an edit sends the stored value of
// every field left alone, and stops when somebody else changed the same one.
function WelcomeStepForm({ memory, onUnsaved, during, step, campaign, actor, adapter, busy, commit, focusNext, onSaved, onCancel, onNotice, onLastingNotice, t }) {
  const { lang } = useLang();
  const clashId = useId();
  const formRef = useRef(null);
  const [failure, setFailure] = useState("");
  const hold = useStopHold();
  // After a save this form replaces the one whose button had the focus.
  useEffect(() => {
    if (focusNext.current && document.activeElement === document.body) formRef.current.elements.position.focus();
    focusNext.current = false;
  }, [focusNext]);
  const read = useMemo(() => welcomeStepValues(step), [step]);
  const edit = useSharedFormEdit(read, { memory, id: step?.id });
  // The page asks before it closes this form over typed text.
  const unsaved = Object.keys(edit.values).some((name) => edit.values[name] !== edit.stored[name]);
  useEffect(() => { onUnsaved(unsaved); return () => onUnsaved(false); }, [unsaved, onUnsaved]);
  const label = (name) => t(`memberOperations.welcome.step.${STEP_FIELD_LABELS[name] ?? name}`);
  const field = (name) => ({ name, value: edit.values[name], onChange: (event) => edit.enter(name, event.target.value), "aria-describedby": sharedEditDescription(edit, clashId, name) });
  async function save() {
    if (!step) {
      await adapter.saveWelcomeStep(actor, { campaignId: campaign.id, ...edit.values });
      return "";
    }
    // A message that will be on goes to members. Turning it on, or changing its
    // words, sends only a whole the person has seen: stop once on newer words,
    // and when somebody else has just turned it on.
    const sets = edit.values.active !== edit.stored.active;
    const newWords = STEP_WORDS.some((name) => edit.values[name] !== edit.stored[name]);
    try {
      const now = await readWelcomeStep(adapter, actor, campaign.id, step.id);
      const checked = edit.check(now, {
        unseen: (sets ? edit.values.active : now.active) && (sets || newWords) ? [...STEP_WORDS, "active"] : [],
        unseenStop: (found) => new SharedEditStop(found.includes("active") ? "welcomeMessageOn" : "welcomeMessageText", "unseenClosed"),
      });
      await saveWelcomeStepEdit(adapter, actor, campaign.id, step.id, checked, now);
      checked.answered();
      return sharedEditKeptText(lang, checked.kept, label);
    } catch (error) { return edit.tellIfClosed(error, lang, `${campaign.name}, ${step.subject}`, onLastingNotice); }
  }
  // Said in the form; once it is closed, by the page (a stop was told already).
  const report = (text, error) => {
    if (error instanceof SharedEditStop) hold.start();
    if (formRef.current) setFailure(text);
    else if (!(error instanceof SharedEditStop)) onNotice(text);
  };
  return <form ref={formRef} className="member-operations-gridform" onKeyDown={ignoreHeldKey} onSubmit={(event) => {
    event.preventDefault();
    if (hold.held()) return;
    setFailure("");
    const saved = t("memberOperations.welcome.step.saved");
    commit(() => during(save), (kept) => (kept ? onLastingNotice(`${saved} ${kept}`, null, { stay: true }) : onNotice(saved)), onSaved, report);
  }}>
    <h5>{step ? t("memberOperations.welcome.step.editTitle") : t("memberOperations.welcome.step.addTitle")}</h5>
    <label>{label("position")}<input {...field("position")} type="number" min="0" max="50" required /></label>
    <label>{label("delayDays")}<input {...field("delayDays")} type="number" min="0" max="365" required /></label>
    <label>{label("locale")}<select {...field("locale")}><LanguageOptions t={t} /></select></label>
    <label>{label("subject")}<input {...field("subject")} maxLength={200} required /></label>
    <label className="member-operations-wide">{label("body")}<textarea {...field("body")} maxLength={10000} required /></label>
    <label><input {...field("active")} type="checkbox" value="on" checked={edit.values.active} onChange={(event) => edit.enter("active", event.target.checked)} /> {label("active")}</label>
    {(failure || edit.clashes.length > 0) && <div className="member-operations-wide">
      <SharedEditClashes edit={edit} id={clashId} label={label} show={(name, value) => (name === "locale" ? labelled(t, "memberOperations.languageName", value) : value)} className="member-operations-error" />
      {failure && <p className="member-operations-error" role="alert">{failure}</p>}
    </div>}
    <BusyButton type="submit" pending={busy} onClick={ignoreSecondClick}>{step ? t("memberOperations.welcome.step.save") : t("memberOperations.welcome.step.add")}</BusyButton>
    {step && <BusyButton type="button" className="member-operations-secondary" pending={busy} onClick={onCancel}>{t("memberOperations.welcome.step.cancelEdit")}</BusyButton>}
  </form>;
}

function Welcome({ workspace, actor, adapter, busy, commit, reload, onNotice, onLastingNotice, t }) {
  const { lang } = useLang();
  const [campaign, setCampaign] = useState(NEW_CAMPAIGN);
  const [campaignError, setCampaignError] = useState("");
  const [selectedCampaign, setSelectedCampaign] = useState(null);
  const [campaigns, setCampaigns] = useState(workspace.campaigns);
  const [memberQuery, setMemberQuery] = useState("");
  const [memberResults, setMemberResults] = useState(workspace.directory.items);
  const [memberUserId, setMemberUserId] = useState("");
  const [editingStep, setEditingStep] = useState(null);
  // What this page has sent for each item, for the forms opened again on it.
  const [sentHere] = useState(() => new Map());
  const [stepRound, setStepRound] = useState(0);
  const [stepUnsaved, setStepUnsaved] = useState(false);
  const [stopped, setStopped] = useState(null);
  const focusNext = useRef(false);
  const hold = useStopHold();
  const openRef = useRef(false);
  useLayoutEffect(() => { openRef.current = true; return () => { openRef.current = false; }; }, []);
  // A change to a campaign, a message or an enrollment that is already there.
  // When somebody else's newer change stops it, the campaign's card
  // says so over the newer list, or the app does once the person has left.
  function change(item, operation, message) {
    if (hold.held()) return undefined;
    setStopped(null);
    return commit(async () => {
      try { return await operation(); } catch (error) {
        const text = sharedEditStopText(lang, error);
        if (text && !openRef.current) onLastingNotice(`${item.name}: ${text}`, null, { failure: true });
        throw error;
      }
    }, message, reload, async (text, error) => {
      if (!(error instanceof SharedEditStop)) return onNotice(text);
      setStopped({ campaignId: item.id, text });
      // The messages to check are under Manage campaign. A card already open
      // stays: its form may hold typed text.
      if (error.reason === "welcomeMessages") setSelectedCampaign((open) => open ?? item.id);
      hold.start();
      if (error.reason === "unchecked") return undefined;
      await reload();
      return hold.start();
    });
  }
  const openCampaign = campaigns.find((item) => item.id === selectedCampaign)?.name ?? "";
  const stepGuard = useLeaveGuard({ atRisk: stepUnsaved, name: editingStep ? `${openCampaign}, ${editingStep.subject}` : openCampaign, onNotice });
  const campaignGuard = useLeaveGuard({ atRisk: Object.keys(NEW_CAMPAIGN).some((name) => campaign[name] !== NEW_CAMPAIGN[name]),
    name: campaign.name.trim() || t("memberOperations.welcome.title"), onNotice });
  const campaignNameMissing = !campaign.name.trim();
  const memberSearchTooShort = memberQuery.trim().length < WELCOME_MEMBER_SEARCH_MINIMUM;
  useEffect(() => setCampaigns(workspace.campaigns), [workspace.campaigns]);
  useEffect(() => setMemberResults(workspace.directory.items), [workspace.directory.items]);
  const deliveryStatus = workspace.deliveryStatusUnavailable
    ? t("memberOperations.welcome.noteStatus.unavailable")
    : workspace.deliveryConfigured
      ? t("memberOperations.welcome.noteStatus.configured")
      : t("memberOperations.welcome.noteStatus.unset");
  async function searchMembers(event) {
    event.preventDefault();
    if (busy || memberSearchTooShort) return;
    try {
      const result = await adapter.listDirectory(actor, { query: memberQuery.trim(), limit: 25 });
      setMemberResults(result?.items || []);
      setMemberUserId("");
    } catch (error) {
      onNotice(t(memberOperationsFailureKey(error, "memberOperations.errors.search")));
    }
  }
  async function loadOlder(campaignId, cursor) {
    try {
      const page = await adapter.listWelcomeEnrollments(actor, {
        campaignId, beforeEnrolledAt: cursor.enrolledAt, beforeId: cursor.id,
      });
      setCampaigns((current) => current.map((item) => item.id === campaignId ? {
        ...item,
        enrollments: [...item.enrollments, ...(page?.items || [])],
        enrollmentNextCursor: page?.nextCursor || null,
      } : item));
    } catch (error) {
      onNotice(t(memberOperationsFailureKey(error, "memberOperations.errors.olderEnrollments")));
    }
  }
  function submitCampaign(event) {
    event.preventDefault();
    if (campaignNameMissing) return;
    setCampaignError("");
    const save = () => createWelcomeCampaign(adapter, actor, campaign, lang, t("memberOperations.welcome.defaultSubject"), {
      onCreated: (createdId) => setCampaign((current) => ({ ...current, createdId })),
      reload,
    });
    void commit(() => campaignGuard.during(save), t("memberOperations.welcome.saved"), () => { setCampaign(NEW_CAMPAIGN); reload(); }, setCampaignError);
  }

  return <section className="member-operations-section" aria-labelledby="member-operations-welcome-title">
    <div className="member-operations-heading"><div><p>{t("memberOperations.welcome.eyebrow")}</p><h3 id="member-operations-welcome-title">{t("memberOperations.welcome.title")}</h3></div><BusyButton type="button" pending={busy} onClick={() => commit(() => adapter.queueWelcome(actor), t("memberOperations.welcome.queued"), reload)}>{t("memberOperations.welcome.queueDue")}</BusyButton></div>
    <p className="member-operations-note">{t("memberOperations.welcome.note", { status: deliveryStatus })}</p>
    {stepGuard.question}{campaignGuard.question}
    <form className="member-operations-formline" onSubmit={submitCampaign}>
      {campaign.createdId && <SpokenMessage className="member-operations-note">{t("memberOperations.welcome.messageRetry")}</SpokenMessage>}
      <label>{t("memberOperations.welcome.campaignName")}<input value={campaign.name} maxLength={160} required readOnly={Boolean(campaign.createdId)} onChange={(event) => setCampaign((current) => ({ ...current, name: event.target.value }))} /></label>
      <label>{t("memberOperations.welcome.state")}<select value={campaign.state} disabled={Boolean(campaign.createdId)} onChange={(event) => setCampaign((current) => ({ ...current, state: event.target.value }))}><option value="draft">{t("memberOperations.welcome.stateOption.draft")}</option><option value="active">{t("memberOperations.welcome.stateOption.active")}</option><option value="paused">{t("memberOperations.welcome.stateOption.paused")}</option><option value="archived">{t("memberOperations.welcome.stateOption.archived")}</option></select></label>
      <div className="member-operations-wide"><label>{t("memberOperations.welcome.message")}<textarea value={campaign.message} maxLength={10000} aria-describedby="member-operations-welcome-message-help" onChange={(event) => setCampaign((current) => ({ ...current, message: event.target.value }))} /></label><small id="member-operations-welcome-message-help">{t("memberOperations.welcome.messageHelp", { subject: t("memberOperations.welcome.defaultSubject") })}</small></div>
      <BusyButton type="submit" pending={busy} disabled={campaignNameMissing} disabledReason={t("memberOperations.welcome.campaignNameRequired")}>{t("memberOperations.welcome.create")}</BusyButton>
      {campaignError && <p className="member-operations-error member-operations-wide" role="alert">{campaignError}</p>}
    </form>
    <div className="member-operations-campaigns">
      {campaigns.length === 0 && <p className="member-operations-empty">{t("memberOperations.welcome.empty")}</p>}
      {campaigns.map((item) => {
        const enrollmentBlock = item.state == null ? "enrollStatusUnavailable"
          : item.state === "archived" ? "enrollArchived"
          : item.state !== "active" ? "enrollInactive" : !memberUserId ? "enrollChooseMember" : null;
        return <article className="member-operations-card" key={item.id}>
          <div className="member-operations-heading"><div><h4>{item.name}</h4><p>{t("memberOperations.welcome.summary", { steps: item.steps.length, enrollments: item.enrollments.length })}</p></div><span className="member-operations-status">{labelled(t, "memberOperations.welcome.campaignState", item.state)}</span></div>
          <div className="member-operations-actions">
            <button type="button" className="member-operations-secondary" onClick={() => stepGuard.leave(() => { setEditingStep(null); setSelectedCampaign(selectedCampaign === item.id ? null : item.id); })} aria-expanded={selectedCampaign === item.id}>{t("memberOperations.welcome.manage")}</button>
            {item.state && item.state !== "archived" && <BusyButton type="button" pending={busy} {...pressOnce(() => change(item, () => setWelcomeCampaignState(adapter, actor, item, item.state === "active" ? "paused" : "active"), item.state === "active" ? t("memberOperations.welcome.paused") : t("memberOperations.welcome.activated")))}>{item.state === "active" ? t("memberOperations.welcome.pause") : t("memberOperations.welcome.activate")}</BusyButton>}
            {item.state && item.state !== "archived" && <BusyButton type="button" className="member-operations-destructive" pending={busy} onClick={() => window.confirm(t("memberOperations.welcome.archiveConfirm", { name: item.name })) && change(item, () => setWelcomeCampaignState(adapter, actor, item, "archived"), t("memberOperations.welcome.archived"))}>{t("memberOperations.welcome.archive")}</BusyButton>}
          </div>
          {stopped?.campaignId === item.id && <p className="member-operations-error" role="alert">{stopped.text}</p>}
          {selectedCampaign === item.id && <div className="member-operations-campaign-detail">
            <WelcomeStepForm key={`${editingStep?.id || "new-step"}-${stepRound}`} memory={sentHere} onUnsaved={setStepUnsaved} during={stepGuard.during} {...{ actor, adapter, busy, commit, focusNext, onNotice, onLastingNotice, t }} campaign={item}
              step={editingStep && (item.steps.find((step) => step.id === editingStep.id) ?? editingStep)} onCancel={() => setEditingStep(null)}
              onSaved={() => { focusNext.current = true; setStopped(null); setEditingStep(null); setStepRound((round) => round + 1); reload(); }} />
            <form className="member-operations-formline" onSubmit={searchMembers}>
              <label>{t("memberOperations.welcome.findMember")}<input type="search" value={memberQuery} minLength={WELCOME_MEMBER_SEARCH_MINIMUM} onChange={(event) => setMemberQuery(event.target.value)} /></label>
              <BusyButton type="submit" pending={busy} disabled={memberSearchTooShort} disabledReason={t("admin.searchMinimum", { min: WELCOME_MEMBER_SEARCH_MINIMUM })}>{t("memberOperations.welcome.searchMembers")}</BusyButton>
            </form>
            <form className="member-operations-formline" onSubmit={(event) => {
              event.preventDefault();
              if (enrollmentBlock) return;
              commit(() => adapter.enrollWelcome(actor, { campaignId: item.id, memberUserId }), t("memberOperations.welcome.enrolled"), () => { setMemberUserId(""); reload(); });
            }}>
              <label>{t("memberOperations.welcome.enrollMember")}<select value={memberUserId} onChange={(event) => setMemberUserId(event.target.value)} required><option value="">{t("memberOperations.welcome.chooseMember")}</option>{memberResults.map((person) => <option value={person.userId} key={person.userId}>{person.fullName}</option>)}</select></label>
              <BusyButton type="submit" pending={busy} disabled={Boolean(enrollmentBlock)} disabledReason={enrollmentBlock ? t(`memberOperations.welcome.${enrollmentBlock}`) : null}>{t("memberOperations.welcome.enroll")}</BusyButton>
            </form>
            {/* The message being edited is switched on or off in its form. */}
            <ol className="member-operations-step-list">{item.steps.map((step) => <li key={step.id}><strong>{t("memberOperations.welcome.stepDay", { days: step.delayDays, subject: step.subject })}</strong><span>{t("memberOperations.welcome.stepMeta", { language: labelled(t, "memberOperations.languageName", step.locale || "en"), position: step.position, status: step.active ? t("memberOperations.welcome.stepStatus.active") : t("memberOperations.welcome.stepStatus.inactive") })}</span><div className="member-operations-actions"><BusyButton type="button" className="member-operations-secondary" pending={busy} onClick={() => (editingStep?.id === step.id ? undefined : stepGuard.leave(() => setEditingStep(step)))}>{t("memberOperations.welcome.edit")}</BusyButton>{editingStep?.id !== step.id && <BusyButton type="button" className="member-operations-secondary" pending={busy} {...pressOnce(() => change(item, () => switchWelcomeStep(adapter, actor, item.id, step, !step.active, sentFor(sentHere, step.id)), step.active ? t("memberOperations.welcome.stepDeactivated") : t("memberOperations.welcome.stepActivated")))}>{step.active ? t("memberOperations.welcome.deactivate") : t("memberOperations.welcome.activateStep")}</BusyButton>}</div></li>)}</ol>
            <div className="member-operations-list">{item.enrollments.map((enrollment) => <div className="member-operations-enrollment" key={enrollment.id}><div className="member-operations-row"><div className="member-operations-row__main"><strong>{enrollment.memberName}</strong><span>{t("memberOperations.welcome.nextStep", { position: enrollment.nextStepPosition })} · {t("memberOperations.welcome.deliveryRecords", { count: enrollment.deliveries.length })}</span></div><span className="member-operations-status">{labelled(t, "memberOperations.welcome.enrollmentState", enrollment.state)}</span>{["active", "paused"].includes(enrollment.state) && <BusyButton type="button" className="member-operations-secondary" pending={busy} {...pressOnce(() => change(item, () => setWelcomeEnrollmentState(adapter, actor, item.id, enrollment, enrollment.state === "active" ? "paused" : "active"), t("memberOperations.welcome.enrollmentUpdated")))}>{enrollment.state === "active" ? t("memberOperations.welcome.pauseEnrollment") : t("memberOperations.welcome.resumeEnrollment")}</BusyButton>}{["active", "paused"].includes(enrollment.state) && <BusyButton type="button" className="member-operations-destructive" pending={busy} onClick={() => window.confirm(t("memberOperations.welcome.cancelEnrollmentConfirm", { name: enrollment.memberName })) && change(item, () => setWelcomeEnrollmentState(adapter, actor, item.id, enrollment, "cancelled"), t("memberOperations.welcome.enrollmentCancelled"))}>{t("memberOperations.welcome.cancelEnrollment")}</BusyButton>}</div>{enrollment.deliveries.length > 0 && <ul className="member-operations-deliveries" aria-label={t("memberOperations.welcome.deliveryHistory", { name: enrollment.memberName })}>{enrollment.deliveries.map((delivery) => <li key={delivery.id}><span>{labelled(t, "memberOperations.welcome.deliveryState", delivery.state)}</span><span>{welcomeAttemptLabel(delivery, t)}</span></li>)}</ul>}</div>)}{item.enrollmentNextCursor && <BusyButton type="button" className="member-operations-secondary" pending={busy} onClick={() => loadOlder(item.id, item.enrollmentNextCursor)}>{t("memberOperations.welcome.loadOlder")}</BusyButton>}</div>
          </div>}
        </article>;
      })}
    </div>
  </section>;
}

// The Imports list's first page (list_member_operations_import_batches, p_limit 10).
const IMPORT_LIST_PAGE = 10;
// Stop dispatching after leaving Imports or changing the account's scope.
const ATTEMPT_LEFT = Symbol("upload attempt left");

function importStageKey(count) {
  if (count === 0) return "memberOperations.imports.stage.none";
  return count === 1 ? "memberOperations.imports.stage.one" : "memberOperations.imports.stage.many";
}

function confirmedRows(attempt) {
  return Math.min(attempt.rows.length, attempt.ids.length * MEMBER_OPERATIONS_IMPORT_BATCH_ROWS);
}

function Imports({ workspace, actor, adapter, busy, commit, reload, attempt, setAttempt, isCurrent, onNotice, t }) {
  const { lang, regionalFormats } = useLang();
  const practice = useEvidenceUploadPractice();
  const count = (value) => new Intl.NumberFormat(lang === "es" ? "es" : "en-US").format(value);
  const importText = (key, vars) => memberOperationsImportText(lang, key, vars);
  const limits = { max: count(MEMBER_OPERATIONS_IMPORT_MAX_ROWS), batch: count(MEMBER_OPERATIONS_IMPORT_BATCH_ROWS) };
  // The parent keeps the file and keys across tabs in the same scope. This
  // view owns dispatch, so leaving it lets the current batch settle and pauses
  // the remaining batches until the admin resumes from Imports.
  const attemptRef = useRef(attempt);
  attemptRef.current = attempt;
  const viewCurrent = useRef(false);
  const keepAttempt = (value) => {
    if (!isCurrent()) return;
    attemptRef.current = value;
    setAttempt(value);
  };
  const pauseNotice = useRef(null);
  pauseNotice.current = () => {
    const pending = attemptRef.current;
    if (!isCurrent() || !pending || pending.ids.length === pending.keys.length) return;
    onNotice(importText("attemptPaused", {
      filename: pending.filename, count: count(pending.rows.length),
      done: count(confirmedRows(pending)),
    }));
  };
  useEffect(() => {
    viewCurrent.current = true;
    return () => { viewCurrent.current = false; pauseNotice.current(); };
  }, []);
  const fileInput = useRef(null);
  // A file read that resolves after another choice or an upload start is stale.
  const readTicket = useRef(0);
  const [kind, setKind] = useState("member");
  const [filename, setFilename] = useState("");
  const [parsed, setParsed] = useState(null);
  const [mapping, setMapping] = useState({});
  const [parseError, setParseError] = useState("");
  const [practiceNotice, setPracticeNotice] = useState(null);
  const [archiveOpen, setArchiveOpen] = useState(false);
  // The member files imported here: each card says what became of saved phones.
  const [importedMembersIds, setImportedMembersIds] = useState(() => new Set());
  const archiveSection = useId();
  const archiveToggle = useRef(null);
  const [batches, setBatches] = useState(workspace.imports);
  const [nextCursor, setNextCursor] = useState(workspace.importsNextCursor || null);
  // A started upload is kept while the person looks at the other tabs here.
  const leaveGuard = useLeaveGuard({
    atRisk: !practice && Boolean(attempt || parsed), name: attempt?.filename ?? filename, effect: t("memberOperations.imports.leaveFile"),
    ends: (move) => !attempt || leavesMemberOperations(move),
  });
  const latestWorkspace = useRef(workspace);
  latestWorkspace.current = workspace;
  useEffect(() => {
    setBatches(workspace.imports);
    setNextCursor(workspace.importsNextCursor || null);
  }, [workspace.imports, workspace.importsNextCursor]);
  const fields = kind === "member" ? MEMBER_IMPORT_FIELDS : GRIEVANCE_IMPORT_FIELDS;
  const mappingState = useMemo(() => validateMemberOperationsMapping(kind, mapping), [kind, mapping]);
  // The mapped member rows, for the phone preview before upload.
  const phonePreviewRows = useMemo(() => (parsed && kind === "member"
    ? importRows(kind, parsed.rows, mapping)
    : []), [parsed, kind, mapping]);
  // The preview checks the whole file, while the server compares rows
  // within one 500-row batch; a file whose preview lists a refused phone row
  // is not uploaded, so no duplicate across batches reaches the server.
  const phoneProblems = useMemo(() => memberImportPhonePreview(phonePreviewRows).filter((entry) => entry.problem).length, [phonePreviewRows]);
  const phoneBlocked = !attempt && phoneProblems > 0;
  // A column without a field is not uploaded, so it is named before the upload.
  const leftOut = !attempt && parsed ? parsed.headers.filter((header) => !mapping[header]) : [];
  // A language column left out for its values says which cells to correct.
  const unknownLanguages = kind === "member" ? leftOut.map((header) => ({ header, cells: unknownLanguageCells(header, parsed.rows) })).filter(({ cells }) => cells.length > 0) : [];
  const leftOutColumns = leftOut.filter((header) => !unknownLanguages.some((column) => column.header === header)).map((header) => parsed.names[header]);
  async function readFile(event) {
    const file = event.target.files?.[0];
    if (!file || attemptRef.current) return;
    const ticket = ++readTicket.current;
    setParseError("");
    setParsed(null);
    setPracticeNotice(null);
    try {
      const next = parseMemberOperationsCsv(await file.text(), { maxRows: MEMBER_OPERATIONS_IMPORT_MAX_ROWS });
      if (ticket !== readTicket.current || attemptRef.current) return;
      setFilename(file.name);
      setParsed(next);
      setMapping(matchImportColumns(kind, next.headers, next.rows));
    } catch (error) {
      if (ticket !== readTicket.current || attemptRef.current) return;
      setFilename("");
      setMapping({});
      setParseError(csvProblemText(lang, error) || t("memberOperations.errors.csvRead"));
    }
  }
  const remainingRows = attempt ? attempt.rows.length - confirmedRows(attempt) : parsed?.rows.length || 0;

  function runImport(target, operation, message, after, practiceKey = UPLOAD_PRACTICE_NOTICE_KEY, reportFailure = undefined) {
    if (practice) {
      setPracticeNotice({ target, key: practiceKey });
      return;
    }
    setPracticeNotice(null);
    return commit(operation, message, after, reportFailure);
  }

  function startAttempt() {
    const rows = importRows(kind, parsed.rows, mapping);
    const batchCount = Math.ceil(rows.length / MEMBER_OPERATIONS_IMPORT_BATCH_ROWS);
    return {
      kind, filename, mapping: { ...mapping }, rows, keys: Array.from({ length: batchCount }, adapter.newImportKey),
      ids: [], uncertain: false, listed: new Set(batches.map((batch) => batch.id)),
      olderThan: Date.parse(nextCursor?.createdAt),
    };
  }
  const batchRequest = (current, index) => {
    const start = index * MEMBER_OPERATIONS_IMPORT_BATCH_ROWS;
    const end = Math.min(current.rows.length, start + MEMBER_OPERATIONS_IMPORT_BATCH_ROWS);
    return {
      kind: current.kind, mapping: current.mapping, rows: current.rows.slice(start, end), idempotencyKey: current.keys[index],
      filename: current.keys.length === 1 ? current.filename : importBatchFilename(current.filename, start + 1, end),
    };
  };
  const cleared = () => {
    keepAttempt(null);
    if (!viewCurrent.current) return;
    setParsed(null);
    setFilename("");
    setMapping({});
    setParseError("");
    setPracticeNotice(null);
  };

  function startOver() {
    const current = attemptRef.current;
    if (busy || !current || current.uncertain) return;
    const kept = current.ids.length;
    cleared();
    if (kept > 0) { reload(); onNotice(importText(kept > IMPORT_LIST_PAGE ? "keptBatchesMore" : "keptBatches")); }
    queueMicrotask(() => fileInput.current?.focus());
  }

  function stageImport(event) {
    event.preventDefault();
    if (practice) return runImport("stage");
    let current = attemptRef.current;
    if (busy || (!current && (!parsed || !mappingState.valid || phoneProblems > 0))) return;
    const total = current?.rows.length ?? parsed.rows.length;
    const batchCount = Math.ceil(total / MEMBER_OPERATIONS_IMPORT_BATCH_ROWS);
    const single = batchCount === 1;
    const unconfirmed = "memberOperations.imports.stageUnconfirmed";
    const gone = "memberOperations.imports.stageGone";
    const checkScope = () => { if (!isCurrent()) throw ATTEMPT_LEFT; };
    const checkView = () => { if (!viewCurrent.current || !isCurrent()) throw ATTEMPT_LEFT; };
    const lookup = async (key) => {
      checkScope();
      const found = await adapter.findImportBatch(actor, key).catch((error) => {
        if (error?.code === "42501") throw error;
        throw new ImportStageRecoveryError(unconfirmed);
      });
      checkScope();
      if (found === null) return null;
      if (found.id && ["uploaded", "validated", "failed", "committed"].includes(found.state)) return found.id;
      if (["discarded", "missing"].includes(found.state)) {
        cleared();
        throw new ImportStageRecoveryError(gone);
      }
      throw new ImportStageRecoveryError(unconfirmed);
    };
    return runImport("stage", async () => {
      current ??= startAttempt();
      readTicket.current += 1;
      keepAttempt(current);
      try {
        for (let index = current.ids.length; index < current.keys.length; index++) {
          checkView();
          const request = batchRequest(current, index);
          const retry = current.uncertain;
          let id = retry ? await lookup(request.idempotencyKey) : null;
          if (!id) {
            checkView();
            let reply;
            let refusal;
            let checkOnRetry = false;
            try {
              reply = await adapter.stageImport(actor, request);
            } catch (error) {
              checkScope();
              if (["22023", "23514", "42501"].includes(error?.code)) refusal = error;
              if (!retry && refusal) {
                if (single) keepAttempt(null);
                throw refusal;
              }
              // A gateway can return an error after the write committed. Keep
              // the key and check its receipt before the next upload resumes.
              checkOnRetry = !retry && !isOfflineError(error, null);
            }
            checkScope();
            id = retry ? null : reply?.id;
            if (!id) {
              current = { ...current, uncertain: true };
              keepAttempt(current);
              if (checkOnRetry) throw new ImportStageRecoveryError(unconfirmed);
              id = await lookup(request.idempotencyKey);
              if (!id && refusal) {
                current = { ...current, uncertain: false };
                keepAttempt(single ? null : current);
                throw refusal;
              }
              if (!id) throw new ImportStageRecoveryError(unconfirmed);
            }
          }
          current = { ...current, ids: [...current.ids, id], uncertain: false };
          keepAttempt(current);
        }
        cleared();
      } finally {
        // A request can settle after Imports unmounts. Refresh the original
        // scope so its next view has the final listing before actions unlock.
        if (isCurrent()) await reload();
      }
      checkView();
    }, single ? t("memberOperations.imports.staged") : importText(batchCount > IMPORT_LIST_PAGE ? "stagedBatchesMore" : "stagedBatches", { count: count(total), batches: count(batchCount), shown: count(IMPORT_LIST_PAGE) }),
    undefined, UPLOAD_PRACTICE_NOTICE_KEY, (reason, error) => {
      if (!isCurrent() || !viewCurrent.current) return;
      if (single || !current) { onNotice(reason); return; }
      const progress = { done: count(confirmedRows(current)), count: count(total) };
      onNotice(error?.message === gone
        ? importText("stagedGone", progress)
        : importText("stagedPartial", { ...progress, reason }));
    });
  }

  function archiveImport(batch) {
    if (!practice && !window.confirm(t("memberOperations.imports.archiveConfirm", { filename: batch.filename }))) return;
    return runImport(batch.id, () => adapter.archiveImport(actor, batch.id), t("memberOperations.imports.archived"),
      async (result) => {
        if (result?.id !== batch.id || result?.state !== "archived") {
          throw new ImportStageRecoveryError("memberOperations.imports.archiveUnconfirmed");
        }
        await reload();
      }, "memberOperations.imports.archivePractice");
  }

  async function afterCommit(result, batch) {
    await reload();
    if (result?.state !== "committed") throw new ImportRevalidationError();
    if (batch.kind === "member") setImportedMembersIds((ids) => new Set(ids).add(batch.id));
  }

  function mayBeUnconfirmed(batch) {
    if (!attempt?.uncertain || attempt.ids.includes(batch.id) || attempt.listed.has(batch.id)) return false;
    // A batch strictly older than the server cursor captured at submission
    // already predates the attempt, even if it was outside the visible page.
    return !(Date.parse(batch.createdAt) < attempt.olderThan);
  }
  const heldByAttempt = (batch) => attempt?.ids.includes(batch.id) ?? false;
  const heldReason = attempt?.uncertain
    ? t("memberOperations.imports.stageBatchHeld")
    : importText("attemptBatchHeld");

  async function loadOlder() {
    if (!nextCursor) return;
    const listing = latestWorkspace.current;
    try {
      const page = await adapter.listImports(actor, {
        beforeCreatedAt: nextCursor.createdAt, beforeId: nextCursor.id,
      });
      if (!isCurrent() || !viewCurrent.current || latestWorkspace.current !== listing) return;
      setBatches((current) => [...current, ...(page?.items || [])]);
      setNextCursor(page?.nextCursor || null);
    } catch (error) {
      if (isCurrent() && viewCurrent.current && latestWorkspace.current === listing) onNotice(t(memberOperationsFailureKey(error, "memberOperations.errors.olderImports")));
    }
  }
  return <section className="member-operations-section" aria-labelledby="member-operations-imports-title">
    {leaveGuard.question}
    <div className="member-operations-heading"><div><p>{t("memberOperations.imports.eyebrow")}</p><h3 id="member-operations-imports-title">{t("memberOperations.imports.title")}</h3></div><span>{importText("maxRows", limits)}</span></div>
    <div className="member-operations-actions">
      <BusyButton ref={archiveToggle} type="button" className="member-operations-secondary" aria-expanded={archiveOpen}
        aria-controls={archiveSection} pending={busy} onClick={() => {
          // Back to imports reads the list again, so a batch
          // restored while it was closed is there.
          if (archiveOpen) void reload();
          setArchiveOpen((open) => !open);
        }}>
        {t(archiveOpen ? "memberOperations.imports.backToImports" : "memberOperations.imports.archiveHeading")}
      </BusyButton>
    </div>
    <div id={archiveSection} hidden={!archiveOpen}>
      {archiveOpen && <ImportArchive {...{ actor, adapter, busy, commit, isCurrent, onNotice, practice, reload, t }}
        onRestored={() => { setArchiveOpen(false); archiveToggle.current?.focus(); }} />}
    </div>
    <div hidden={archiveOpen}>
    <p className="member-operations-note">{t("memberOperations.imports.note")}</p>
    {kind === "member" && <p className="member-operations-note">{t("memberOperations.imports.hireDateFormat", { pattern: regionalDatePattern(regionalFormats?.dateOrder) })}</p>}
    {kind === "member" && <p className="member-operations-note">{t("memberOperations.imports.phoneFormat")}</p>}
    {kind === "member" && <p className="member-operations-note">{t("memberOperations.imports.blankCells")}</p>}
    <form className="member-operations-import" onSubmit={stageImport}>
      <label>{t("memberOperations.imports.type")}<select value={attempt ? attempt.kind : kind} disabled={Boolean(attempt)} onChange={(event) => { if (attemptRef.current) return; readTicket.current += 1; setKind(event.target.value); setParsed(null); setFilename(""); setMapping({}); setParseError(""); setPracticeNotice(null); }}><option value="member">{t("memberOperations.imports.typeOption.member")}</option><option value="grievance">{t("memberOperations.imports.typeOption.grievance")}</option></select></label>
      <label>{t("memberOperations.imports.csvFile")}<input ref={fileInput} type="file" accept=".csv,text/csv" aria-describedby="member-operations-import-feedback" disabled={Boolean(attempt)} onChange={readFile} /></label>
      {kind === "member" && !attempt && <div className="member-operations-actions">
        <button type="button" className="member-operations-secondary" onClick={() => onNotice(t(saveExampleMemberImport(t).downloaded ? "memberOperations.imports.example.saved" : "memberOperations.imports.example.failed"))}>
          {t("memberOperations.imports.example.download")}
        </button>
      </div>}
      {parsed && <div className="member-operations-mapping"><h4>{t("memberOperations.imports.mapColumns")}</h4>{parsed.headers.map((header) => <label key={header}>{parsed.names[header]}<select value={mapping[header] || ""} disabled={Boolean(attempt)} onChange={(event) => { if (!attemptRef.current) setMapping((current) => ({ ...current, [header]: event.target.value })); }}><option value="">{t("memberOperations.imports.ignore")}</option>{fields.map((field) => <option value={field} key={field}>{labelled(t, "memberOperations.imports.field", field)}</option>)}</select></label>)}</div>}
      {!attempt && <ImportPhonePreview rows={phonePreviewRows} hasSharingColumn={Object.values(mapping).includes("phone_sharing")} t={t} count={count} />}
      <SpokenMessage as="div" id="member-operations-import-feedback" className={parseError || (parsed && !mappingState.valid) || phoneBlocked ? "member-operations-error" : "member-operations-note-inline"}>
        {attempt ? importText(attempt.uncertain ? "attemptUncertain" : "attemptLocked", { filename: attempt.filename })
          : parseError || (parsed && !mappingState.valid ? mappingState.describe(t) : phoneBlocked ? t(phoneProblems === 1 ? "memberOperations.imports.phonePreview.uploadBlockedOne" : "memberOperations.imports.phonePreview.uploadBlocked", { count: count(phoneProblems) }) : parsed ? t(parsed.rows.length === 1 ? "memberOperations.imports.rowsReady.one" : "memberOperations.imports.rowsReady.many", { count: parsed.rows.length }) : importText("hint", limits))}
        {leftOutColumns.length > 0 && <p className="member-operations-note-inline">{t(leftOutColumns.length === 1 ? "memberOperations.imports.leftOut.one" : "memberOperations.imports.leftOut.many", { columns: leftOutColumns.join(", ") })}</p>}
        {unknownLanguages.map(({ header, cells }) => <p key={header} className="member-operations-note-inline">{unknownLanguageText(lang, parsed.names[header], cells)}</p>)}
        {unknownLanguages.length > 0 && <p className="member-operations-note-inline">{t("memberOperations.imports.rowsCounted")}</p>}
      </SpokenMessage>
      {/* blocked-control: The status above gives the file requirement, parsing error, missing column mappings or the phone rows to fix. */}
      <BusyButton type="submit" pending={busy} disabled={!attempt && (!parsed || !mappingState.valid || phoneBlocked)}
        aria-describedby="member-operations-import-feedback">{attempt?.uncertain ? t("memberOperations.imports.stageRetry") : t(importStageKey(remainingRows), { count: count(remainingRows) })}</BusyButton>
      {attempt && !attempt.uncertain && <BusyButton type="button" className="member-operations-secondary" pending={busy} onClick={startOver}>{importText("startOver")}</BusyButton>}
      {practiceNotice?.target === "stage" && <SpokenMessage className="member-operations-note-inline">{t(practiceNotice.key)}</SpokenMessage>}
    </form>
    <div className="member-operations-list">
      {batches.length === 0 && <p className="member-operations-empty">{t("memberOperations.imports.empty")}</p>}
      {batches.map((batch) => <article className="member-operations-card" key={batch.id}>
        <div className="member-operations-heading"><div><h4>{batch.filename}</h4><p>{labelled(t, "memberOperations.imports.kind", batch.kind)} · {t(batch.validCount === 1 ? "memberOperations.imports.validCountOne" : "memberOperations.imports.validCount", { count: batch.validCount })} · {t(batch.errorCount === 1 ? "memberOperations.imports.errorCountOne" : "memberOperations.imports.errorCount", { count: batch.errorCount })}</p></div><Chip tone={BATCH_TONES.get(batch.state) ?? "neutral"} className="member-operations-status" data-status={batch.state}>{labelled(t, "memberOperations.imports.batchState", batch.state)}</Chip></div>
        {batch.errors.length > 0 && <p className="member-operations-note-inline">{t("memberOperations.imports.rowsCounted")}</p>}
        {batch.errors.map((error) => <p className="member-operations-error" key={`${error.rowNumber}-${error.field}-${error.code}`}>{t("memberOperations.imports.rowError", { row: count(importFileRow(batch.filename, error.rowNumber)), field: labelled(t, "memberOperations.imports.field", error.field, t("memberOperations.imports.field.unknown")), message: importErrorLabel(t, error) })}</p>)}
        <div className="member-operations-actions">
          {mayBeUnconfirmed(batch) ? <p className="member-operations-note-inline">{t("memberOperations.imports.stageBatchHeld")}</p> : <>
            {["uploaded", "validated", "failed"].includes(batch.state) && <BusyButton type="button" pending={busy} disabled={heldByAttempt(batch)} disabledReason={heldReason} onClick={() => runImport(batch.id, () => adapter.validateImport(actor, batch.id), t("memberOperations.imports.validated"), reload)}>{t("memberOperations.imports.validate")}</BusyButton>}
            {batch.state === "validated" && batch.errorCount === 0 && <BusyButton type="button" pending={busy} disabled={heldByAttempt(batch)} disabledReason={heldReason} onClick={() => runImport(batch.id, () => adapter.commitImport(actor, batch.id), t(batch.kind === "member" ? "memberOperations.imports.committedMembers" : "memberOperations.imports.committed"), (result) => afterCommit(result, batch))}>{t("memberOperations.imports.commit")}</BusyButton>}
            {["uploaded", "validated", "failed"].includes(batch.state) && <BusyButton type="button" className="member-operations-secondary" pending={busy} disabled={heldByAttempt(batch)} disabledReason={heldReason} onClick={() => archiveImport(batch)}>{t("memberOperations.imports.archive")}</BusyButton>}
          </>}
        </div>
        {importedMembersIds.has(batch.id) && <p className="member-operations-note-inline">{t("memberOperations.imports.keptPhones")}</p>}
        {practiceNotice?.target === batch.id && <SpokenMessage className="member-operations-note-inline">{t(practiceNotice.key)}</SpokenMessage>}
      </article>)}
      {nextCursor && <BusyButton type="button" className="member-operations-secondary" pending={busy} onClick={loadOlder}>{t("memberOperations.imports.loadOlder")}</BusyButton>}
    </div>
    </div>
  </section>;
}

export function MemberOperations({ actor, client, session = null, onNotice = () => {}, onLastingNotice = onNotice }) {
  const { t, lang } = useLang();
  const actorRef = useRef(actor);
  actorRef.current = actor;
  const sessionRef = useRef(session);
  sessionRef.current = session;
  const actorKey = featureActorIdentityKey(actor);
  const scope = useMemo(() => ({ actorKey, client }), [actorKey, client]);
  const latestScope = useRef(scope);
  latestScope.current = scope;
  const isCurrent = useCallback(() => latestScope.current === scope, [scope]);
  useEffect(() => {
    latestScope.current = scope;
    return () => { if (isCurrent()) latestScope.current = null; };
  }, [scope, isCurrent]);
  const current = useMemo(() => {
    void actorKey;
    return normalizeMemberOperationsActor(actorRef.current);
  }, [actorKey]);
  const adapter = useMemo(() => createMemberOperationsAdapter(client), [client]);
  const [snapshot, setSnapshot] = useState(null);
  const workspace = snapshot?.scope === scope ? snapshot.value : LOADING_WORKSPACE;
  const [tab, setTab] = useRoutedTab("memberOperations", "directory");
  const [busy, setBusy] = useState(false);
  const [importAttempt, setImportAttempt] = useState(null);
  // A started upload is kept here while another tab is open, and lost with the
  // page; on its own tab Imports asks.
  const importGuard = useLeaveGuard({
    atRisk: tab !== "imports" && importAttempt?.scope === scope, name: importAttempt?.value.filename ?? "",
    effect: t("memberOperations.imports.leaveFile"), ends: leavesMemberOperations,
  });
  useEffect(() => { setImportAttempt(null); }, [scope]);
  // Every write goes through commit(): one synchronous lock refuses a second
  // activation before React commits `busy` (#8435).
  const busyWriteRef = useRef(new Set());
  const accessToken = session?.access_token || null;
  const load = useCallback(async () => {
    const next = await adapter.load(current);
    if (next.state === "ready" && accessToken) {
      try {
        const delivery = await loadEngagementDeliveryStatus(sessionRef.current);
        next.deliveryConfigured = delivery?.configured === true;
        next.deliveryStatusUnavailable = false;
      } catch {
        next.deliveryStatusUnavailable = true;
      }
    }
    if (isCurrent()) setSnapshot({ scope, value: next });
  }, [accessToken, adapter, current, isCurrent, scope]);
  useEffect(() => { void load(); }, [actorKey, load]);
  const commit = useCallback(async (operation, message, after, reportFailure = null) => {
    if (busy) return;
    await runBusyWrite(busyWriteRef, "memberOperations", async () => {
      setBusy(true);
      try {
        const result = await operation();
        if (!isCurrent()) return;
        await after?.(result);
        if (!isCurrent()) return;
        if (typeof message === "function") message(result); else onNotice(message);
      } catch (error) {
        if (error === ATTEMPT_LEFT || !isCurrent()) return;
        const text = sharedEditStopText(lang, error) || t(memberOperationsFailureKey(error, "memberOperations.errors.save"));
        if (reportFailure) reportFailure(text, error);
        else onNotice(text);
      }
      finally { setBusy(false); }
    });
  }, [busy, isCurrent, lang, onNotice, t]);
  const tabs = [
    ["directory", t("memberOperations.tab.directory")],
    ["welcome", t("memberOperations.tab.welcome")],
    ["imports", t("memberOperations.tab.imports")],
  ];
  return <article id="admin-member-operations" className="member-operations" data-mi1-surface="member-operations">
    <header className="member-operations-header"><div><p>{t("memberOperations.eyebrow")}</p><h2>{t("memberOperations.title")}</h2><span>{t("memberOperations.subtitle")}</span></div></header>
    {importGuard.question}
    <State state={workspace.state} actor={current} retry={load} t={t} />
    {workspace.state === "ready" && <>
      <div className="workspace-subpages member-operations-tabs" role="group" aria-label={t("memberOperations.tabsLabel")}>{tabs.map(([id, text]) => <RoutedTabLink group="memberOperations" value={id} type="button" key={id} aria-pressed={tab === id} onClick={() => setTab(id)}>{text}</RoutedTabLink>)}</div>
      {tab === "directory" && <Directory {...{ workspace, actor: current, adapter, busy, commit, reload: load, onNotice, t }} />}
      {tab === "welcome" && <Welcome {...{ workspace, actor: current, adapter, busy, commit, reload: load, onNotice, onLastingNotice, t }} />}
      {tab === "imports" && <Imports key={actorKey} {...{ workspace, actor: current, adapter, busy, commit, reload: load, isCurrent, onNotice, t }}
        attempt={importAttempt?.scope === scope ? importAttempt.value : null}
        setAttempt={value => setImportAttempt(value ? { scope, value } : null)} />}
    </>}
  </article>;
}
