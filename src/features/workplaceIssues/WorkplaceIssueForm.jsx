import { useId, useRef, useState } from "react";
import { BusyButton, BusyInput, BusySelect, BusyTextarea } from "../../components/BusyControls.jsx";
import { Field } from "../../components/Field.jsx";
import { runBusyWrite } from "../../lib/busyWrite.js";
import { countKey } from "../../lib/i18n.js";
import { formatCount } from "../../lib/formatCount.js";
import { useKeptForm } from "../../lib/keptDrafts.jsx";
import { useLang } from "../../lib/LanguageContext.jsx";
import { addDays } from "../../lib/zoneTime.js";
import { labelCaseMemberCandidates } from "../../lib/caseMemberLabel.js";
import {
  WORKPLACE_ISSUE_DESCRIPTION_MAX, WORKPLACE_ISSUE_MEMBERS_MAX, WORKPLACE_ISSUE_OLDEST_DAYS, WORKPLACE_ISSUE_TITLE_MAX,
  WORKPLACE_ISSUE_WORKSITE_OTHER_MAX, requestFor, workplaceIssueWriteRefusalKey,
} from "./api.js";
import { TooLong, tooLongLine } from "./TooLong.jsx";
import "../../lib/i18n/features/caseIntakeStrings.js";
import "../../lib/i18n/features/workplaceIssueRefusalsStrings.js";
import "../../lib/i18n/features/workplaceIssuesStrings.js";

// Log or edit a workplace issue. Every required field says
// beside it why it is needed (visible-control honesty (b)); the limits are the
// database's own. A refused save names its cause and keeps every field with
// Try again. A save whose answer was lost keeps the fields locked: a new issue
// is checked by sending the same request again with the same key, which the
// server answers with the issue it already made and never logs twice; an
// edit is checked by reading the issue again.

const OTHER = "__other__";
const FIELD_ERRORS = new Map([
  ["workplaceIssues.form.titleInvalid", "title"],
  ["workplaceIssues.form.descriptionInvalid", "description"],
  ["workplaceIssues.form.worksiteInvalid", "worksite"],
  ["workplaceIssues.form.raisedOnInvalid", "raisedOn"],
  ["workplaceIssues.form.membersLimit", "members"],
  ["workplaceIssues.form.memberOutsideChapter", "members"],
]);

function startValues(issue, today) {
  if (!issue) return { title: "", description: "", worksite: "", worksiteOther: "", raisedOn: today ?? "" };
  return {
    title: issue.title ?? "", description: issue.description ?? "",
    worksite: issue.worksiteUnitId ? issue.worksiteUnitId : issue.worksiteOther ? OTHER : "",
    worksiteOther: issue.worksiteOther ?? "", raisedOn: issue.raisedOn ?? "",
  };
}

// keepDescription: details tracked from a member's report that this reader
// cannot see; the form leaves them out and the server keeps them.
export function workplaceIssueFieldErrors(values, today, { keepDescription = false } = {}) {
  const errors = {};
  if (!values.title.trim()) errors.title = "workplaceIssues.form.titleRequired";
  if (!keepDescription && !values.description.trim()) errors.description = "workplaceIssues.form.descriptionRequired";
  if (!values.worksite) errors.worksite = "workplaceIssues.form.worksiteRequired";
  else if (values.worksite === OTHER && !values.worksiteOther.trim()) errors.worksiteOther = "workplaceIssues.form.worksiteOtherRequired";
  if (!values.raisedOn) errors.raisedOn = "workplaceIssues.form.raisedOnRequired";
  else if (today && values.raisedOn > today) errors.raisedOn = "workplaceIssues.form.raisedOnFuture";
  return errors;
}

