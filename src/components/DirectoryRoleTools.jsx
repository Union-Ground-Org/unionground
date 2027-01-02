import { useContext, useEffect, useId, useRef, useState } from "react";
import { ApprovalContext, ApprovalStatus, askForApproval, useApprovalsEnabled } from "../features/adminApprovals/ApprovalProvider.jsx";
import { useLang } from "../lib/LanguageContext.jsx";
import { runBusyWrite } from "../lib/busyWrite.js";
import { returnFocusAfterModal } from "../lib/useTransitionPresence.js";
import { ROLE_LABEL_KEYS } from "../lib/staffPlaneStyles.js";
import { CHAPTER_OFFICE_ROLES } from "../lib/chapterOfficeRoles.js";
import { Button } from "./Button.jsx";
import { Dialog } from "./Dialog.jsx";
import { ConfirmActionDialog } from "./ConfirmActionDialog.jsx";
import { OffboardingPlan, successorPlan } from "./OffboardingPlan.jsx";
import "./directoryRoles.css";
import SpokenMessage from "./SpokenMessage.jsx";

const LIMIT = 50;
const ORGANIZATION = "organization:all";
const reasons = new Map([
  ["needs a second Admin's approval", "admin.batch.approval"],
  ["already so", "admin.batch.already"],
  ["active organization membership required", "admin.batch.inactive"],
  ["active chapter membership required", "admin.batch.chapterMember"],
  ["second factor required", "admin.batch.access"],
  ["organization admin required", "admin.batch.access"],
  ["unknown role", "admin.batch.unknown"],
  ["steward access requires a chapter and unit", "admin.batch.unit"],
  ["remove steward access in its chapter", "admin.batch.unit"],
  ["a group assignment rests on this role; remove it in organization groups first", "admin.batch.groupAssignment"],
  ["a regional rep requires a region, not a chapter", "admin.batch.region"],
  ["another active member required", "admin.batch.other"],
  ["organization role management required", "admin.batch.access"],
  ["an admin cannot remove the active admin role from this session", "admin.batch.own"],
  ["cannot remove the last organization admin", "admin.batch.lastOrg"],
  ["Shared demo regions are practice only.", "rpcError.sharedDemoPracticeOnly"],
  ["cannot remove the last chapter admin", "admin.batch.lastChapter"],
  ["you cannot offboard yourself", "admin.exit.self"],
  ["offboarding is not available while the learning period runs", "admin.exit.learning"],
  ["steward is outside case scope or lacks role", "admin.exit.invalidSteward"],
  ["coordinator is outside case scope or lacks role", "admin.exit.invalidCoordinator"],
  ["assignee must be a member of the task's chapter", "admin.exit.invalidTask"],
  ["steward does not cover this member", "admin.exit.invalidCoverage"],
]);

function failureKey(error, writing) {
  if (["PGRST202", "42883"].includes(error.code)) return "admin.batch.unavailable";
  const message = error.message?.replace(/^[a-z_]+: /, "");
  return reasons.get(message) ?? (error.code === "42501" ? "admin.batch.access"
    : writing ? "admin.batch.unconfirmed" : "admin.batch.readFailed");
}

function identity(person, t) {
  return [person.fullName, person.chapterName, t("admin.memberReference", { suffix: person.userId.slice(-6).toUpperCase() })].filter(Boolean).join(" · ");
}

export function DirectoryRoleTools({ enabled, children, ...props }) {
  return enabled ? <RoleTools {...props}>{children}</RoleTools> : children(null);
}

