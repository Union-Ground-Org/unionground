import { Fragment, useEffect, useId, useMemo, useRef, useState } from "react";
import { useApprovalOffer, useApprovalsEnabled } from "../adminApprovals/ApprovalProvider.jsx";
import { useKeptAgain, useKeptNames } from "../../lib/keptDrafts.jsx";
import { useKeptSharedEdit } from "../../lib/keptSharedEdit.js";
import { useLang } from "../../lib/LanguageContext.jsx";
import { withLoadDeadline } from "../../lib/loadDeadline.js";
import { accessScope, createChapterAccessApi } from "../../lib/chapterAccessApi.js";
import { createUnitSettingsApi } from "../../lib/unitSettings.js";
import { ChapterCaseReaders } from "../caseReaders/ChapterCaseReaders.jsx";
import { UnitSettingsPanel } from "./UnitSettingsPanel.jsx";
import { announceChapterSetupChanged } from "../../lib/onboardingGuide.js";
import { CaseRowTopicChapterControl } from "./CaseRowTopicControls.jsx";
import { PLANE_CARD_CLASS } from "../../lib/staffPlaneStyles.js";
import "./chapterAccess.css";
import { BusyButton, BusyInput, BusySelect } from "../../components/BusyControls.jsx";
import { ConfirmActionDialog } from "../../components/ConfirmActionDialog.jsx";
import { runBusyWrite } from "../../lib/busyWrite.js";
import { isConfirmedRefusal } from "../../lib/outbox.js";
import { useGroupTimeZone, useGroupTimeZones, useGroupTimeZonesReady } from "../../lib/groupTimeZones.js";
import { zoneDay } from "../../lib/zoneTime.js";
import { rpcRefusalKey } from "../../lib/rpcErrorText.js";
import { formatCalendarDay } from "../../lib/i18n/zonedDates.js";
import { SharedEditClashes, ignoreHeldKey, ignoreSecondClick, sharedEditDescription, useStopHold } from "../../components/SharedEditClashes.jsx";
import { SharedEditStop, readStored, sharedEditKeptText, sharedEditStopText, useSharedFormEdit } from "../../lib/useSharedFormEdit.js";
import "../institutionalRecords/chapterOfficeButtons.css";

const ACCESS_REFUSALS = new Map([
  ["22023:active chapter membership required", "access.activeMemberRequired"],
  ["22023:active chapter member and one scope required", "access.memberAndScopeRequired"],
  ["22023:an admin cannot remove the active admin role from this session", "access.ownAdminRole"],
  ["22023:choose one role scope", "access.oneScopeRequired"],
  ["22023:steward access requires a chapter and unit", "access.stewardUnitRequired"],
  ["23514:steward requires a unit in their chapter", "access.stewardUnitRequired"],
  ["23514:organization steward requires a unit in each covered chapter", "access.organizationStewardUnitRequired"],
  // The chapter last-Admin
  // guard (20261218238000) refuses at commit; say why and what to do.
  ["23514:cannot remove the last chapter admin", "access.lastChapterAdmin"],
  ["42501:unit outside chapter", "access.scopeUnavailable"],
  ["42501:committee outside chapter", "access.scopeUnavailable"],
]);

const COMMITTEE_CONSTRAINTS = {
  chapter_committees_check: { field: "ends", key: "access.committeeEndOrder" },
  chapter_committees_name_check: { field: "name", key: "access.committeeNameRule" },
  chapter_committees_purpose_check: { field: "purpose", key: "access.committeePurposeRule" },
};

// An Advisor's refusal says its cause in
// one sentence; the form keeps what was chosen. Only messages with that one
// cause are mapped: "chapter leadership required" also means a session that
// lost its second factor, and "admin required for a new steward grant" means
// an Admin must give it, so both keep the general sentence.
const ADVISOR_REFUSALS = new Map([
  ["42501:an Advisor cannot change their own roles", "access.advisorOwnRoles"],
  ["42501:chapter outside admin scope", "access.advisorOutsideReach"],
  ["42501:own chapter required", "access.advisorOutsideReach"],
]);

// The roles an Advisor gives. A person who is also an Admin reads the
// Admin's list for a chapter they administer; the advisor mode still offers
// only these three.
const ADVISOR_ROLES = ["steward", "coordinator", "advisor"];
// The order an Advisor reads role holders in, the leaders first.
const ADVISOR_ORDER = ["vp", "admin", "advisor", "coordinator", "steward", "secretary", "treasurer", "records", "roster"];
// These always cover the whole chapter; the form has no other choice for them.
const WHOLE_CHAPTER_ROLES = ["admin", "vp", "treasurer"];
// The forms that change what somebody may do start empty. The
// person, the role and the coverage are each chosen, never offered as given.
const NO_GRANT = { member: "", role: "", scope: "" };
const NO_MEMBERSHIP = { member: "", scope: "", action: "" };

// Everybody with a role in the chapter (`holders`, the first 200), and the role
// holders among the members on this page, each once.
const grantKey = (grant) => `${grant.userId}:${grant.role}:${grant.organizationGrantBacked === true}`;
const holdersOf = (workspace) => (Array.isArray(workspace?.holders?.rows) ? workspace.holders : null);
function knownGrants(workspace) {
  const rows = holdersOf(workspace)?.rows ?? [];
  const listed = new Set(rows.map(grantKey));
  return [...rows, ...workspace.grants.filter((grant) => !listed.has(grantKey(grant)))];
}
const heldGrant = (workspace, userId, role) => knownGrants(workspace).find((grant) => grant.userId === userId && grant.role === role);
// What a question said the person has now: nothing, or one coverage.
const coverageKey = (grant) => (grant ? JSON.stringify([grant.unitId ?? null, grant.committeeId ?? null, grant.legacyChapterCoverage === true, grant.organizationGrantBacked === true]) : "");

