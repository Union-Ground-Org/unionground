import { useCallback, useEffect, useId, useRef, useState } from "react";
import { OrganizerPeopleCards } from "../../components/organizer/OrganizerPeopleCards.jsx";
import { Button } from "../../components/Button.jsx";
import { BusyInput, BusySelect, BusyTextarea } from "../../components/BusyControls.jsx";
import { useDropForms, useKeptAgain, useKeptForm, useKeptNames, useKeptWords } from "../../lib/keptDrafts.jsx";
import { useLang } from "../../lib/LanguageContext.jsx";
import { organizerPeopleT } from "../../lib/i18n/organizerPeople.js";
import { formatGroupMoment } from "../../lib/i18n/zonedDates.js";
import { zonePlaceLabel } from "../../lib/groupTimeZoneModel.js";
import { withLoadDeadline } from "../../lib/loadDeadline.js";
import { sharedDemoPracticeRefusalKey } from "../../lib/rpcErrorText.js";
import { useRequestGeneration } from "../../lib/useRequestGeneration.js";
import { PEOPLE_SEARCH_LIMIT } from "./api.js";
import { keepTyped } from "./unsavedDraft.js";
import "./organizerPeopleWorkspace.css";

const EMPTY_FILTERS = { chapter: null, stage: null, followUp: false };
const denied = (error) => error?.code === "42501" || error?.status === 401 || error?.status === 403;
const stageName = (stage, lang) => stage[lang === "es" ? "es" : "en"];

const noSends = () => ({ unconfirmed: [], contactStored: false, reloaded: false, over: null });