function RoleTools({ children, selfUserId, ...props }) {
  const { t } = useLang();
  const [selection, setSelection] = useState(null);
  const [review, setReview] = useState(null);
  const opener = useRef(null);
  const changeRoles = useRef(null);
  // Loading, confirmation and receipt each mount their own dialog. Only
  // the directory knows which button opened the whole sequence.
  useEffect(() => {
    if (review || !opener.current) return;
    returnFocusAfterModal(opener.current.isConnected ? opener.current : changeRoles.current);
    opener.current = null;
  }, [review]);
  const [action, setAction] = useState("add");
  const [role, setRole] = useState("");
  // "" is no place chosen yet, so nothing reaches every chapter because nobody
  // touched the choice. ORGANIZATION is the whole organization.
  const [place, setPlace] = useState("");
  const chapterId = place === ORGANIZATION ? "" : place;
  const roles = ["coordinator", "advisor", "admin", "vp"];
  // Steward is never changed in bulk. Removing an organization grant deletes
  // unit assignments in every chapter, and removing a chapter grant deletes
  // its unit scope or legacy whole-chapter coverage; neither shows in this
  // preview. A named chapter unit can be assigned again, but the old
  // all-unit coverage cannot be restored.
  const stewardNote = useId();
  if (chapterId) roles.push(...CHAPTER_OFFICE_ROLES.filter(item => item !== "roster" || props.rosterOffice));
  const validRole = Boolean(place) && roles.includes(role);
  const hint = !selection?.length ? "admin.batch.pick" : !place ? "admin.batch.place" : !validRole ? "admin.batch.choose" : null;
  const count = t("admin.batch.count", { count: selection?.length || 0, limit: LIMIT });
  function preview(event) {
    if (hint) return;
    opener.current = event.currentTarget;
    setReview({ people: selection, changes: selection.map(({ userId, override }) => ({
      userId, role, scope: chapterId ? "chapter" : "organization", chapterId: chapterId || null,
      action: role === "admin" && override ? override : action,
    })) });
  }
  return <>
    <div className="xus-cardbody directory-roles">
      {!selection ? <Button ref={changeRoles} variant="secondary" onClick={() => { setSelection([]); setPlace(""); setRole(""); }}>{t("admin.batch.start")}</Button> : <>
        <SpokenMessage as="strong">{count}</SpokenMessage>
        <div className="xus-formgrid">
          <label className="xus-field">{t("admin.batch.scope")}
            <select className="xus-input" value={place} onChange={e => { setPlace(e.target.value); setRole(""); }}>
              <option value="">{t("admin.batch.choosePlace")}</option>
              <option value={ORGANIZATION}>{t("admin.batch.organization")}</option>
              {props.chapters.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </label>
          <label className="xus-field">{t("admin.batch.action")}
            <select className="xus-input" value={action} onChange={e => {
              setAction(e.target.value);
              setSelection(selection.map(person => ({ ...person, override: null })));
              setRole("");
            }}>
              <option value="add">{t("admin.batch.add")}</option>
              <option value="remove">{t("admin.batch.remove")}</option>
            </select>
          </label>
          {place && <label className="xus-field">{t("admin.batch.role")}
            <select className="xus-input" aria-describedby={action === "remove" ? stewardNote : undefined} value={validRole ? role : ""} onChange={e => { setRole(e.target.value); setSelection(selection.map(person => ({ ...person, override: null }))); }}>
              <option value="">{t("admin.batch.choose")}</option>
              {roles.map(item => <option key={item} value={item}>{t(ROLE_LABEL_KEYS[item])}</option>)}
            </select>
          </label>}
        </div>
        {place === ORGANIZATION && <p className="xus-note">{t("admin.batch.regionalHelp", { page: t("regional.delegation") })}</p>}
        <p id={stewardNote} className="xus-note" aria-live="polite">{action === "remove" ? t("admin.batch.stewardHelp") : null}</p>
        {selection.map(person => <div className="directory-roles__line" key={person.userId}>
          <span>{identity(person, t)}</span>
          {role === "admin" && <select className="xus-input" aria-label={t("admin.batch.actionFor", { name: identity(person, t) })}
            value={person.override || action} onChange={e => setSelection(selection.map(p => p === person ? { ...p, override: e.target.value } : p))}>
            <option value="add">{t("admin.batch.add")}</option>
            <option value="remove">{t("admin.batch.remove")}</option>
          </select>}
          <Button variant="text" aria-label={t("admin.batch.unselectFor", { name: identity(person, t) })} onClick={() => setSelection(selection.filter(p => p !== person))}>{t("admin.batch.unselect")}</Button>
        </div>)}
        <div className="directory-roles__line">
          <Button disabled={Boolean(hint)} disabledReason={hint && t(hint)} onClick={preview}>{t("admin.batch.preview")}</Button>
          <Button variant="text" onClick={() => { setSelection(null); setAction("add"); }}>{t("admin.cancel")}</Button>
        </div>
      </>}
    </div>
    {children(person => {
      const selected = selection?.some(p => p.userId === person.userId);
      const name = identity(person, t);
      if (!selection) return <div><Button variant="destructive" size="small" aria-label={t("admin.exit.for", { name })}
        disabled={selfUserId === person.userId} disabledReason={t("admin.exit.self")}
        onClick={event => { opener.current = event.currentTarget; setReview({ person }); }}>{t("admin.exit.start")}</Button></div>;
      return <label className="directory-roles__check">
        <input type="checkbox" aria-label={t("admin.batch.select", { name })} checked={selected}
          disabled={!selected && selection.length >= LIMIT} onChange={() => setSelection(current =>
            selected ? current.filter(p => p.userId !== person.userId) : current.length < LIMIT ? [...current, person] : current)} />
        {selected ? t("admin.batch.selected") : selection.length >= LIMIT ? count : t("admin.batch.selectPerson")}
      </label>;
    })}
    {review && <Review {...props} {...review} onClose={done => {
      setReview(null);
      if (done && review.changes) setSelection(null);
    }} />}
  </>;
}

// An offboarding clears a role on a case that nobody else covers. The
// server counts every such case and names only the ones this Admin can open.
function CasesLeft({ count = 0, cases = [], chapter }) {
  const { t } = useLang();
  if (!count) return null;
  return <>
    {cases.length > 0 && <ul>{cases.map(item => <li key={item.caseId}>
      {t("admin.exit.case", { reference: item.reference || item.caseId })} · {chapter(item.chapterId)}
    </li>)}</ul>}
    {cases.length < count && <p>{t("admin.exit.leftHidden")}</p>}
  </>;
}

function Review({ person, changes, people, api, organizationId, chapters, onClose, reload, candidates }) {
  const { t } = useLang();
  const service = api.directoryRoles;
  const [batch, setBatch] = useState(changes);
  const [applied, setApplied] = useState(false);
  const [preview, setPreview] = useState(null);
  const [result, setResult] = useState(null);
  const [choices, setChoices] = useState({});
  const [error, setError] = useState(null);
  const [revision, setRevision] = useState(0);
  const [stale, setStale] = useState(false);
  const [pending, setPending] = useState(false);
  const lock = useRef(new Set());
  const approvals = useContext(ApprovalContext);
  const enabled = useApprovalsEnabled();
  const [attempts, setAttempts] = useState(new Map());
  const chapter = id => chapters.find(c => c.id === id)?.name || id;
  const title = person ? t("admin.exit.for", { name: person.fullName }) : t("admin.batch.start");
  function close() {
    if (pending) return;
    onClose(applied);
    // A failed desk refresh can remove the directory entirely. Keep the
    // receipt and every retry available until the Admin dismisses them.
    if (applied) reload?.();
  }
  useEffect(() => {
    let active = true;
    async function read() {
      try {
        const data = person ? await service.previewOffboarding(person.userId) : await service.previewRoles(batch);
        if (!active) return;
        if (organizationId && organizationId !== data.organizationId) {
          setError({ key: "admin.batch.context" });
          return;
        }
        if (!data.fingerprint || (person ? data.userId !== person.userId ||
          !["blocked", "cases", "tasks", "coverage", "staleCases", "staleCoverage", "organizationRoles",
            "chapterRoles", "stewardUnits", "regions", "budgetOffices", "caseAccess", "leadershipClaims",
            "invitations", "handoffs"].every(key => Array.isArray(data[key]))
          : !Array.isArray(data.rows) || data.rows.length !== batch.length)) throw new Error("Invalid preview");
        setPreview(data);
      } catch (failure) {
        if (active) setError({ key: failureKey(failure, false) });
      }
    }
    void read();
    return () => { active = false; };
  }, [service, person, batch, revision, organizationId]);

  function refresh(next, changed = false) {
    setStale(changed);
    setPreview(null);
    setError(null);
    setResult(null);
    setBatch(next);
    setRevision(n => n + 1);
  }

  function write() {
    return runBusyWrite(lock, "directory", async () => {
      setPending(true);
      setError(null);
      try {
        const outcome = person
          ? await service.offboard(person.userId, successorPlan(preview, choices), preview.fingerprint)
          : await service.applyRoles(batch, preview.fingerprint);
        if (person ? !outcome.offboarded : !Array.isArray(outcome.results)) throw new Error("Invalid result");
        setResult(outcome);
        setApplied(true);
        setStale(false);
      } catch (failure) {
        if (["offboarding:preview_again", "bulk_role_change:preview_again"].includes(failure.details)) {
          refresh(batch, true);
        } else {
          setError({ key: failureKey(failure, true), detail: failure.details });
        }
      } finally {
        setPending(false);
      }
    });
  }

  const message = <>
    {stale && <SpokenMessage>{t("admin.batch.stale")}</SpokenMessage>}
    {error && <SpokenMessage urgent={error.key !== "admin.batch.unavailable"}>{t(error.key)}</SpokenMessage>}
  </>;
  if (!preview || error?.key === "admin.batch.unavailable") return (
    <Dialog title={title} onClose={close} wide>
      {message}
      {!error ? <p role="status">{t("admin.batch.loading")}</p>
        : error.key === "admin.batch.readFailed" && <Button onClick={() => refresh(batch, stale)}>{t("app.tryAgain")}</Button>}
    </Dialog>
  );
  const shared = { title, onClose: close, onConfirm: write, busy: pending, closePending: pending };
  if (person) {
    const fullName = preview.fullName || person.fullName;
    const affected = identity({ ...person, fullName }, t);
    if (result) return <Dialog title={affected} onClose={close}>
      <div>
        {/* One line for both facts: Orca may say only one of two lines that arrive together. */}
        <SpokenMessage>{t("admin.exit.done", { name: fullName })}{result.counts?.casesWithoutAnyone > 0 && <><br />{t("admin.exit.left", { count: result.counts.casesWithoutAnyone })}</>}</SpokenMessage>
        <CasesLeft count={result.counts?.casesWithoutAnyone} cases={result.casesWithoutAnyone} chapter={chapter} />
      </div>
    </Dialog>;
    const blocked = preview.blocked.length > 0;
    const ready = successorPlan(preview, choices);
    return <ConfirmActionDialog {...shared} destructive affected={affected}
      title={t("admin.exit.question", { name: fullName })}
      effects={[t("admin.exit.effects"), t("admin.exit.sessions", { count: preview.sessions })]}
      undo={t("admin.exit.undo")} confirmLabel={t("admin.exit.confirm")}
      confirmDisabled={blocked || !ready} confirmHint={t(blocked ? "admin.exit.blocked" : "admin.exit.required")}>
      {message}
      <OffboardingPlan preview={preview} chapter={chapter} choices={choices} setChoices={setChoices}
        pending={pending} detail={error?.detail} loadDirectory={api.loadMemberDirectory} candidates={candidates} />
    </ConfirmActionDialog>;
  }

  const names = new Map(people.map(p => [p.userId, identity(p, t)]));
  // The review owns the keys across preview, receipt and retry. A batch
  // has one role and scope, but each person can have a different action.
  function approvalFor(row, name, status) {
    if (!enabled || status !== "admin.batch.approval" || row.status !== "refused"
      || row.role !== "admin" || row.action !== "add" || approvals.userId !== preview.actorId
      || approvals.member.organizationId !== preview.organizationId) return null;
    const change = batch.find(item => item.userId === row.userId);
    if (!change || change.action !== row.action || change.role !== row.role
      || change.scope !== row.scope || change.chapterId !== (row.chapterId ?? null)) return null;
    const { userId, chapterId } = change;
    const attemptId = approvals.generation + ":" + userId;
    const attempt = attempts.get(attemptId);
    const { listed, failure } = attempt ?? {};
    if (listed) return <SpokenMessage as="span"><ApprovalStatus listed={listed} /></SpokenMessage>;
    function ask() {
      return runBusyWrite(lock, "directory", async () => {
        if (!approvals.isCurrent(approvals.generation)) return;
        setPending(true);
        try {
          const request = { kind: chapterId ? "grant_chapter_admin" : "grant_organization_admin", targetUserId: userId, chapterId };
          const next = await askForApproval(approvals, request, attempt ?? { key: crypto.randomUUID() });
          if (next && approvals.isCurrent(approvals.generation)) setAttempts(previous => new Map(previous).set(attemptId, next));
        } finally { setPending(false); }
      });
    }
    const label = t(failure ? "app.tryAgain" : "admin.approval.ask");
    return <>
      {failure && <span role="alert">{t(`admin.approval.${failure.replaceAll("-", "_")}`)}</span>}
      {(!failure || failure === "askFailed" || failure === "listFailed") &&
        <Button variant="secondary" pending={pending} aria-label={label + ": " + name} onClick={ask}>{label}</Button>}
    </>;
  }
  const outcomes = new Map(result?.results.map(item => [item.userId, item]));
  const retry = batch.filter(item => outcomes.get(item.userId)?.retry);
  const changing = preview.rows.filter(row => row.status === "change");
  const summary = t("admin.batch.summary", {
    role: t(ROLE_LABEL_KEYS[batch[0].role]),
    scope: batch[0].chapterId ? chapter(batch[0].chapterId) : t("admin.batch.organization"),
  });
  const rows = <div className="directory-roles">
    {message}
    {preview.rows.map(row => {
      const outcome = outcomes.get(row.userId);
      const reason = outcome ? outcome.reason : row.reason;
      const name = names.get(row.userId);
      const status = outcome?.changed ? "admin.batch.changed" : reason ? reasons.get(reason) || "admin.batch.refused"
        : row.action === "add" ? "admin.batch.willAdd" : "admin.batch.willRemove";
      return <div className="directory-roles__item" key={row.userId}>
        <strong>{name}</strong>
        <span>{t(row.action === "add" ? "admin.batch.add" : "admin.batch.remove")} · {t(status)}</span>
        {approvalFor(row, name, status)}
      </div>;
    })}
  </div>;
  if (result) return <Dialog title={t("admin.batch.results")} onClose={close} closePending={pending} wide>
    <SpokenMessage>{summary}</SpokenMessage>
    {rows}
    {retry.length > 0 && <Button pending={pending} onClick={() => refresh(retry)}>{t("admin.batch.retry")}</Button>}
  </Dialog>;
  return <ConfirmActionDialog {...shared} effects={[summary, t("admin.batch.effect")]}
    affected={changing.map(row => names.get(row.userId)).join("; ")}
    destructive={changing.some(row => row.action === "remove")} confirmLabel={t("admin.batch.apply")}
    confirmDisabled={!changing.length} confirmHint={t("admin.batch.none")}>
    {rows}
  </ConfirmActionDialog>;
}