// The office screens list 30 committees a page. The edited one is on the page
// shown unless committees were added since, so the other pages are read too.
const FIRST_PAGES = Object.freeze({ members: 0, units: 0, committees: 0 });
async function readCommittee(api, chapterId, id, shownPage) {
  const onPage = async (page) => {
    const workspace = await api.load(chapterId, { ...FIRST_PAGES, committees: page }, "");
    return { row: workspace.committees.find((committee) => committee.id === id), more: workspace.hasMoreCommittees };
  };
  const shown = await onPage(shownPage);
  if (shown.row) return shown.row;
  for (let page = 0, more = true; more; page += 1) {
    if (page === shownPage) { more = shown.more; continue; }
    const next = await onPage(page);
    if (next.row) return next.row;
    more = next.more;
  }
  return null;
}

function chapterAccessRefusal(error, action, advisor = false) {
  const message = String(error?.message ?? "");
  const prefix = `${error?.label}: `;
  const detail = error?.label && message.startsWith(prefix) ? message.slice(prefix.length) : message;
  if (action === "committee") {
    if (error?.code === "P0002" && detail === "committee not found") return { key: "access.committeeUnavailable" };
    if (error?.code === "23514") {
      const match = /^new row for relation "chapter_committees" violates check constraint "([^"]+)"$/u.exec(detail);
      if (match && Object.hasOwn(COMMITTEE_CONSTRAINTS, match[1])) return COMMITTEE_CONSTRAINTS[match[1]];
    }
  }
  const advisorKey = advisor ? ADVISOR_REFUSALS.get(`${error?.code}:${detail}`) : null;
  return { key: advisorKey ?? ACCESS_REFUSALS.get(`${error?.code}:${detail}`) ?? rpcRefusalKey(error, "access.saveError") };
}

function Pager({ page, more, label, change, busy, t, advisor = false }) {
  if (page === 0 && !more) return null;
  if (advisor) return <nav className="xus-btnrow advisor-roles__pages" aria-label={label}>
    <span className="xus-note">{t("workspace.pageOrdinal", { page: page + 1 })}</span>
    {page > 0 && <BusyButton type="button" className="xus-btn" pending={busy} onClick={() => change(page - 1)}>{t("access.previous")}</BusyButton>}
    {more && <BusyButton type="button" className="xus-btn" pending={busy} onClick={() => change(page + 1)}>{t("access.next")}</BusyButton>}
  </nav>;
  return <nav className="institutional-actions" aria-label={label}>
    <span className="institutional-action"><BusyButton type="button" pending={busy} disabled={page === 0} disabledReason={t("access.firstPage")} onClick={() => change(page - 1)}>{t("access.previous")}</BusyButton></span>
    <span className="institutional-action"><BusyButton type="button" pending={busy} disabled={!more} disabledReason={t("access.lastPage")} onClick={() => change(page + 1)}>{t("access.next")}</BusyButton></span>
  </nav>;
}

function ScopeOptions({ workspace, t, chapter = true, unitsOnly = false }) {
  return <>
    <option value="">{t(unitsOnly ? "access.chooseUnit" : chapter ? "access.chooseCoverage" : "access.chooseScope")}</option>
    {chapter && !unitsOnly && <option value="chapter">{t("access.chapter")}</option>}
    {workspace.units.map((unit) => <option key={unit.id} value={`unit:${unit.id}`}>{t("access.unit")}: {unit.name}</option>)}
    {!unitsOnly && workspace.committees.map((committee) => <option key={committee.id} value={`committee:${committee.id}`}>{t("access.committee")}: {committee.name}</option>)}
  </>;
}

// Invite people keeps a form's button on a line of its own; the hub's grid does not.
function Actions({ look, children }) {
  return look ? <div className="xus-btnrow">{children}</div> : children;
}

function StewardUnitChoice({ name, units, busy, save, t, failure, look, advisor }) {
  const [unitId, setUnitId] = useState("");
  return <form className={advisor ? "xus-form advisor-roles__unit" : look.form} aria-label={t("access.assignUnitFor", { name })} onSubmit={(event) => {
    event.preventDefault();
    if (units.some((unit) => unit.id === unitId)) save(unitId);
  }}>
    <p className={advisor ? "xus-note" : undefined}>{t("access.unitRequired")}</p>
    <label className={look.field}>{t("access.unit")}<BusySelect className={look.input} value={unitId} required pending={busy} onChange={(event) => setUnitId(event.target.value)}>
      <option value="">{t("access.chooseUnit")}</option>
      {units.map((unit) => <option key={unit.id} value={unit.id}>{unit.name}</option>)}
    </BusySelect></label>
    <Actions look={advisor}><BusyButton className={look.button} pending={busy} disabled={!unitId} disabledReason={t("access.assignUnitNeedsUnit")}>{t("access.assignUnit")}</BusyButton></Actions>
    {failure}
  </form>;
}

const committeeValues = (row) => ({ name: row.name ?? "", purpose: row.purpose ?? "", startsOn: row.starts_on ?? "", endsOn: row.ends_on ?? "", grievanceAccess: row.grievance_access === true });
const COMMITTEE_FIELDS = { ends: "endsOn", name: "name", purpose: "purpose" };
const COMMITTEE_LABELS = { name: "access.name", purpose: "access.purpose", startsOn: "access.starts", endsOn: "access.ends", grievanceAccess: "access.committeeGrievances" };