function CurrentPersonEditor({ api, list, person, onSaved, onCancel, onRevoked }) {
  const { lang } = useLang();
  const t = (key, vars) => organizerPeopleT(lang, key, vars);
  const id = useId();
  const [changes, setChanges] = useState({ stageId: person.stageId ?? null, nextStep: person.nextStep ?? "", needsFollowUp: Boolean(person.needsFollowUp) });
  const [revision, setRevision] = useState(person.revision);
  const [unsavedDraft, setUnsavedDraft] = useState(null);
  const [running, setPending] = useState(false);
  const [errorKey, setErrorKey] = useState(null);
  const [conflict, setConflict] = useState(false);
  const lock = useRef(false);
  const retry = useRef(null);
  // What was sent and is not known to be stored (`unconfirmed`, noted before
  // it is sent), and whether this update's contact is on record although its answer
  // was lost (`contactStored`): no later press stamps it again. `reloaded`: the
  // record was read again since, so once this form is left the next contact is a new
  // one. One object: a save that ends after the form was left still settles it for
  // the form that comes back, with the revision and values it then stands over.
  const sends = useRef(noSends());
  // A menu press or another list keeps the update being written, for this
  // person on this list (src/lib/keptDrafts.jsx). It comes back with the
  // revision it was written against: when somebody changed the record since,
  // the save meets the conflict question instead of overwriting them.
  const base = useRef(JSON.stringify(changes));
  const { t: words } = useLang();
  const { forget, leave, save: saveWords, saving } = useKeptForm(`people:${list.id}:${person.id}`, {
    // A contact on record, or sent without an answer, stays with this update, also when
    // the words match the stored save again or none were typed.
    read: () => (unsavedDraft || (sends.current.contactStored && !sends.current.reloaded) || sends.current.unconfirmed.some((item) => item.recordContact) || JSON.stringify(changes) !== base.current
      ? { name: person.name, changes, revision, unsavedDraft, conflict, retry: retry.current, sends: sends.current, base: base.current } : null),
    restore: (kept) => {
      sends.current = kept.sends;
      if (kept.sends.reloaded) { kept.sends.contactStored = false; kept.sends.reloaded = false; }
      base.current = kept.sends.over?.base ?? kept.base;
      retry.current = kept.retry;
      setChanges(kept.changes); setRevision(kept.sends.over?.revision ?? kept.revision); setUnsavedDraft(kept.unsavedDraft);
      if (kept.conflict) { setConflict(true); setErrorKey("conflict"); }
    },
    label: () => words("leave.person", { name: person.name }),
    reset: () => { sends.current = noSends(); setChanges(JSON.parse(base.current)); setUnsavedDraft(null); },
  });
  const pending = running || saving;
  const live = useRef(false);
  const firstField = useRef(null);
  useEffect(() => { live.current = true; firstField.current?.focus(); return () => { live.current = false; }; }, []);
  async function save(recordContact) {
    if (lock.current || conflict || saving) return;
    lock.current = true; setPending(true); setErrorKey(null);
    const own = sends.current;
    const snapshot = { stageId: changes.stageId ?? null, nextStep: changes.nextStep, needsFollowUp: Boolean(changes.needsFollowUp) };
    const stampContact = recordContact && !own.contactStored;
    const signature = JSON.stringify([revision, snapshot, stampContact]);
    if (retry.current?.signature !== signature) retry.current = { signature, requestId: crypto.randomUUID() };
    const attempt = { expectedRevision: revision, requestId: retry.current.requestId, changes: snapshot, recordContact: stampContact };
    const note = (entry) => {
      if (!own.unconfirmed.some((item) => item.requestId === entry.requestId)) {
        own.unconfirmed = [...own.unconfirmed.filter((item) => item.expectedRevision === entry.expectedRevision), entry];
      }
    };
    // Refused for good, so it is not stored.
    const strike = (entry) => { own.unconfirmed = own.unconfirmed.filter((item) => item.requestId !== entry.requestId); };
    const refusedForGood = (error) => Boolean(sharedDemoPracticeRefusalKey(error)) || denied(error) || error?.code === "22023";
    note(attempt);
    const sameChanges = (a, b) => a.stageId === b.stageId && a.nextStep === b.nextStep && a.needsFollowUp === b.needsFollowUp;
    try {
      await saveWords(async () => {
        try {
          await api.saveCurrent({ listId: list.id, memberId: person.id, ...attempt });
          own.unconfirmed = [];
        } catch (error) {
          if (error?.code !== "PT409") {
            if (refusedForGood(error)) strike(attempt); else own.reloaded = false;
            throw error;
          }
          strike(attempt);
          // Before treating PT409 as another change, check whether one of
          // this editor's own unconfirmed attempts on this revision is the server's
          // stored revision. Replaying the prior requestId at an already-superseded
          // expectedRevision cannot write; it returns the stored record only when
          // that exact own save is still the latest revision.
          const priors = own.unconfirmed.filter((item) => item.expectedRevision === revision);
          if (!priors.length) throw error;
          let confirmed = null;
          let matchedPrior = null;
          for (const prior of priors) {
            try {
              const reply = await api.saveCurrent({ listId: list.id, memberId: person.id, ...prior });
              if (Number.isSafeInteger(reply?.revision) && reply.revision > revision) {
                confirmed = reply;
                matchedPrior = prior;
                break;
              }
            } catch (checkError) {
              if (checkError?.code === "PT409") continue;
              throw checkError;
            }
          }
          if (!confirmed || !matchedPrior) {
            own.unconfirmed = [];
            throw error;
          }
          const nextRevision = confirmed.revision;
          own.unconfirmed = [];
          if (matchedPrior.recordContact) own.contactStored = true;
          // The stored save is what the form now stands over.
          own.over = { base: JSON.stringify(matchedPrior.changes), revision: nextRevision };
          base.current = own.over.base;
          if (live.current) setRevision(nextRevision);
          if (sameChanges(attempt.changes, matchedPrior.changes) && (!stampContact || matchedPrior.recordContact)) {
            return;
          }
          const nextRecordContact = stampContact && !matchedPrior.recordContact;
          const nextAttempt = {
            expectedRevision: nextRevision,
            requestId: crypto.randomUUID(),
            changes: attempt.changes,
            recordContact: nextRecordContact,
          };
          retry.current = { signature: JSON.stringify([nextRevision, attempt.changes, nextRecordContact]), requestId: nextAttempt.requestId };
          note(nextAttempt);
          try {
            await api.saveCurrent({ listId: list.id, memberId: person.id, ...nextAttempt });
          } catch (nextError) {
            if (nextError?.code === "PT409" || refusedForGood(nextError)) strike(nextAttempt); else own.reloaded = false;
            throw nextError;
          }
        }
      });
      forget((kept) => JSON.stringify(kept.changes) === JSON.stringify(changes));
      if (live.current) onSaved(recordContact);
    } catch (error) {
      if (sharedDemoPracticeRefusalKey(error)) { if (live.current) setErrorKey("practiceOnly"); return; }
      if (denied(error)) { onRevoked(); return; }
      if (!live.current) return;
      if (error?.code === "PT409") { setConflict(true); setErrorKey("conflict"); }
      else setErrorKey(error?.code === "22023" ? "invalidUpdate" : "saveFailed");
    } finally {
      lock.current = false;
      if (live.current) setPending(false);
    }
  }
  async function reload() {
    if (lock.current) return;
    lock.current = true; setPending(true); setErrorKey(null);
    try {
      const current = await api.loadPerson({ listId: list.id, memberId: person.id });
      if (!current || current.id !== person.id || !Number.isSafeInteger(current.revision)) { onRevoked(); return; }
      if (!live.current) return;
      // The fetched revision belongs only to these fetched values. Keep what was
      // typed separately; never silently submit it under a new revision.
      const typedOver = JSON.parse(base.current);
      setUnsavedDraft((previous) => keepTyped(previous, changes, typedOver));
      const fresh = { stageId: current.stageId ?? null, nextStep: current.nextStep ?? "", needsFollowUp: Boolean(current.needsFollowUp) };
      setChanges(fresh);
      base.current = JSON.stringify(fresh);
      setRevision(current.revision); setConflict(false); retry.current = null;
      sends.current.unconfirmed = [];
      sends.current.reloaded = true;
      sends.current.over = { base: base.current, revision: current.revision };
    } catch (error) {
      if (denied(error)) onRevoked();
      else if (live.current) setErrorKey("reloadFailed");
    } finally {
      lock.current = false;
      if (live.current) setPending(false);
    }
  }
  return <section className="organizing-workspace__editor" aria-labelledby={`${id}-title`}>
    <h3 id={`${id}-title`}>{t("updatePerson", { name: person.name })}</h3>
    <p>{t("currentOnly")}</p>
    {person.onLaterPage && <p id={`${id}-reopened`}>{t("updateReopened", { name: person.name })}</p>}
    {unsavedDraft && <p role="status">{t("freshValues")}</p>}
    <form onSubmit={(event) => { event.preventDefault(); void save(false); }}>
      <label htmlFor={`${id}-stage`}>{t("stage")}</label>
      <BusySelect ref={firstField} id={`${id}-stage`} aria-describedby={person.onLaterPage ? `${id}-reopened` : undefined} value={changes.stageId ?? ""} pending={pending} onChange={(event) => setChanges({ ...changes, stageId: event.target.value || null })}>
        <option value="">{t("noStage")}</option>
        {list.stages.map((stage) => <option key={stage.id} value={stage.id}>{stageName(stage, lang)}</option>)}
      </BusySelect>
      <label htmlFor={`${id}-step`}>{t("nextStep")}</label>
      <p id={`${id}-limit`}>{t("nextStepLimit")}</p>
      <BusyTextarea id={`${id}-step`} value={changes.nextStep} rows={4} maxLength={1000} aria-describedby={`${id}-limit`} pending={pending} onChange={(event) => setChanges({ ...changes, nextStep: event.target.value })} />
      <label className="organizing-workspace__check"><BusyInput type="checkbox" checked={changes.needsFollowUp} pending={pending} onChange={(event) => setChanges({ ...changes, needsFollowUp: event.target.checked })} />{t("followUp")}</label>
      {errorKey && <p role="alert">{t(errorKey)}</p>}
      <div className="organizing-workspace__actions">
        <Button type="submit" pending={pending} disabled={conflict} disabledReason={t("conflict")}>{t("saveUpdate")}</Button>
        <Button variant="secondary" pending={pending} disabled={conflict} disabledReason={t("conflict")} onClick={() => { void save(true); }}>{t("recordContact")}</Button>
        {conflict && <Button variant="secondary" pending={pending} onClick={() => { void reload(); }}>{t("reloadRecord")}</Button>}
        <Button variant="text" pending={pending} onClick={() => leave(onCancel)}>{t("cancel")}</Button>
      </div>
    </form>
    {unsavedDraft && <aside className="organizing-workspace__draft" aria-label={t("unsavedDraft")}>
      <h4>{t("unsavedDraft")}</h4>
      <dl>
        <div><dt>{t("stage")}</dt><dd>{list.stages.find((stage) => stage.id === unsavedDraft.stageId) ? stageName(list.stages.find((stage) => stage.id === unsavedDraft.stageId), lang) : t("noStage")}</dd></div>
        <div><dt>{t("nextStep")}</dt><dd>{unsavedDraft.nextStep || t("noStep")}</dd></div>
        <div><dt>{t("followUp")}</dt><dd>{t(unsavedDraft.needsFollowUp ? "yes" : "no")}</dd></div>
      </dl>
    </aside>}
  </section>;
}