// An edit landed when the issue moved past the revision it was sent with and
// holds what was sent (the members the reader is shown, when they were sent;
// members they are not shown stay on the issue).
function sameIssue(issue, sent) {
  if (!issue || (sent.expectedRevision !== null && issue.revision === sent.expectedRevision)) return false;
  if (Array.isArray(sent.members)) {
    // Coverage can grow between Save and the read. Verify each selected
    // member and each explicit removal, not names the form never showed.
    const named = new Set((issue.members ?? []).map((row) => row.userId));
    if (sent.members.some((id) => !named.has(id))
      || sent.fields.membersShown.some((id) => named.has(id) && !sent.members.includes(id))) return false;
  }
  return issue.title === sent.fields.title && (!("description" in sent.fields) || issue.description === sent.fields.description)
    && (issue.worksiteUnitId ?? null) === (sent.fields.worksiteUnitId ?? null)
    && (issue.worksiteOther ?? null) === (sent.fields.worksiteOther ?? null) && issue.raisedOn === sent.fields.raisedOn;
}

function memberSnapshot(issue) {
  return {
    revision: issue?.revision ?? null,
    membersShown: (issue?.members ?? []).map((row) => row.userId),
    count: Number(issue?.membersCount ?? 0),
  };
}

// What the form holds, to tell typed words from what it opened with.
const heldText = (values, members) => JSON.stringify([values, members.map((row) => row.userId)]);

function memberChoices(issue) {
  return (issue?.members ?? []).map((row) => ({ userId: row.userId, label: row.name || "" }));
}