// save_chapter_committee replaces the whole committee. An edit first
// reads the stored one (`readNow`) and sends the stored value of every field the
// person left alone, so grievance access somebody has just taken away stays off.
function CommitteeEditor({ memory, chapterId, committee, busy: running, readNow, save, cancel, onNotice, t, failure, onEdit }) {
  const { lang } = useLang();
  const failureId = useId();
  const startLabelId = useId();
  const startHelpId = useId();
  const clashId = useId();
  const hold = useStopHold();
  const read = useMemo(() => committeeValues(committee), [committee]);
  const edit = useSharedFormEdit(read, { memory, id: committee.id });
  // A menu press keeps what is typed; Cancel asks (keptSharedEdit.js).
  const kept = useKeptSharedEdit(`committee:${chapterId}:${committee.id || "new"}`, edit, ({ name }) => (name.trim() ? t("leave.quoted", { text: name.trim() }) : t("leave.committee")), { fresh: !committee.id });
  const busy = running || kept.saving;
  const label = (name) => t(COMMITTEE_LABELS[name]);
  const show = (name, value) => (name === "startsOn" || name === "endsOn" ? formatCalendarDay(value, lang) || value : value);
  const refused = COMMITTEE_FIELDS[failure?.field];
  const field = (name, other = "") => ({
    onChange: (event) => edit.enter(name, event.target.value), value: edit.values[name],
    "aria-describedby": sharedEditDescription(edit, clashId, name, refused === name ? failureId : other),
    "aria-invalid": refused === name || undefined,
  });
  return <form className="institutional-form" onKeyDown={ignoreHeldKey} onChange={onEdit} onSubmit={(event) => {
    event.preventDefault();
    if (kept.saving || hold.held()) return;
    void kept.send(() => save(async (write) => {
      let checked;
      try {
        const seen = committee.id ? await readStored(() => readNow(committee.id)) : null;
        checked = edit.check(seen ? committeeValues(seen) : edit.stored);
        await write({ id: committee.id, ...checked.values }, seen && { ...seen, ...checked.attempt });
        checked.answered();
      } catch (error) {
        if (error instanceof SharedEditStop) hold.start();
        return edit.tellIfClosed(error, lang, edit.stored.name, onNotice);
      }
      return { kept: sharedEditKeptText(lang, checked.kept, label) };
    }), (saved) => saved === true);
  }}>
    <h4>{t(committee.id ? "access.editCommittee" : "access.newCommittee")}</h4>
    <label>{t("access.name")}<input name="name" required maxLength={120} {...field("name")} /></label>
    <label>{t("access.purpose")}<textarea name="purpose" required maxLength={2000} {...field("purpose")} /></label>
    <label>
      <span id={startLabelId}>{t("access.starts")}</span>
      <input name="starts" type="date" required aria-labelledby={startLabelId} {...field("startsOn", committee.manualStart ? startHelpId : "")} />
      {committee.manualStart && <span id={startHelpId}>{t("access.committeeZoneUnavailable")}</span>}
    </label>
    <label>{t("access.ends")}<input name="ends" type="date" {...field("endsOn")} /></label>
    <label className="institutional-check"><input name="grievances" type="checkbox" checked={edit.values.grievanceAccess} onChange={(event) => edit.enter("grievanceAccess", event.target.checked)} aria-describedby={sharedEditDescription(edit, clashId, "grievanceAccess")} />{t("access.committeeGrievances")}</label>
    <SharedEditClashes className="institutional-error" edit={edit} id={clashId} label={label} show={show} />
    <div className="institutional-actions"><BusyButton pending={busy} onClick={ignoreSecondClick}>{t("access.save")}</BusyButton><BusyButton type="button" pending={busy} onClick={() => kept.leave(cancel)}>{t("access.cancel")}</BusyButton></div>
    {failure && <p role="alert" id={failureId}>{failure.text ?? t(failure.key)}</p>}
  </form>;
}

const policyValues = (policy) => ({ grievances: policy?.steward_grievances === true, breadth: policy?.steward_breadth || "chapter" });
const POLICY_LABELS = { grievances: "access.stewardGrievances", breadth: "access.breadth" };

// One save writes both steward settings, so it reads them first too.
function StewardPolicyForm({ memory, id, policy, busy, readNow, save, onNotice, t, failure }) {
  const { lang } = useLang();
  const clashId = useId();
  const hold = useStopHold();
  const read = useMemo(() => policyValues(policy), [policy]);
  const edit = useSharedFormEdit(read, { memory, id });
  const label = (name) => t(POLICY_LABELS[name]);
  const breadths = { chapter: t("access.chapterBreadth"), local: t("access.local") };
  return <form className="institutional-form" onKeyDown={ignoreHeldKey} onSubmit={(event) => {
    event.preventDefault();
    if (hold.held()) return;
    save(async (write) => {
      let checked;
      try {
        const seen = await readStored(readNow);
        checked = edit.check(policyValues(seen));
        await write(checked.values, { ...seen, ...checked.attempt });
        checked.answered();
      } catch (error) {
        if (error instanceof SharedEditStop) hold.start();
        return edit.tellIfClosed(error, lang, t("access.policy"), onNotice);
      }
      return { kept: sharedEditKeptText(lang, checked.kept, label) };
    });
  }}>
    <h4>{t("access.policy")}</h4>
    {/* Off is the default; the saved state is said in words. */}
    <label className="institutional-check"><input type="checkbox" name="grievances" checked={edit.values.grievances} onChange={(event) => edit.enter("grievances", event.target.checked)} aria-describedby={sharedEditDescription(edit, clashId, "grievances")} />{t("access.stewardGrievances")}</label>
    <p>{t("access.assignedHelp")}</p>
    <p className="chapter-access__saved-policy" data-steward-grievances={edit.stored.grievances ? "on" : "off"}>{t(edit.stored.grievances ? "access.stewardGrievancesNowOn" : "access.stewardGrievancesNowOff")}</p>
    <label>{t("access.breadth")}<select name="breadth" value={edit.values.breadth} onChange={(event) => edit.enter("breadth", event.target.value)} aria-describedby={sharedEditDescription(edit, clashId, "breadth")}><option value="chapter">{breadths.chapter}</option><option value="local">{breadths.local}</option></select></label>
    <SharedEditClashes className="institutional-error" edit={edit} id={clashId} label={label} show={(name, value) => (name === "breadth" ? breadths[value] : value)} />
    <BusyButton pending={busy} onClick={ignoreSecondClick}>{t("access.save")}</BusyButton>
    {failure}
  </form>;
}