function PersonHistoryPanel({ api, list, person, visit, onClose, onRevoked }) {
  const { lang } = useLang();
  const t = (key, vars) => organizerPeopleT(lang, key, vars);
  const id = useId();
  const [entries, setEntries] = useState([]);
  const [nextCursor, setNextCursor] = useState(null);
  const [phase, setPhase] = useState("loading");
  const [loadingMore, setLoadingMore] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const live = useRef(false);
  const closeButton = useRef(null);
  const timeZone = person.timeZone ?? list?.timeZone;
  useEffect(() => { live.current = true; closeButton.current?.focus(); return () => { live.current = false; }; }, []);
  useEffect(() => {
    let active = true;
    const request = visit.capture();
    setPhase("loading"); setEntries([]); setNextCursor(null);
    Promise.resolve().then(() => api.loadHistory({ listId: list.id, memberId: person.id, before: null, beforeId: null })).then((result) => {
      if (!active || !request.isCurrent()) return;
      setEntries(Array.isArray(result?.entries) ? result.entries : []);
      setNextCursor(result?.nextCursor ?? null);
      setPhase("ready");
    }).catch((error) => {
      if (denied(error)) onRevoked();
      else if (active && request.isCurrent()) setPhase("error");
    });
    return () => { active = false; };
  }, [api, list.id, person.id, visit, attempt, onRevoked]);
  async function loadOlder() {
    if (!nextCursor || loadingMore) return;
    const request = visit.capture();
    setLoadingMore(true);
    try {
      const result = await api.loadHistory({ listId: list.id, memberId: person.id, before: nextCursor.before, beforeId: nextCursor.id });
      if (!live.current || !request.isCurrent()) return;
      setEntries((previous) => [...previous, ...(Array.isArray(result?.entries) ? result.entries : [])]);
      setNextCursor(result?.nextCursor ?? null);
    } catch (error) {
      if (denied(error)) onRevoked();
      else if (live.current && request.isCurrent()) setPhase("error");
    } finally {
      if (live.current) setLoadingMore(false);
    }
  }
  return <section className="organizing-workspace__editor" aria-labelledby={`${id}-title`}>
    <div className="organizing-workspace__panel-head">
      <h3 id={`${id}-title`}>{t("timelineTitle", { name: person.name })}</h3>
      <Button ref={closeButton} variant="text" onClick={onClose}>{t("timelineClose")}</Button>
    </div>
    {phase === "loading" && <p role="status">{t("timelineLoading")}</p>}
    {phase === "error" && <div className="organizing-workspace__actions">
      <p role="alert">{t("timelineError")}</p>
      <Button variant="secondary" onClick={() => setAttempt((value) => value + 1)}>{t("retry")}</Button>
    </div>}
    {phase === "ready" && entries.length === 0 && <p role="status">{t("timelineEmpty")}</p>}
    {phase === "ready" && entries.length > 0 && <ol className="organizing-workspace__timeline">
      {entries.map((entry) => {
        const moment = formatGroupMoment(entry.recordedAt, lang, timeZone);
        return <li key={entry.id} className="organizing-workspace__timeline-item">
          <strong>{t(entry.kind === "contact" ? "timelineKindContact" : "timelineKindNextStep")}</strong>
          {moment && <time dateTime={entry.recordedAt}>{moment}</time>}
          {entry.kind === "next_step" && <p>{entry.nextStep || t("noStep")}</p>}
        </li>;
      })}
    </ol>}
    {phase === "ready" && nextCursor && <div className="organizing-workspace__actions">
      <Button variant="secondary" pending={loadingMore} onClick={() => { void loadOlder(); }}>{t("timelineLoadOlder")}</Button>
    </div>}
  </section>;
}