export function WorkplaceIssueForm({ api, chapterId, worksites = [], worksitesKnown = true, today, zoneName = "", issue = null, searchMembers = null, onSaved, onCancel = null }) {
  const { t, lang } = useLang();
  const editing = Boolean(issue?.id);
  // The issue can refresh while this form is open. Keep the original
  // revision and visible set together, even when coverage changes.
  const [loaded, setLoaded] = useState(() => memberSnapshot(issue));
  const [values, setValues] = useState(() => startValues(issue, today));
  const [members, setMembers] = useState(() => memberChoices(issue));
  // Members this reader is not shown stay on the issue whatever
  // the edit sends, and count toward its limit.
  const membersKept = editing ? Math.max(0, loaded.count - loaded.membersShown.length) : 0;
  // Use the saved total, never the draft: removing a name makes room for a swap.
  const memberLimit = Math.max(WORKPLACE_ISSUE_MEMBERS_MAX, loaded.count);
  const atLimit = members.length + membersKept >= memberLimit;
  const keepDescription = editing && issue?.descriptionWithReport === true;
  const [membersTouched, setMembersTouched] = useState(false);
  const [errors, setErrors] = useState({});
  const [outcome, setOutcome] = useState(null);
  const [running, setBusy] = useState(false);
  const [uncertain, setUncertain] = useState(null);
  const [query, setQuery] = useState("");
  const [search, setSearch] = useState({ state: "idle", rows: [] });
  const request = useRef(/** @type {{key:string,words:string}|null} */ (null));
  const lock = useRef(new Set());
  const searchTicket = useRef(0);
  const ids = { heading: useId(), search: useId() };
  const boxes = { title: useRef(null), description: useRef(null), worksiteOther: useRef(null) };
  // A menu press keeps the words and brings them back, with the request key:
  // a save whose answer was lost may have made the issue already. Cancel asks
  // first (src/lib/keptDrafts.jsx).
  const base = useRef(null);
  base.current ??= heldText(values, members);
  const startOver = (from) => {
    request.current = null;
    setValues(startValues(from, today));
    setMembers(memberChoices(from));
    setMembersTouched(false);
    setUncertain(null);
    base.current = heldText(startValues(from, today), memberChoices(from));
  };
  const { forget, leave, save, saving } = useKeptForm(`issue:${issue?.id ?? "new"}:edit`, {
    read: () => (uncertain || heldText(values, members) !== base.current
      ? { values, members, membersTouched, loaded, uncertain, request: request.current, base: base.current } : null),
    restore: (kept) => {
      request.current = kept.request;
      base.current = kept.base;
      setValues(kept.values);
      setMembers(kept.members);
      setMembersTouched(kept.membersTouched);
      setLoaded(kept.loaded);
      setUncertain(kept.uncertain);
      if (kept.uncertain) setOutcome({ tone: "error", key: "workplaceIssues.form.unconfirmed" });
    },
    label: (kept) => (kept.values.title.trim() ? t("leave.quoted", { text: kept.values.title.trim() }) : t("leave.issue")),
    reset: () => { startOver(issue); setErrors({}); setOutcome(null); },
  });
  const busy = running || saving;
  const oldest = today ? addDays(today, -WORKPLACE_ISSUE_OLDEST_DAYS) : undefined;

  const edit = (name) => (event) => {
    const value = event.target.value;
    setValues((current) => ({ ...current, [name]: value }));
    setErrors((current) => ({ ...current, [name]: undefined, ...(name === "worksite" ? { worksiteOther: undefined } : {}) }));
    setOutcome(null);
  };

  // Only of what would be sent: a report's own details and a place that is not chosen stay out.
  const tooLong = {
    title: tooLongLine(t, lang, values.title, WORKPLACE_ISSUE_TITLE_MAX),
    description: keepDescription ? null : tooLongLine(t, lang, values.description, WORKPLACE_ISSUE_DESCRIPTION_MAX),
    worksiteOther: values.worksite === OTHER ? tooLongLine(t, lang, values.worksiteOther, WORKPLACE_ISSUE_WORKSITE_OTHER_MAX) : null,
  };
  const firstTooLong = Object.keys(tooLong).find((name) => tooLong[name]);

  function payload() {
    const fields = {
      title: values.title.trim(), ...(keepDescription ? {} : { description: values.description.trim() }), raisedOn: values.raisedOn,
      ...(values.worksite === OTHER ? { worksiteOther: values.worksiteOther.trim(), worksiteUnitId: null } : { worksiteUnitId: values.worksite, worksiteOther: null }),
    };
    if (!editing) fields.chapterId = chapterId;
    else if (membersTouched) fields.membersShown = loaded.membersShown;
    const memberIds = members.map((row) => row.userId);
    if (!editing) request.current = requestFor(request.current, [fields, memberIds]);
    return {
      issueId: editing ? issue.id : null, fields,
      // An edit that did not touch who is involved keeps them as they are.
      members: editing ? (membersTouched ? memberIds : null) : memberIds,
      expectedRevision: loaded.revision,
      requestKey: editing ? null : request.current.key,
    };
  }

  const submit = (event) => {
    event?.preventDefault?.();
    return runBusyWrite(lock, "save", () => saveNow());
  };

  async function saveNow(sent = null) {
    if (busy) return;
    if (!sent) {
      if (uncertain) return;
      const found = workplaceIssueFieldErrors(values, today, { keepDescription });
      if (Object.keys(found).length || firstTooLong) {
        setErrors(found);
        setOutcome({ tone: "error", key: "workplaceIssues.form.fixFields" });
        if (firstTooLong) boxes[firstTooLong].current?.focus();
        return;
      }
    }
    const input = sent ?? payload();
    setBusy(true);
    setOutcome(null);
    try {
      const saved = await save(() => api.save(input));
      finish(saved, input);
    } catch (error) {
      const refused = workplaceIssueWriteRefusalKey(error);
      if (refused === "workplaceIssues.changed" && editing) {
        // Read the issue again: if it holds what was sent, a lost answer had landed.
        const current = await api.get(issue.id).catch(() => null); // swallow-ok: an unread issue shows the changed message below
        if (sent && sameIssue(current, input)) { finish(current, input); return; }
        setUncertain(null);
        // The text stays; the next save names the newer revision, so saving
        // again replaces the other change on purpose, never by accident.
        setOutcome({ tone: "error", key: "workplaceIssues.form.changed" });
        if (current) refreshEdit(current);
        return;
      }
      if (refused) {
        setUncertain(null);
        const field = FIELD_ERRORS.get(refused);
        if (field) setErrors((current) => ({ ...current, [field]: refused }));
        setOutcome({ tone: "error", key: field ? "workplaceIssues.form.fixFields" : refused, retry: !field });
        return;
      }
      if (editing) {
        const current = await api.get(issue.id).catch(() => null); // swallow-ok: an unread issue keeps the save locked for Check again below
        if (current && sameIssue(current, input)) { finish(current, input); return; }
        if (current && current.revision === input.expectedRevision) { setUncertain(null); setOutcome({ tone: "error", key: "workplaceIssues.form.failed", retry: true }); return; }
        if (current) { setUncertain(null); setOutcome({ tone: "error", key: "workplaceIssues.form.changed" }); refreshEdit(current); return; }
      }
      setUncertain(input);
      setOutcome({ tone: "error", key: "workplaceIssues.form.unconfirmed" });
    } finally {
      setBusy(false);
    }
  }

  function refreshEdit(current) {
    // On an explicit conflict, show the new list with only this editor's
    // additions and removals reapplied. A newly visible name is not a removal.
    const fresh = memberSnapshot(current);
    const selected = new Set(members.map((member) => member.userId));
    const removed = new Set(loaded.membersShown.filter((id) => !selected.has(id)));
    const added = members.filter(({ userId }) => !loaded.membersShown.includes(userId) && !fresh.membersShown.includes(userId));
    setMembers([...memberChoices(current).filter(({ userId }) => !removed.has(userId)), ...added]);
    setLoaded(fresh);
    onSaved?.(current, { stale: true });
  }

  function finish(saved, input) {
    setUncertain(null);
    setErrors({});
    // Saved: these words are no longer waiting, here or on another page.
    base.current = heldText(values, members);
    forget((kept) => heldText(kept.values, kept.members) === base.current);
    if (!editing) {
      startOver(null);
      setQuery("");
      setSearch({ state: "idle", rows: [] });
    }
    setOutcome({ tone: "status", key: editing ? "workplaceIssues.form.savedEdit" : "workplaceIssues.form.saved" });
    onSaved?.(saved, { created: !input.issueId });
  }

  const checkAgain = () => runBusyWrite(lock, "save", () => saveNow(uncertain));

  async function find(event) {
    event?.preventDefault?.();
    const needle = query.trim();
    if (needle.length < 2) { setSearch({ state: "short", rows: [] }); return; }
    const ticket = ++searchTicket.current;
    setSearch({ state: "loading", rows: [] });
    try {
      const found = await searchMembers(needle);
      const rows = labelCaseMemberCandidates(found.candidates, (field) => t(`caseIntake.distinction.${field}`));
      if (ticket === searchTicket.current) setSearch({ state: "ready", rows, capped: found.has_more });
    } catch {
      if (ticket === searchTicket.current) setSearch({ state: "failed", rows: [] });
    }
  }

  function addMember(row) {
    if (atLimit) { setErrors((current) => ({ ...current, members: "workplaceIssues.form.membersLimit" })); return; }
    if (members.some((member) => member.userId === row.userId)) return;
    setMembers((current) => [...current, { userId: row.userId, label: row.label || row.fullName || "" }]);
    setMembersTouched(true);
    setErrors((current) => ({ ...current, members: undefined }));
    setOutcome(null);
  }
  function removeMember(userId) {
    setMembers((current) => current.filter((member) => member.userId !== userId));
    setMembersTouched(true);
    setErrors((current) => ({ ...current, members: undefined }));
    setOutcome(null);
  }

  const err = (name, vars = {}) => (tooLong[name] ? <TooLong text={tooLong[name]} /> : errors[name] ? t(errors[name], vars) : undefined);

  return (
    <form className="stack-form workplace-issue-form" onSubmit={submit} noValidate aria-labelledby={ids.heading}>
      <h3 id={ids.heading}>{t(editing ? "workplaceIssues.form.editTitle" : "workplaceIssues.form.newTitle")}</h3>
      <Field label={t("workplaceIssues.form.title")} hint={t("workplaceIssues.form.titleHint", { max: WORKPLACE_ISSUE_TITLE_MAX })} error={err("title", { max: WORKPLACE_ISSUE_TITLE_MAX })}>
        <BusyInput ref={boxes.title} value={values.title} onChange={edit("title")} required pending={busy} disabled={Boolean(uncertain)} />
      </Field>
      {keepDescription ? (
        <div className="workplace-issue-form__kept">
          <p>{t("workplaceIssues.form.description")}</p>
          <p className="cwk-note" role="note">{t("workplaceIssues.form.descriptionWithReport")}</p>
        </div>
      ) : (
        <Field label={t("workplaceIssues.form.description")} hint={t("workplaceIssues.form.descriptionHint", { max: WORKPLACE_ISSUE_DESCRIPTION_MAX, count: [...values.description.trim()].length })} error={err("description", { max: WORKPLACE_ISSUE_DESCRIPTION_MAX })}>
          <BusyTextarea ref={boxes.description} value={values.description} onChange={edit("description")} rows={4} required pending={busy} disabled={Boolean(uncertain)} />
        </Field>
      )}
      <Field label={t("workplaceIssues.form.worksite")} hint={t(worksites.length || !worksitesKnown ? "workplaceIssues.form.worksiteHint" : "workplaceIssues.form.worksiteNoneListed")} error={err("worksite")}>
        <BusySelect value={values.worksite} onChange={edit("worksite")} required pending={busy} disabled={Boolean(uncertain)}>
          <option value="">{t("workplaceIssues.form.worksiteChoose")}</option>
          {worksites.map((site) => <option key={site.id} value={site.id}>{site.name}</option>)}
          {/* An archived worksite the issue still names stays choosable as itself. */}
          {editing && issue.worksiteUnitId && !worksites.some((site) => site.id === issue.worksiteUnitId) && <option value={issue.worksiteUnitId}>{issue.worksiteName || t("workplaceIssues.worksiteNone")}</option>}
          <option value={OTHER}>{t("workplaceIssues.filter.elsewhere")}</option>
        </BusySelect>
      </Field>
      {values.worksite === OTHER && (
        <Field label={t("workplaceIssues.form.worksiteOther")} hint={t("workplaceIssues.form.worksiteOtherHint", { max: WORKPLACE_ISSUE_WORKSITE_OTHER_MAX })} error={err("worksiteOther")}>
          <BusyInput ref={boxes.worksiteOther} value={values.worksiteOther} onChange={edit("worksiteOther")} required pending={busy} disabled={Boolean(uncertain)} />
        </Field>
      )}
      <Field label={t("workplaceIssues.form.raisedOn")} hint={t("workplaceIssues.form.raisedOnHint", { zone: zoneName })} error={err("raisedOn")}>
        <BusyInput type="date" value={values.raisedOn} onChange={edit("raisedOn")} max={today || undefined} min={oldest} required pending={busy} disabled={Boolean(uncertain)} />
      </Field>
      <fieldset className="workplace-issue-form__members">
        <legend>{t("workplaceIssues.form.members")}</legend>
        <p className="cwk-note">{t(memberLimit > WORKPLACE_ISSUE_MEMBERS_MAX ? "workplaceIssues.form.membersReturning" : "workplaceIssues.form.membersHint", { max: memberLimit })}</p>
        {membersKept > 0 && <p className="cwk-note" role="note">{t(countKey("workplaceIssues.form.membersKept", membersKept), { count: formatCount(membersKept, lang) })}</p>}
        <>
          {members.length > 0 && (
            <ul className="workplace-issue-form__chosen">
              {members.map((member) => (
                <li key={member.userId}>
                  <span>{member.label}</span>{" "}
                  <BusyButton type="button" className="cwk-btn cwk-btn--ghost" pending={busy} disabled={Boolean(uncertain)} disabledReason={uncertain ? t("workplaceIssues.form.checkFirst") : null} onClick={() => removeMember(member.userId)}>{t("workplaceIssues.form.memberRemove", { name: member.label })}</BusyButton>
                </li>
              ))}
            </ul>
          )}
          {searchMembers && <>
            <label htmlFor={ids.search}>{t("workplaceIssues.form.memberSearch")}</label>
            <BusyInput id={ids.search} type="search" value={query} pending={busy} disabled={Boolean(uncertain) || atLimit}
              onChange={(event) => { setQuery(event.target.value); setSearch({ state: "idle", rows: [] }); }}
              onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); void find(event); } }} />
            <BusyButton type="button" className="cwk-btn cwk-btn--ghost" pending={search.state === "loading"} disabled={Boolean(uncertain) || atLimit}
              disabledReason={uncertain ? t("workplaceIssues.form.checkFirst") : atLimit ? t("workplaceIssues.form.membersLimit", { max: memberLimit }) : null} onClick={(event) => void find(event)}>{t("workplaceIssues.form.memberSearchButton")}</BusyButton>
            {search.state === "short" && <p className="cwk-note" role="status">{t("workplaceIssues.form.memberSearchShort")}</p>}
            {search.state === "loading" && <p role="status">{t("workplaceIssues.form.memberSearching")}</p>}
            {search.state === "failed" && <p role="alert">{t("workplaceIssues.form.memberSearchFailed")}</p>}
            {search.state === "ready" && search.capped && <p className="cwk-note" role="status">{t("caseIntake.memberSearchCapped")}</p>}
            {search.state === "ready" && search.rows.length === 0 && <p role="status">{t("workplaceIssues.form.memberSearchEmpty")}</p>}
            {search.state === "ready" && search.rows.length > 0 && (
              <ul className="workplace-issue-form__results">
                {search.rows.filter((row) => !members.some((member) => member.userId === row.userId)).map((row) => (
                  <li key={row.userId}>
                    <BusyButton type="button" className="cwk-btn cwk-btn--soft" pending={busy} disabled={Boolean(uncertain) || atLimit || row.ambiguous}
                      disabledReason={uncertain ? t("workplaceIssues.form.checkFirst") : atLimit ? t("workplaceIssues.form.membersLimit", { max: memberLimit }) : row.ambiguous ? t("workplaceIssues.convert.memberAmbiguous") : null}
                      onClick={() => addMember(row)}>{t("workplaceIssues.form.memberAdd", { name: row.label })}</BusyButton>
                  </li>
                ))}
              </ul>
            )}
          </>}
          {errors.members && <p className="civic-error sg-field__error" role="alert">{t(errors.members, { max: memberLimit })}</p>}
        </>
      </fieldset>
      <div className="cwk-actions">
        <BusyButton type="submit" className="cwk-btn cwk-btn--soft" pending={busy} disabled={Boolean(uncertain)}
          disabledReason={uncertain ? t("workplaceIssues.form.checkFirst") : null}>{busy ? t("workplaceIssues.form.saving") : t(editing ? "workplaceIssues.form.saveEdit" : "workplaceIssues.form.save")}</BusyButton>
        {onCancel && <BusyButton type="button" className="cwk-btn cwk-btn--ghost" pending={busy} onClick={() => leave(onCancel)}>{t("workplaceIssues.form.cancel")}</BusyButton>}
      </div>
      {outcome && (
        <div>
          <p role={outcome.tone === "error" ? "alert" : "status"}>{t(outcome.key)}</p>
          {outcome.retry && !uncertain && <BusyButton type="button" className="cwk-btn cwk-btn--ghost" pending={busy} onClick={() => void submit()}>{t("workplaceIssues.form.retry")}</BusyButton>}
          {uncertain && <BusyButton type="button" className="cwk-btn cwk-btn--ghost" pending={busy} onClick={() => void checkAgain()}>{t("workplaceIssues.form.checkAgain")}</BusyButton>}
        </div>
      )}
    </form>
  );
}