// mode "advisor": the Advisor desk's "Roles
// in the local". It shows the member, unit and grant parts only, offers the
// roles the server lists (Steward, Grievance coordinator, Advisor), and never
// offers a change to the Advisor's own roles (selfId); the server refuses all
// of these too.
export function ChapterAccessPanel({ client, chapterId, chapterName = "", mode = "leadership", selfId = null, chapterWrite = (start) => start(), onNotice = () => {}, onSaved = () => {}, lead = null, startSteward = null }) {
  const advisor = mode === "advisor";
  // A new committee starts on its own chapter's day, the day its window is read on.
  const chapterZone = useGroupTimeZone({ chapterId });
  const chapterZoneReady = useGroupTimeZonesReady();
  const manualStart = useGroupTimeZones()?.readFailed === true;
  const { t, lang } = useLang();
  const api = useMemo(() => createChapterAccessApi(client), [client]);
  const settingsApi = useMemo(() => createUnitSettingsApi(client), [client]);
  const [pages, setPages] = useState({ members: 0, units: 0, committees: 0 });
  const [query, setQuery] = useState("");
  const [revision, setRevision] = useState(0);
  // What this page has sent for each item, for the forms opened again on it.
  const [sentHere] = useState(() => new Map());
  const [state, setState] = useState({ phase: "loading", workspace: null });
  const [busy, setBusy] = useState(false);
  // { kind: "status" | "alert", key, vars }: what was saved, or that a save
  // could not be confirmed. It outlives the reading of the list that follows.
  const [notice, setNotice] = useState(null);
  const noticeRef = useRef(null);
  // The question open over the page, and the change it asks about.
  const [asking, setAsking] = useState(null);
  // Which heading takes focus when a search or another page has been read: the
  // button pressed left the page with the old list.
  const landing = useRef(null);
  const membersHeading = useRef(null), unitsHeading = useRef(null), committeesHeading = useRef(null);
  const [failure, setFailure] = useState(null);
  const [committee, setCommittee] = useState(null);
  const [grantDraft, setGrantDraft] = useState(NO_GRANT);
  const [membershipDraft, setMembershipDraft] = useState(NO_MEMBERSHIP);
  const newCommittee = () => ({ name: "", purpose: "", starts_on: manualStart ? "" : zoneDay(new Date(), chapterZone), ends_on: "", grievance_access: false, manualStart });
  const generation = useRef(0);
  // Synchronous write lock (#8435): refuses a second activation before React
  // commits `busy`. A new chapter or page starts with its own lock set, as it
  // starts not busy.
  const busyWriteRef = useRef(new Set());
  useEffect(() => {
    const current = ++generation.current;
    busyWriteRef.current = new Set();
    setBusy(false); setCommittee(null); setFailure(null); setAsking(null);
    if (!api || !chapterId) return undefined;
    setState({ phase: "loading", workspace: null });
  // #9781: a first read that never answers ends in the panel's own
  // could-not-load line with its Try again after the shared deadline,
  // instead of "Loading access…" for as long as the page stays open.
    withLoadDeadline(() => api.load(chapterId, pages, query)).then((workspace) => {
      if (current === generation.current) setState({ phase: "ready", workspace, chapterId });
    }).catch(() => { if (current === generation.current) setState({ phase: "error", workspace: null }); });
    return () => { generation.current += 1; };
  }, [api, chapterId, pages, query, revision]);

  // Nothing chosen for one chapter carries over to another.
  useEffect(() => { setGrantDraft(NO_GRANT); setMembershipDraft(NO_MEMBERSHIP); setNotice(null); }, [api, chapterId]);
  // The list is read again after a save, which takes the pressed button off
  // the page, so focus goes to the sentence that says what happened.
  useEffect(() => { if (notice) noticeRef.current?.focus(); }, [notice]);
  // "Assign a Steward" beside the panel (a new startSteward for each
  // press) opens the form on that role, once this chapter's list is read.
  const grantForm = useRef(null);
  const startedSteward = useRef(null);
  useEffect(() => {
    if (!startSteward || startSteward === startedSteward.current || state.workspace?.chapterId !== chapterId) return;
    startedSteward.current = startSteward;
    setGrantDraft({ ...NO_GRANT, role: "steward" });
    grantForm.current?.scrollIntoView?.({ block: "center", behavior: "auto" });
    grantForm.current?.elements.namedItem("member")?.focus({ preventScroll: true });
  }, [startSteward, state.workspace, chapterId]);
  useEffect(() => {
    if (state.phase !== "ready" || !landing.current) return;
    const heading = { members: membersHeading, units: unitsHeading, committees: committeesHeading }[landing.current];
    landing.current = null;
    if (!document.activeElement || document.activeElement === document.body) heading.current?.focus();
  }, [state]);

  // A committee left half written opens again with its words, in its own chapter:
  // the panel can be given another one while it stays on the page.
  const ownCommittees = `committee:${chapterId}:`;
  const [waiting] = useKeptNames(ownCommittees);
  const reopened = useRef(null);
  useEffect(() => {
    if (!waiting || advisor || reopened.current === chapterId || state.phase !== "ready" || state.chapterId !== chapterId || !chapterZoneReady) return;
    reopened.current = chapterId;
    const id = waiting.slice(ownCommittees.length);
    const row = state.workspace.committees.find((item) => item.id === id);
    if (row || id === "new") setCommittee(row ?? newCommittee());
  // eslint-disable-next-line react-hooks/exhaustive-deps -- once, when the page and its time zone are read.
  }, [waiting, state.phase, state.chapterId, chapterId, chapterZoneReady]);

  // A committee saved after this page was left: read again, which closes its form.
  useKeptAgain(ownCommittees, ({ done }) => { if (done) setRevision((value) => value + 1); });

  const offerApproval = useApprovalOffer();
  const approvals = useApprovalsEnabled();
  // `saved` is what to say once it is saved; `approval` names the person and
  // role a second Admin can be asked about.
  // `reread`: a write stopped before it was sent shows the list as it is now.
  function run(action, operation, { saved = { key: "access.saved" }, approval = null, reread = false } = {}) {
    return runBusyWrite(busyWriteRef, "access", async () => {
      const current = generation.current;
      let awaited = true, sent = !reread;
      setBusy(true); setNotice(null); setFailure(null);
      try {
        const result = await withLoadDeadline(() => operation(() => { sent = awaited; return awaited; }));
        // The staff guide's units step counts stewards placed in units.
        announceChapterSetupChanged();
        if (current === generation.current) {
          setGrantDraft(NO_GRANT); setMembershipDraft(NO_MEMBERSHIP);
          // `kept`: a save that left a colleague's newer values in place says which.
          setNotice({ kind: "status", ...saved, kept: result?.kept });
          setRevision((value) => value + 1);
          onSaved();
        } else if (action === "committee" || action === "policy") {
          const text = [t(saved.key, saved.vars), result?.kept].filter(Boolean).join(" ");
          onNotice(chapterName ? `${chapterName}: ${text}` : text, null, result?.kept ? { stay: true } : undefined);
        }
        return true;
      } catch (error) {
        if (current !== generation.current) {
          if ((action === "committee" || action === "policy") && !sharedEditStopText(lang, error)) {
            const text = isConfirmedRefusal(error)
              ? t(chapterAccessRefusal(error, action, advisor).key)
              : t(action === "committee" ? "access.committeeUnconfirmed" : "access.unconfirmed");
            onNotice(chapterName ? `${chapterName}: ${text}` : text, null, { failure: true });
          }
          return false;
        }
        if (approval?.role === "admin" && offerApproval(error, {
          kind: "grant_chapter_admin", chapterId, targetUserId: approval.userId, targetName: nameOf(approval.userId),
        })) return false;
        // A stopped edit sent nothing: say so first, and keep what was typed.
        // A read that took all the time sent nothing either.
        const stopped = sharedEditStopText(lang, error) ?? (sent || isConfirmedRefusal(error) ? null : sharedEditStopText(lang, new SharedEditStop("unchecked")));
        if (stopped && reread) { setNotice({ kind: "alert", text: stopped }); setRevision((value) => value + 1); return false; }
        if (stopped) { setFailure({ action, text: stopped }); return false; }
        // Without an answer that proves a refusal, the change may have landed.
        // The list is read again; a committee being written stays open.
        if (!isConfirmedRefusal(error)) {
          if (action === "committee") { setFailure({ action, key: "access.committeeUnconfirmed" }); return false; }
          setNotice({ kind: "alert", key: "access.unconfirmed" });
          setRevision((value) => value + 1);
          onSaved();
          return false;
        }
        setFailure({ action, ...chapterAccessRefusal(error, action, advisor) });
        return false;
      }
      finally { awaited = false; if (current === generation.current) setBusy(false); }
    });
  }
  // The question names what the person has now, and another Admin
  // can change that while it is open. It is read again before the write; when it
  // differs, or nobody waits for the answer any more, nothing is sent.
  const ifStillHeld = (userId, role, write) => async (stillAwaited) => {
    const asked = coverageKey(heldGrant(workspace, userId, role));
    const now = await readStored(() => api.load(chapterId, pages, query));
    if (coverageKey(heldGrant(now, userId, role)) !== asked) throw new SharedEditStop("changed");
    if (!stillAwaited()) throw new SharedEditStop("unchecked");
    return write();
  };
  if (!api || !chapterId) return null;
  const workspace = state.workspace;
  const failureAt = (action) => failure?.action === action ? <p role="alert">{failure.text ?? t(failure.key)}</p> : null;
  const clearCommitteeFailure = () => setFailure((current) => current?.action === "committee" ? null : current);
  const memberNames = (scope) => workspace.members.filter((member) => scope.members?.includes(member.id)).map((member) => member.name).join(", ") || t("access.empty");
  const page = (group, value) => { landing.current = group; return setPages((current) => ({ ...current, [group]: value })); };
  const grantable = (workspace?.grantableRoles ?? []).filter((value) => !advisor || ADVISOR_ROLES.includes(value));
  const grantMembers = workspace ? workspace.members.filter((member) => !(advisor && member.id === selfId)) : [];
  const holders = holdersOf(workspace);
  // By role, then by name, so one role's holders stand together.
  const grants = !workspace ? [] : !advisor ? workspace.grants : knownGrants(workspace).sort((a, b) =>
    ADVISOR_ORDER.indexOf(a.role) - ADVISOR_ORDER.indexOf(b.role) || String(a.name || nameOf(a.userId) || "").localeCompare(String(b.name || nameOf(b.userId) || ""), lang));
  const ownGrant = (grant) => advisor && grant.userId === selfId;
  const nameOf = (userId) => workspace.members.find((member) => member.id === userId)?.name;
  // Two members can share a name, so every name carries the end of its member
  // ID, as in the Admin's staff roster.
  const reference = (userId) => t("admin.memberReference", { suffix: String(userId).split("-").at(-1).slice(-6).toUpperCase() });
  const identity = (userId, name = nameOf(userId)) => `${name || t("access.member")} (${reference(userId)})`;
  const wholeChapter = chapterName ? `${t("access.chapter")}: ${chapterName}` : t("access.chapter");
  const place = (kind, name) => `${t(kind)}: ${name}${chapterName ? ` (${chapterName})` : ""}`;
  // What a chosen value covers, in words; empty when it is not on this page.
  const coverageOf = (value) => {
    if (value === "chapter") return wholeChapter;
    const { unitId, committeeId } = accessScope(value);
    const found = unitId ? workspace.units.find((unit) => unit.id === unitId) : workspace.committees.find((item) => item.id === committeeId);
    return found ? place(unitId ? "access.unit" : "access.committee", found.name) : "";
  };
  const grantCoverage = (grant) => grant.legacyChapterCoverage ? t("access.legacyCoverage")
    : grant.unitId || grant.committeeId ? place(grant.unitId ? "access.unit" : "access.committee", grant.scopeName || "") : wholeChapter;
  const chooseFirst = (missing) => missing.length ? t("access.chooseFirst", { fields: missing.map((key) => t(key)).join(", ") }) : null;
  // A choice that left the page (another page, a search) is no choice.
  const chosen = workspace && {
    member: grantMembers.some((member) => member.id === grantDraft.member) ? grantDraft.member : "",
    role: grantable.includes(grantDraft.role) ? grantDraft.role : "",
  };
  const fixedScope = WHOLE_CHAPTER_ROLES.includes(chosen?.role);
  const chosenScope = fixedScope ? "chapter"
    : chosen && coverageOf(grantDraft.scope) && (chosen.role !== "steward" || accessScope(grantDraft.scope).unitId) ? grantDraft.scope : "";
  const grantMissing = !workspace ? null : !grantMembers.length ? t("access.noMembersToGive") : !grantable.length ? t("access.noRolesToGive")
    : chosen.member && chosen.role === "steward" && !chosenScope ? t("access.unitRequired")
    : chooseFirst([!chosen.member && "access.member", !chosen.role && "access.role", !chosenScope && "access.scope"].filter(Boolean));
  const joining = workspace && {
    member: workspace.members.some((member) => member.id === membershipDraft.member) ? membershipDraft.member : "",
    scope: membershipDraft.scope !== "chapter" && coverageOf(membershipDraft.scope) ? membershipDraft.scope : "",
    action: membershipDraft.action,
  };
  const membershipMissing = !workspace ? null : !workspace.members.length ? t("access.noMembersToChange")
    : chooseFirst([!joining.member && "access.member", !joining.scope && "access.scope", !joining.action && "access.membership"].filter(Boolean));
  // Every change to what somebody may do is asked about by name first. The end
  // of the member ID stands once, under "Who is affected".
  function askGrant(action, userId, person, value, scope) {
    const name = identity(userId, person);
    const vars = { name, role: t(`access.role.${value}`), scope: coverageOf(scope) };
    const held = heldGrant(workspace, userId, value);
    // Somebody who is a Steward already is given a unit, not the role.
    const unit = held && value === "steward" && workspace.units.find((item) => item.id === accessScope(scope).unitId);
    const asked = { ...vars, name: person || t("access.member"), unit: unit?.name };
    setNotice(null); setFailure(null);
    setAsking({
      title: t(unit ? "access.askAssign" : "access.askGrant", asked), affected: name, confirmLabel: t(unit ? "access.assignUnit" : "access.grant"),
      effects: [t("access.askCovers", vars), held && grantCoverage(held) !== vars.scope && t("access.askReplaces", { scope: grantCoverage(held) }),
        held?.legacyChapterCoverage && t("access.askLegacy"), value === "admin" && approvals && t("access.askApproval")].filter(Boolean),
      go: () => run(action, ifStillHeld(userId, value, () => api.setRole(chapterId, userId, value, accessScope(scope), true)),
        { saved: { key: "access.savedGrant", vars }, approval: { userId, role: value }, reread: true }),
    });
  }
  function askRevoke(grant, person) {
    const name = identity(grant.userId, person);
    const vars = { name, role: t(`access.role.${grant.role}`), scope: grantCoverage(grant) };
    setNotice(null); setFailure(null);
    setAsking({
      title: t("access.askRevoke", { ...vars, name: person || t("access.member") }), affected: name, confirmLabel: t("access.revoke"), destructive: true,
      effects: [t("access.askLoses", vars), grant.legacyChapterCoverage && t("access.askLegacy")].filter(Boolean),
      go: () => run(`revoke:${grant.userId}:${grant.role}`, ifStillHeld(grant.userId, grant.role, () => api.setRole(chapterId, grant.userId, grant.role, {}, false)),
        { saved: { key: "access.savedRevoke", vars }, reread: true }),
    });
  }
  function askMembership() {
    const adding = joining.action === "add";
    const vars = { name: identity(joining.member), scope: coverageOf(joining.scope) };
    setNotice(null); setFailure(null);
    setAsking({
      title: t(adding ? "access.askAdd" : "access.askTakeOut", { ...vars, name: nameOf(joining.member) || t("access.member") }), affected: vars.name,
      confirmLabel: t(adding ? "access.addMember" : "access.removeMember"), destructive: !adding,
      go: () => run("membership", () => api.setMember(chapterId, joining.member, accessScope(joining.scope), adding),
        { saved: { key: adding ? "access.savedAdd" : "access.savedTakeOut", vars } }),
    });
  }
  // The question sits beside the panel, not in it: the panel's own button look
  // would take the confirm button's.
  // The Advisor's page has the look of the Advisor's Invite people page; the
  // same parts in the Organize hub keep the hub's.
  const look = advisor
    ? { root: "message-section advisor-roles", form: `${PLANE_CARD_CLASS} xus-form`, fields: "xus-formgrid", field: "xus-field", input: "xus-input", button: "xus-btn", go: "xus-btn xus-btn--go", list: `${PLANE_CARD_CLASS} advisor-roles__rows`, Title: "h2" }
    : { root: "institutional-section chapter-access", form: "institutional-form", Title: "h4" };
  const Fields = advisor ? "div" : Fragment;
  const fieldsProps = advisor ? { className: look.fields } : {};
  return <><section className={look.root} aria-label={t(advisor ? "advisor.rolesTitle" : "access.title")}>
    {/* The Advisor desk's section heading ("Roles in the local") names it there. */}
    {advisor ? <p className="xus-note">{t("access.advisorHelp")}</p> : <h3>{t("access.title")}</h3>}
    {lead?.(busy)}
    {notice && <p ref={noticeRef} tabIndex={-1} role={notice.kind}>{notice.text ?? t(notice.key, notice.vars)}{notice.kept && ` ${notice.kept}`}</p>}
    {state.phase === "loading" && <p role="status">{t("access.loading")}</p>}
    {state.phase === "error" && <div role="alert"><p>{t("access.error")}</p><button type="button" className={look.button} onClick={() => setRevision((value) => value + 1)}>{t("access.retry")}</button></div>}
    {workspace && <>
      {!advisor && <>
      <StewardPolicyForm key={`policy:${workspace.policy.steward_grievances === true}:${workspace.policy.steward_breadth}`} policy={workspace.policy} memory={sentHere} id={`policy:${chapterId}`} busy={busy} onNotice={onNotice} t={t} failure={failureAt("policy")}
        readNow={async () => (await api.load(chapterId, FIRST_PAGES, "")).policy}
        save={(operation) => void run("policy", () => chapterWrite(() => operation((fields, seen) => api.setPolicy(chapterId, fields.grievances, fields.breadth, seen))))} />
      <ChapterCaseReaders client={client} chapterId={chapterId} revision={revision} />
      <CaseRowTopicChapterControl api={api} chapterId={chapterId} />
      <UnitSettingsPanel api={settingsApi} chapterId={chapterId} />
      <h4>{t("access.capabilities")}</h4>
      {workspace.roles.map((item) => {
        const enabled = workspace.settings.find((setting) => setting.role === item.role && setting.capability === item.capability)?.enabled ?? true;
        const action = `capability:${item.role}:${item.capability}`;
        return <Fragment key={action}>
          <label className="institutional-check"><BusyInput type="checkbox" checked={enabled} pending={busy} onChange={(event) => void run(action, () => api.setCapability(chapterId, item.role, item.capability, event.target.checked))} />{t(`access.role.${item.role}`)} · {t(`access.cap.${item.capability}`)}</label>
          {failureAt(action)}
        </Fragment>;
      })}
      </>}
      <look.Title ref={membersHeading} tabIndex={-1}>{t("access.members")}</look.Title>
      <form className={look.form} onSubmit={(event) => { event.preventDefault(); setQuery(new FormData(event.currentTarget).get("query")); page("members", 0); }}>
        <label className={look.field}>{t("access.search")}<input className={look.input} name="query" maxLength={120} defaultValue={query} /></label>
        <Actions look={advisor}><BusyButton className={look.button} pending={busy}>{t("access.search")}</BusyButton></Actions>
      </form>
      {!workspace.members.length && <p className={advisor ? "xus-note" : undefined}>{t("access.empty")}</p>}
      <form ref={grantForm} className={look.form} onSubmit={(event) => {
        event.preventDefault();
        if (!grantMissing) askGrant("grant", chosen.member, nameOf(chosen.member), chosen.role, chosenScope);
      }}>
        <Fields {...fieldsProps}>
        <label className={look.field}>{t("access.member")}<BusySelect className={look.input} name="member" required pending={busy} value={chosen.member} onChange={(event) => { const member = event.target.value; setGrantDraft((draft) => ({ ...draft, member })); }}>
          <option value="">{t("access.chooseMember")}</option>
          {grantMembers.map((member) => <option key={member.id} value={member.id}>{identity(member.id, member.name)}</option>)}
        </BusySelect></label>
        <label className={look.field}>{t("access.role")}<BusySelect className={look.input} name="role" required pending={busy} value={chosen.role} onChange={(event) => { const role = event.target.value; setGrantDraft((draft) => ({ ...draft, role, scope: "" })); }}>
          <option value="">{t("access.chooseRole")}</option>
          {grantable.map((value) => <option key={value} value={value}>{t(`access.role.${value}`)}</option>)}
        </BusySelect></label>
        <label className={look.field}>{t("access.scope")}<BusySelect className={look.input} name="scope" required pending={busy} disabled={fixedScope} value={chosenScope} onChange={(event) => { const scope = event.target.value; setGrantDraft((draft) => ({ ...draft, scope })); }}>
          <ScopeOptions workspace={workspace} t={t} unitsOnly={chosen.role === "steward"} />
        </BusySelect></label>
        </Fields>
        <Actions look={advisor}><BusyButton className={look.go} pending={busy} disabled={Boolean(grantMissing)} disabledReason={grantMissing}>{t("access.grant")}</BusyButton></Actions>
        {failureAt("grant")}
      </form>
      {/* Without `holders` the read lists only role holders among the members on
          this page (and the organization's Stewards), so the page says so. */}
      {advisor && (holders ? <><h2>{t("access.rolesInChapter")}</h2>
        <p className="xus-note">{t(!holders.rows.length ? "access.rolesInChapterNone" : holders.count > holders.rows.length ? "access.rolesInChapterFirst" : "access.rolesInChapterHelp", { shown: holders.rows.length, count: holders.count })}</p></>
        : <><h2>{t("access.rolesOnPage")}</h2>
          <p className="xus-note">{t(workspace.grants.length ? "access.rolesOnPageHelp" : "access.rolesOnPageNone")}</p></>)}
      {(!advisor || grants.length > 0) && <ul className={look.list}>{grants.map((grant) => {
        const person = grant.name || nameOf(grant.userId);
        const name = identity(grant.userId, person);
        const role = t(`access.role.${grant.role}`);
        const scope = grant.legacyChapterCoverage ? t("access.legacyCoverage") : <>{t(grant.unitId ? "access.unit" : grant.committeeId ? "access.committee" : "access.chapter")}{grant.scopeName && `: ${grant.scopeName}`}</>;
        const removal = !grant.organizationGrantBacked && grantable.includes(grant.role) && !ownGrant(grant) && <>
          <BusyButton type="button" className={look.button} pending={busy} aria-label={t("access.revokeFor", { role, name })}
            onClick={() => askRevoke(grant, person)}>{t("access.revoke")}</BusyButton>
          {failureAt(`revoke:${grant.userId}:${grant.role}`)}
        </>;
        const unitChoice = grant.role === "steward" && !ownGrant(grant) && (!advisor || grantable.includes("steward")) && <StewardUnitChoice
          key={`${grant.unitId}:${grant.legacyChapterCoverage === true}`}
          name={name} units={workspace.units} busy={busy} t={t} look={look} advisor={advisor}
          failure={failureAt(`assign:${grant.userId}`)}
          save={(unitId) => askGrant(`assign:${grant.userId}`, grant.userId, person, "steward", `unit:${unitId}`)}
        />;
        return advisor ? <li key={`${grant.userId}:${grant.role}`} className="xus-row">
          <div className="xus-rowmain"><strong className="xus-name">{name}</strong><small className="xus-meta">{role} · {scope}</small></div>
          {removal && <span className="xus-rowact">{removal}</span>}
          {unitChoice}
        </li> : <li key={`${grant.userId}:${grant.role}`}>
          {name} · {role} · {scope}
          {removal}
          {unitChoice}
        </li>;
      })}</ul>}
      <Pager label={t("access.members")} page={pages.members} more={workspace.hasMoreMembers} change={(value) => page("members", value)} busy={busy} t={t} advisor={advisor} />
      {!advisor && <>
      <h4>{t("access.membership")}</h4>
      <form className="institutional-form" onSubmit={(event) => { event.preventDefault(); if (!membershipMissing) askMembership(); }}>
        <label>{t("access.member")}<BusySelect name="member" required pending={busy} value={joining.member} onChange={(event) => { const member = event.target.value; setMembershipDraft((draft) => ({ ...draft, member })); }}>
          <option value="">{t("access.chooseMember")}</option>
          {workspace.members.map((member) => <option key={member.id} value={member.id}>{identity(member.id, member.name)}</option>)}
        </BusySelect></label>
        <label>{t("access.scope")}<BusySelect name="scope" required pending={busy} value={joining.scope} onChange={(event) => { const scope = event.target.value; setMembershipDraft((draft) => ({ ...draft, scope })); }}><ScopeOptions workspace={workspace} t={t} chapter={false} /></BusySelect></label>
        <label>{t("access.membership")}<BusySelect name="action" required pending={busy} value={joining.action} onChange={(event) => { const action = event.target.value; setMembershipDraft((draft) => ({ ...draft, action })); }}>
          <option value="">{t("access.chooseAction")}</option>
          <option value="add">{t("access.addMember")}</option><option value="remove">{t("access.removeMember")}</option>
        </BusySelect></label>
        <BusyButton pending={busy} disabled={Boolean(membershipMissing)} disabledReason={membershipMissing}>{t("access.save")}</BusyButton>
        {failureAt("membership")}
      </form>
      </>}
      <look.Title ref={unitsHeading} tabIndex={-1}>{t("access.units")}</look.Title>
      {advisor
        ? workspace.units.length > 0 && <ul className={look.list}>{workspace.units.map((unit) => <li key={unit.id} className="xus-row"><div className="xus-rowmain">
          <strong className="xus-name">{unit.name}</strong><small className="xus-meta">{t("access.membersThisPage")}: {memberNames(unit)}</small></div></li>)}</ul>
        : <ul>{workspace.units.map((unit) => <li key={unit.id}>{unit.name}<span>{t("access.membersThisPage")}: {memberNames(unit)}</span></li>)}</ul>}
      <Pager label={t("access.units")} page={pages.units} more={workspace.hasMoreUnits} change={(value) => page("units", value)} busy={busy} t={t} advisor={advisor} />
      {!advisor && <>
      <h4 ref={committeesHeading} tabIndex={-1}>{t("access.committees")}</h4>
      <BusyButton type="button" pending={busy} disabled={!chapterZoneReady} disabledReason={t("access.committeeZoneLoading")} onClick={() => {
        clearCommitteeFailure();
        setCommittee(newCommittee());
      }}>{t("access.newCommittee")}</BusyButton>
      <ul>{workspace.committees.map((item) => <li key={item.id}>{item.name} · {item.purpose}<span>{t("access.membersThisPage")}: {memberNames(item)}</span><BusyButton type="button" pending={busy} onClick={() => { clearCommitteeFailure(); setCommittee(item); }}>{t("access.editCommittee")}</BusyButton></li>)}</ul>
      <Pager label={t("access.committees")} page={pages.committees} more={workspace.hasMoreCommittees} change={(value) => page("committees", value)} busy={busy} t={t} />
      {/* Never over the list of the chapter before: a form drawn for one moment would lose the words it brought back. */}
      {committee && state.chapterId === chapterId && <CommitteeEditor key={`${chapterId}:${committee.id || "new"}`} chapterId={chapterId} committee={committee} memory={sentHere} busy={busy} onNotice={onNotice} t={t}
        failure={failure?.action === "committee" ? failure : null} onEdit={clearCommitteeFailure} cancel={() => setCommittee(null)}
        readNow={(id) => readCommittee(api, chapterId, id, pages.committees)}
        save={(operation) => run("committee", () => chapterWrite(() => operation((fields, seen) => api.saveCommittee(chapterId, fields, seen))))} />}
      </>}
    </>}
  </section>
  {asking && <ConfirmActionDialog title={asking.title} effects={asking.effects} affected={asking.affected}
    confirmLabel={asking.confirmLabel} destructive={asking.destructive}
    onClose={() => setAsking(null)} onConfirm={() => { setAsking(null); void asking.go(); }} />}
  </>;
}