function AddMemberPanel({ api, list, onPage, visit, pageLane, selectionGen, alertKey, onClearAlert, onAdded, onOpen, onAddDenied, onRevoked }) {
  const { lang } = useLang();
  const t = (key, vars) => organizerPeopleT(lang, key, vars);
  const id = useId();
  const [query, setQuery] = useState("");
  const [results, setResults] = useState(null);
  const [pending, setPending] = useState(false);
  const [addingId, setAddingId] = useState(null);
  const [failure, setFailure] = useState(null);
  const live = useRef(false);
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  const trimmed = query.trim();
  const tooShort = trimmed.length < 2;
  const chapter = list.chapters?.[0]?.label ?? list.name;
  const failureText = failure ? t(failure.key, failure.vars) : alertKey ? t(alertKey) : null;
  // The answer names only a name and the list's chapter, so two people with
  // one name are told apart by the end of their member ID.
  const nameKey = (candidate) => candidate.fullName.trim().toLocaleLowerCase(lang);
  const names = (results ?? []).map(nameKey);
  const shared = (candidate) => names.filter((name) => name === nameKey(candidate)).length > 1;
  const nameOf = (candidate) => shared(candidate)
    ? `${candidate.fullName} (${t("memberReference", { suffix: String(candidate.userId).split("-").at(-1).slice(-6).toUpperCase() })})` : candidate.fullName;
  async function search(event) {
    event.preventDefault();
    if (tooShort || pending) return;
    const request = pageLane.capture();
    setPending(true); setFailure(null); onClearAlert?.();
    try {
      const candidates = await withLoadDeadline(() => api.searchCandidates({ listId: list.id, query: trimmed }));
      if (!live.current || !request.isCurrent()) return;
      setResults(candidates);
    } catch (error) {
      if (denied(error)) onRevoked();
      else if (live.current && request.isCurrent()) { setResults(null); setFailure({ key: "searchFailed" }); }
    } finally {
      if (live.current) setPending(false);
    }
  }
  async function add(candidate) {
    if (addingId) return;
    const visitTicket = visit.capture();
    const request = pageLane.capture();
    const startedGen = selectionGen;
    const name = nameOf(candidate);
    setAddingId(candidate.userId); setFailure(null); onClearAlert?.();
    try {
      const row = await withLoadDeadline(() => api.addMember({ listId: list.id, memberId: candidate.userId }));
      if (!live.current || !request.isCurrent()) return;
      setQuery(""); setResults(null);
      onAdded(name, row);
    } catch (error) {
      if (sharedDemoPracticeRefusalKey(error)) {
        if (live.current && request.isCurrent()) setFailure({ key: "practiceOnly" });
      } else if (denied(error)) {
        if (live.current) setResults(null);
        await onAddDenied({ deniedListId: list.id, startedGen, visitTicket });
      } else if (live.current && request.isCurrent()) {
        // Without an answer the person may be on the list; adding again changes nothing.
        setFailure({ key: "addMemberFailed", vars: { name } });
      }
    } finally {
      if (live.current) setAddingId(null);
    }
  }
  return <section className="organizing-workspace__editor" aria-labelledby={`${id}-title`}>
    <h3 id={`${id}-title`}>{t("addMemberTitle")}</h3>
    <form onSubmit={(event) => { void search(event); }}>
      <p id={`${id}-who`}>{t("addMemberWho", { chapter })}</p>
      <label htmlFor={`${id}-query`}>{t("addMemberSearchLabel")}</label>
      <BusyInput id={`${id}-query`} type="search" value={query} placeholder={t("addMemberSearchPlaceholder")} maxLength={100} aria-describedby={`${id}-who`} pending={pending} onChange={(event) => { setQuery(event.target.value); setResults(null); }} />
      <div className="organizing-workspace__actions">
        <Button type="submit" variant="secondary" pending={pending} disabled={tooShort} disabledReason={tooShort ? t("searchQueryTooShort") : undefined}>{t("searchMembers")}</Button>
      </div>
    </form>
    {failureText && <p role="alert">{failureText}</p>}
    {results && <p role="status">{results.length === 0 ? t("searchNone", { chapter })
      : results.length >= PEOPLE_SEARCH_LIMIT ? t("searchFirst", { count: results.length })
      : t(results.length === 1 ? "searchFoundOne" : "searchFound", { count: results.length })}</p>}
    {results && results.length > 0 && <ul className="organizing-workspace__results">
      {results.map((candidate) => {
        const row = onPage.find((person) => person.id === candidate.userId);
        const name = nameOf(candidate);
        return <li key={candidate.userId}>
          <span><strong>{name}</strong>{row ? ` · ${t("alreadyListed")}` : ""}</span>
          {row ? <Button variant="text" onClick={() => onOpen(row)}>{t("updatePerson", { name })}</Button>
            : <Button variant="secondary" pending={addingId === candidate.userId} disabled={Boolean(addingId) && addingId !== candidate.userId} disabledReason={t("actionWaiting")} onClick={() => { void add(candidate); }}>{t("addMemberButton", { name })}</Button>}
        </li>;
      })}
    </ul>}
  </section>;
}

/** Coordinator People website workspace.
 * api must reauthorize every loadLists/loadPage/loadPerson/saveCurrent/loadHistory/addMember call.
 * loadPage returns a bounded authorized page, approved filterCounts, whole-list
 * goal and an opaque nextCursor; it must never return suppressed raw counts.
 * searchCandidates answers the members of the list's chapter, at most
 * PEOPLE_SEARCH_LIMIT; addMember answers the person's current record, also when
 * they were on the list already.
 * saveCurrent checks revision + requestId; only recordContact:true stamps a
 * contact, using server actor/time.
 * scopeKey includes account, organization, selected Coordinator hat, session and
 * authorization generation; advance it on revocation, including membership moves.
 */
export function CoordinatorPeopleWorkspace({ api, scopeKey }) {
  return <PeopleVisit key={scopeKey} api={api} scopeKey={scopeKey} />;
}

function PeopleVisit({ api, scopeKey }) {
  const { lang } = useLang();
  const t = (key, vars) => organizerPeopleT(lang, key, vars);
  const id = useId();
  const [lists, setLists] = useState(null);
  const [listId, setListId] = useState(null);
  const [query, setQuery] = useState({ ...EMPTY_FILTERS, cursor: null });
  const [page, setPage] = useState(null);
  const [phase, setPhase] = useState("loading");
  const [attempt, setAttempt] = useState(0);
  const [person, setPerson] = useState(null);
  const [historyPerson, setHistoryPerson] = useState(null);
  const [notice, setNotice] = useState(null);
  const [addAlertKey, setAddAlertKey] = useState(null);
  const activeEdit = useRef(null);
  const activeHistory = useRef(null);
  const noticeRef = useRef(null);
  const listChoice = useRef(null);
  // Somebody was added while an update was open: read the page again once it closes.
  const pageIsOld = useRef(false);
  const selectionRef = useRef({ listId: null, query: { ...EMPTY_FILTERS, cursor: null }, gen: 0 });
  const visit = useRequestGeneration(scopeKey);
  const listLane = useRequestGeneration(scopeKey);
  const pageLane = useRequestGeneration(scopeKey);
  const revoked = useRef(false);
  const dropForms = useDropForms();
  // The person whose update a menu press interrupted opens again, once.
  const [waitingName] = useKeptNames("people:");
  const waiting = useRef(waitingName?.split(":").slice(1) ?? null);
  const waitingFor = useKeptWords(waitingName)?.name;
  const list = lists?.find((item) => item.id === listId);
  const available = Boolean(api?.loadLists && api?.loadPage && api?.saveCurrent && api?.loadPerson);
  const supportsHistory = typeof api?.loadHistory === "function";
  const supportsAdd = typeof api?.addMember === "function" && typeof api?.searchCandidates === "function";
  // Pages are ordered by member ID, so the person may be on a later one: their
  // record is read by itself. When it cannot be, the page says what became of
  // the update. About somebody whose record this person may not open any more,
  // nothing typed stays.
  const openFromLaterPage = useCallback(async (/** @type {string} */ onList, /** @type {string} */ memberId) => {
    try {
      const found = await withLoadDeadline(() => api.loadPerson({ listId: onList, memberId }));
      if (found?.id === memberId && Number.isSafeInteger(found.revision)) return { row: { ...found, name: waitingFor, onLaterPage: true } };
    } catch (error) {
      if (error?.code !== "42501") return { notice: { key: "updateNotOpened", vars: { name: waitingFor }, again: memberId } };
    }
    return { gone: true, notice: { key: "updateGone" } };
  }, [api, waitingFor]);
  const updateSelection = useCallback((nextListId, nextQuery) => {
    const nextGen = selectionRef.current.gen + 1;
    selectionRef.current = { listId: nextListId, query: nextQuery, gen: nextGen };
  }, []);
  // Editor lifetime is shorter than authorization lifetime. A late denial from
  // any editor in this visit still clears its replacement, but a disposed
  // account/org/session visit cannot revoke a newer one.
  const revoke = useCallback(() => {
    if (!visit.capture().isCurrent() || revoked.current) return;
    revoked.current = true; dropForms("people:"); visit.invalidate(); listLane.invalidate(); pageLane.invalidate();
    updateSelection(null, { ...EMPTY_FILTERS, cursor: null });
    setPhase("revoked"); setLists(null); setListId(null); setPage(null); setPerson(null); setHistoryPerson(null); setNotice(null); setAddAlertKey(null);
  }, [visit, listLane, pageLane, updateSelection, dropForms]);
  const handleAddDenied = useCallback(async ({ deniedListId, startedGen, visitTicket }) => {
    if (revoked.current || !visitTicket.isCurrent()) return;
    const activeListId = selectionRef.current.listId;
    const activeQuery = selectionRef.current.query;
    const switched = activeListId !== deniedListId || selectionRef.current.gen !== startedGen;
    // Retire all in-flight list/page/search responses and clear protected cards,
    // selector options, drafts and timeline immediately before reauthorizing.
    const listRecheck = listLane.begin();
    const pageRecheck = pageLane.begin();
    setLists(null); setPage(null); setPerson(null); setHistoryPerson(null); setNotice(null); setAddAlertKey(null); setPhase("loading");
    try {
      const freshLists = await api.loadLists();
      if (!listRecheck.isCurrent() || !pageRecheck.isCurrent() || !visitTicket.isCurrent() || revoked.current) return;
      const listArray = Array.isArray(freshLists) ? freshLists : [];
      if (!listArray.some((item) => item.id === deniedListId)) { revoke(); return; }
      // Never publish list A's page under selected list B: if the user switched
      // lists before the denial arrived, reauthorize the current selection.
      const targetListId = switched ? activeListId : deniedListId;
      if (!targetListId || !listArray.some((item) => item.id === targetListId)) { revoke(); return; }
      const freshPage = await api.loadPage({ listId: targetListId, ...activeQuery });
      if (!listRecheck.isCurrent() || !pageRecheck.isCurrent() || !visitTicket.isCurrent() || revoked.current) return;
      if (selectionRef.current.listId !== targetListId) return;
      setLists(listArray);
      setListId(targetListId);
      setPage(freshPage);
      setPhase("ready");
      setAddAlertKey(!switched && selectionRef.current.gen === startedGen ? "addMemberOutOfScope" : null);
    } catch (checkError) {
      if (denied(checkError)) { revoke(); return; }
      if (!listRecheck.isCurrent() || !pageRecheck.isCurrent() || !visitTicket.isCurrent() || revoked.current) return;
      updateSelection(null, { ...EMPTY_FILTERS, cursor: null });
      setLists(null); setListId(null); setPage(null); setPerson(null); setHistoryPerson(null); setAddAlertKey(null); setPhase("error");
    }
  }, [api, listLane, pageLane, revoke, updateSelection]);
  useEffect(() => {
    if (!available || revoked.current) return undefined;
    let live = true;
    const request = listLane.begin();
    pageLane.invalidate();
    const resetQuery = { ...EMPTY_FILTERS, cursor: null };
    updateSelection(null, resetQuery);
    setPhase("loading"); setPage(null); setPerson(null); setHistoryPerson(null); setLists(null); setListId(null); setAddAlertKey(null);
    Promise.resolve().then(() => api.loadLists()).then((result) => {
      if (!live || !request.isCurrent()) return;
      const waitingList = result.find((item) => item.id === waiting.current?.[0]);
      if (waiting.current && !waitingList) { dropForms(`people:${waiting.current[0]}:`); waiting.current = null; setNotice({ key: "updateGone" }); }
      const firstId = (waitingList ?? result[0])?.id ?? null;
      const freshQuery = { ...EMPTY_FILTERS, cursor: null };
      updateSelection(firstId, freshQuery);
      setLists(result); setListId(firstId); setQuery(freshQuery);
      if (result.length === 0) setPhase("ready");
    }).catch((error) => { if (denied(error)) revoke(); else if (live && request.isCurrent()) { updateSelection(null, resetQuery); setPhase("error"); setLists(null); setListId(null); } });
    return () => { live = false; };
  }, [api, available, attempt, listLane, pageLane, revoke, updateSelection, dropForms]);
  useEffect(() => {
    if (!listId || revoked.current) return undefined;
    let live = true;
    const request = pageLane.begin();
    setPhase("loading"); setPage(null); setPerson(null); setHistoryPerson(null);
    Promise.resolve().then(() => api.loadPage({ listId, ...query })).then(async (result) => {
      const current = () => live && request.isCurrent() && selectionRef.current.listId === listId;
      const memberId = current() && waiting.current?.[0] === listId ? waiting.current[1] : null;
      const row = memberId && result.people.find((item) => item.id === memberId);
      const opened = memberId && !row ? await openFromLaterPage(listId, memberId) : { row };
      if (!current()) return;
      waiting.current = null;
      setPage(result); setPhase("ready");
      if (opened.gone) dropForms(`people:${listId}:${memberId}`);
      if (opened.row) setPerson(opened.row);
      if (opened.notice) setNotice(opened.notice);
    }).catch((error) => { if (denied(error)) revoke(); else if (live && request.isCurrent()) { setPage(null); setPhase("error"); } });
    return () => { live = false; };
  }, [api, listId, query, pageLane, revoke, openFromLaterPage, dropForms]);
  // The page is read again after an answer, which takes the pressed button
  // away, so focus goes to the answer.
  useEffect(() => { if (notice) noticeRef.current?.focus(); }, [notice]);
  // An update sent before the person left this form was stored: close the form
  // that came back with it, and read the page again for the new revision.
  useKeptAgain("people:", ({ name, stored, done }) => {
    if (!stored || revoked.current) return;
    // Stored before the page could open it again: nothing waits any more.
    if (done && waiting.current && name === `people:${waiting.current.join(":")}`) waiting.current = null;
    if (person && name !== `people:${listId}:${person.id}`) { pageIsOld.current = true; return; }
    if (person) { setPerson(null); setNotice({ key: "saved" }); }
    if (listId) readPageAgain();
  });
  if (!available) return <p role="status">{t("unavailable")}</p>;
  if (revoked.current || phase === "revoked") return <OrganizerPeopleCards status="revoked" />;
  const readPageAgain = () => { pageIsOld.current = false; const nextQuery = { ...query }; updateSelection(listId, nextQuery); setQuery(nextQuery); };
  const cancel = () => {
    setPerson(null);
    if (pageIsOld.current) { readPageAgain(); listChoice.current?.focus(); }
    else (activeEdit.current?.isConnected ? activeEdit.current : listChoice.current)?.focus();
  };
  const edit = (row) => { activeEdit.current = document.activeElement; setHistoryPerson(null); setPerson(row); setNotice(null); setAddAlertKey(null); };
  const closeHistory = () => { setHistoryPerson(null); activeHistory.current?.focus(); };
  const options = list?.stages.map((stage) => ({ value: stage.id, label: stageName(stage, lang) })) ?? [];
  const people = page?.people.map((row) => ({ ...row, timeZone: row.timeZone ?? list?.timeZone, stage: options.find((stage) => stage.value === row.stageId)?.label ?? null })) ?? [];
  const noticeText = notice ? t(notice.key, notice.vars) : null;
  return <div className="organizing-workspace">
    {lists?.length > 0 && <div className="organizing-workspace__list">
      <label htmlFor={`${id}-list`}>{t("chooseList")}</label>
      <select ref={listChoice} id={`${id}-list`} value={listId ?? ""} onChange={(event) => { const nextListId = event.target.value; const nextQuery = { ...EMPTY_FILTERS, cursor: null }; updateSelection(nextListId, nextQuery); setPage(null); setPerson(null); setHistoryPerson(null); setNotice(null); setAddAlertKey(null); setPhase("loading"); setListId(nextListId); setQuery(nextQuery); }}>
        {lists.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
      </select>
      {list && <p>{t("selectedList", { name: list.name })}</p>}
      {list?.timeZone && <p>{t("zone", { zone: zonePlaceLabel(list.timeZone, lang) })}</p>}
    </div>}
    {noticeText && <div className="organizing-workspace__notice">
      <p ref={noticeRef} tabIndex={-1} role="status">{noticeText}</p>
      {notice.person && phase === "ready" && !person && <Button variant="secondary" onClick={() => edit(notice.person)}>{t("updatePerson", { name: notice.person.name })}</Button>}
      {notice.again && phase === "ready" && !person && <Button variant="secondary" onClick={() => { waiting.current = [listId, notice.again]; setNotice(null); readPageAgain(); }}>{t("updatePerson", { name: notice.vars.name })}</Button>}
    </div>}
    {lists?.length === 0 && phase === "ready" ? <p role="status">{t("noLists")}</p> : <OrganizerPeopleCards
      people={people} goal={page?.goal ?? null} filterCounts={page?.filterCounts ?? null} status={phase} onRetry={() => setAttempt((value) => value + 1)}
      page={{ filters: query, chapters: list?.chapters ?? [], stages: options, first: query.cursor === null, hasMore: Boolean(page?.nextCursor), onFiltersChange: (filters) => { const nextQuery = { ...filters, cursor: null }; updateSelection(listId, nextQuery); setPage(null); setPerson(null); setHistoryPerson(null); setAddAlertKey(null); setPhase("loading"); setQuery(nextQuery); }, onNext: () => { const nextQuery = { ...query, cursor: page.nextCursor }; updateSelection(listId, nextQuery); setPage(null); setPhase("loading"); setQuery(nextQuery); }, onFirst: () => { const nextQuery = { ...query, cursor: null }; updateSelection(listId, nextQuery); setPage(null); setPhase("loading"); setQuery(nextQuery); } }}
      onEdit={edit}
      onHistory={supportsHistory ? (row) => { activeHistory.current = document.activeElement; setPerson(null); setHistoryPerson(row); setNotice(null); setAddAlertKey(null); } : undefined} />}
    {person && phase === "ready" && <CurrentPersonEditor key={`${list.id}:${person.id}`} api={api} list={list} person={person} onCancel={cancel} onRevoked={revoke} onSaved={(contact) => { if (revoked.current) return; setPerson(null); setNotice({ key: contact ? "contactSaved" : "saved" }); readPageAgain(); }} />}
    {supportsHistory && historyPerson && phase === "ready" && <PersonHistoryPanel key={`history:${list.id}:${historyPerson.id}`} api={api} list={list} person={historyPerson} visit={visit} onClose={closeHistory} onRevoked={revoke} />}
    {supportsAdd && list && phase === "ready" && <AddMemberPanel key={`add:${list.id}`} api={api} list={list} onPage={people} onOpen={edit} visit={visit} pageLane={pageLane} selectionGen={selectionRef.current.gen} alertKey={addAlertKey} onClearAlert={() => setAddAlertKey(null)} onRevoked={revoke} onAddDenied={handleAddDenied} onAdded={(name, row) => {
      if (revoked.current) return;
      setAddAlertKey(null);
      // A record that was changed before belongs to somebody who was on the list
      // already. Pages are ordered by member ID, so the person may be on another
      // page: the answer itself opens their record.
      setNotice({ key: row?.revision > 1 ? "addMemberListed" : "addMemberSuccess", vars: { name },
        person: Number.isSafeInteger(row?.revision) ? { ...row, name, timeZone: list.timeZone } : null });
      // An update that is open keeps its text; the page is read again after it.
      if (person) pageIsOld.current = true; else readPageAgain();
    }} />}
  </div>;
}
