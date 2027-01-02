import { useCallback, useEffect, useId, useRef, useState } from "react";
import { Button } from "../../components/Button.jsx";
import { zonePlaceLabel } from "../../lib/groupTimeZoneModel.js";
import { BusyInput } from "../../components/BusyControls.jsx";
import { useLang } from "../../lib/LanguageContext.jsx";
import { organizerPeopleT } from "../../lib/i18n/organizerPeople.js";
import { saveMayHaveLanded } from "../../lib/lostReply.js";
import { formatGroupMoment } from "../../lib/i18n/zonedDates.js";
import { sharedDemoPracticeRefusalKey } from "../../lib/rpcErrorText.js";
import { useRequestGeneration } from "../../lib/useRequestGeneration.js";
import { keepTypedSetup } from "./unsavedDraft.js";
import "./organizerPeopleWorkspace.css";
import SpokenMessage from "../../components/SpokenMessage.jsx";

const denied = (error) => error?.code === "42501" || error?.status === 401 || error?.status === 403;
const freshList = (chapterId) => ({ id: null, revision: null, name: "", chapterId, stages: [], goal: null });

function ListSetupEditor({ api, list, chapters, onSaved, onArchived, onRevoked }) {
  const { lang } = useLang();
  const t = (key, vars) => organizerPeopleT(lang, key, vars);
  const id = useId();
  const [draft, setDraft] = useState(list);
  // The values the form was last filled with: what differs from them was typed.
  const [base, setBase] = useState(list);
  const [revision, setRevision] = useState(list.revision);
  const [unsavedDraft, setUnsavedDraft] = useState(null);
  const [currentChapters, setCurrentChapters] = useState(chapters);
  const [pending, setPending] = useState(false);
  const [errorKey, setErrorKey] = useState(null);
  const [conflict, setConflict] = useState(false);
  const [confirmArchive, setConfirmArchive] = useState(false);
  const lock = useRef(false); const retry = useRef(null); const live = useRef(false);
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  const chapter = currentChapters.find((item) => item.id === draft.chapterId);
  const goal = draft.goal;
  const invalidGoal = goal && (!Number.isSafeInteger(Number(goal.target)) || Number(goal.target) < 1 || !goal.startOn || !goal.endOn || goal.endOn < goal.startOn || !chapter?.timeZone);
  const invalid = !draft.name.trim() || !chapter || draft.stages.some((stage) => !stage.en.trim() || !stage.es.trim());
  const reason = conflict ? "setupConflict" : invalidGoal ? "invalidGoal" : invalid ? "invalidSetup" : null;
  const changeGoal = (key, value) => setDraft({ ...draft, goal: { ...goal, [key]: value } });
  const canArchive = Boolean(list.id && typeof api?.archiveList === "function");
  async function save() {
    if (lock.current || reason) return;
    lock.current = true; setPending(true); setErrorKey(null);
    const payload = { id: list.id, expectedRevision: revision, name: draft.name.trim(), chapterId: draft.chapterId,
      stages: draft.stages.map((stage) => ({ id: stage.id, en: stage.en.trim(), es: stage.es.trim() })),
      goal: goal ? { target: Number(goal.target), startOn: goal.startOn, endOn: goal.endOn, timeZone: chapter.timeZone } : null };
    const signature = JSON.stringify(payload);
    if (retry.current?.signature !== signature) retry.current = { signature, requestId: crypto.randomUUID() };
    try {
      const result = await api.saveSetup({ ...payload, requestId: retry.current.requestId });
      if (live.current) onSaved(result);
    } catch (error) {
      if (sharedDemoPracticeRefusalKey(error)) { if (live.current) setErrorKey("practiceOnly"); }
      else if (denied(error)) onRevoked();
      else if (!live.current) return;
      else if (error?.code === "PT409") { setConflict(true); setErrorKey("setupConflict"); }
      else setErrorKey(error?.code === "22023" ? "invalidSetup" : saveMayHaveLanded(error) ? "saveUnconfirmed" : "saveFailed");
    } finally { lock.current = false; if (live.current) setPending(false); }
  }
  async function reload() {
    if (lock.current) return;
    lock.current = true; setPending(true); setErrorKey(null);
    try {
      const result = await api.loadSetup();
      const current = result.lists.find((item) => item.id === list.id);
      if (!current || current.chapterId !== draft.chapterId || !Number.isSafeInteger(current.revision)) { onRevoked(); return; }
      if (!live.current) return;
      // Revision and values advance together. The user's previous input is a
      // separate, read-only draft, never an implicit replacement of current data.
      setUnsavedDraft((previous) => ({ draft: keepTypedSetup(previous?.draft, draft, base), chapter }));
      setDraft(current); setBase(current); setCurrentChapters(result.chapters);
      setRevision(current.revision); setConflict(false); retry.current = null;
    } catch (error) { if (denied(error)) onRevoked(); else if (live.current) setErrorKey("reloadFailed"); }
    finally { lock.current = false; if (live.current) setPending(false); }
  }
  async function archive() {
    if (lock.current || !canArchive) return;
    lock.current = true; setPending(true); setErrorKey(null);
    try {
      const result = await api.archiveList({ listId: list.id });
      if (live.current) onArchived(result);
    } catch (error) {
      if (sharedDemoPracticeRefusalKey(error)) { if (live.current) setErrorKey("practiceOnly"); }
      else if (denied(error)) onRevoked();
      else if (live.current) setErrorKey("archiveListFailed");
    } finally { lock.current = false; if (live.current) setPending(false); }
  }
  return <><form className="organizing-workspace__editor" onSubmit={(event) => { event.preventDefault(); void save(); }}>
    <div className="organizing-workspace__fields">
      {unsavedDraft && <p role="status">{t("freshValues")}</p>}
      <label htmlFor={`${id}-name`}>{t("listName")}</label>
      <BusyInput id={`${id}-name`} value={draft.name} maxLength={120} pending={pending} onChange={(event) => setDraft({ ...draft, name: event.target.value })} aria-describedby={`${id}-limits`} />
      {list.id ? <p>{chapter?.name}</p> : <><label htmlFor={`${id}-chapter`}>{t("chapter")}</label><select id={`${id}-chapter`} value={draft.chapterId} disabled={pending} onChange={(event) => setDraft({ ...draft, chapterId: event.target.value })}>{currentChapters.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></>}
      {chapter?.timeZone && <p>{t("zone", { zone: zonePlaceLabel(chapter.timeZone, lang) })}</p>}
      <p id={`${id}-limits`}>{t("stageLimit")}</p>
      {draft.stages.length === 0 && <p>{t("noStages")}</p>}
      {draft.stages.map((stage, index) => <fieldset key={stage.id ?? stage.key} className="organizing-workspace__stage"><legend>{t("stage")} {index + 1}</legend>
        {[['en', 'stageEnglish'], ['es', 'stageSpanish']].map(([language, label]) => <div key={language}><label htmlFor={`${id}-${index}-${language}`}>{t(label, { number: index + 1 })}</label><BusyInput id={`${id}-${index}-${language}`} value={stage[language]} maxLength={80} pending={pending} aria-describedby={`${id}-limits`} onChange={(event) => setDraft({ ...draft, stages: draft.stages.map((item, position) => position === index ? { ...item, [language]: event.target.value } : item) })} /></div>)}
        {!stage.id && <Button variant="text" pending={pending} onClick={() => setDraft({ ...draft, stages: draft.stages.filter((_, position) => position !== index) })}>{t("removeNewStage", { number: index + 1 })}</Button>}
      </fieldset>)}
      <Button variant="secondary" pending={pending} onClick={() => setDraft({ ...draft, stages: [...draft.stages, { id: null, key: crypto.randomUUID(), en: "", es: "" }] })}>{t("addStage")}</Button>
      <label className="organizing-workspace__check"><BusyInput type="checkbox" checked={Boolean(goal)} pending={pending} onChange={(event) => setDraft({ ...draft, goal: event.target.checked ? { target: "", startOn: "", endOn: "" } : null })} />{t("setGoal")}</label>
      {goal && <fieldset className="organizing-workspace__fields"><legend>{t("goal")}</legend>
        <p>{t("goalMeaning")}</p>
        <label htmlFor={`${id}-target`}>{t("goalTarget")}</label><BusyInput id={`${id}-target`} type="number" min={1} step={1} value={goal.target} pending={pending} onChange={(event) => changeGoal("target", event.target.value)} />
        <label htmlFor={`${id}-start`}>{t("goalStart")}</label><BusyInput id={`${id}-start`} type="date" value={goal.startOn} pending={pending} onChange={(event) => changeGoal("startOn", event.target.value)} />
        <label htmlFor={`${id}-end`}>{t("goalEnd")}</label><BusyInput id={`${id}-end`} type="date" value={goal.endOn} pending={pending} onChange={(event) => changeGoal("endOn", event.target.value)} />
      </fieldset>}
      {errorKey && <p role="alert">{t(errorKey)}</p>}
      <div className="organizing-workspace__actions"><Button type="submit" pending={pending} disabled={Boolean(reason)} disabledReason={reason ? t(reason) : undefined}>{t(list.id ? "saveSetup" : "createList")}</Button>
        {conflict && <Button variant="secondary" pending={pending} onClick={() => { void reload(); }}>{t("setupReload")}</Button>}
        {canArchive && !confirmArchive && <Button variant="destructive" pending={pending} onClick={() => setConfirmArchive(true)}>{t("archiveList")}</Button>}
      </div>
      {canArchive && confirmArchive && <div className="organizing-workspace__confirm" role="group" aria-label={t("archiveList")}>
        <p>{t("archiveListConfirmPrompt")}</p>
        <div className="organizing-workspace__actions">
          <Button variant="destructive" pending={pending} onClick={() => { void archive(); }}>{t("archiveListConfirm")}</Button>
          <Button variant="text" pending={pending} onClick={() => setConfirmArchive(false)}>{t("cancel")}</Button>
        </div>
      </div>}
    </div>
  </form>
    {unsavedDraft && <aside className="organizing-workspace__draft" aria-label={t("unsavedDraft")}>
      <h3>{t("unsavedDraft")}</h3>
      <dl>
        <div><dt>{t("listName")}</dt><dd>{unsavedDraft.draft.name}</dd></div>
        <div><dt>{t("chapter")}</dt><dd>{unsavedDraft.chapter?.name}</dd></div>
        <div><dt>{t("goal")}</dt><dd>{unsavedDraft.draft.goal ? <>{unsavedDraft.draft.goal.target} · {t("goalStart")}: {unsavedDraft.draft.goal.startOn} · {t("goalEnd")}: {unsavedDraft.draft.goal.endOn} · {zonePlaceLabel(unsavedDraft.chapter?.timeZone, lang)}</> : t("noGoal")}</dd></div>
      </dl>
      {unsavedDraft.draft.stages.map((stage, index) => <p key={stage.id ?? stage.key}>{t("stageEnglish", { number: index + 1 })}: {stage.en}<br />{t("stageSpanish", { number: index + 1 })}: {stage.es}</p>)}
    </aside>}
  </>;
}

function ArchivePolicyPanel({ api, setupLane, onRevoked }) {
  const { lang } = useLang();
  const t = (key, vars) => organizerPeopleT(lang, key, vars);
  const id = useId();
  const [phase, setPhase] = useState("loading");
  const [years, setYears] = useState("3");
  const [confirm, setConfirm] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const [pending, setPending] = useState(false);
  const [saved, setSaved] = useState(false);
  const [errorKey, setErrorKey] = useState(null);
  const [attempt, setAttempt] = useState(0);
  const live = useRef(false);
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  useEffect(() => {
    let active = true;
    const request = setupLane.capture();
    setPhase("loading"); setErrorKey(null);
    Promise.resolve().then(() => api.loadArchivePolicy()).then((result) => {
      if (!active || !request.isCurrent()) return;
      setYears(String(result?.years ?? 3));
      setConfirm(Boolean(result?.confirmed));
      setConfirmed(Boolean(result?.confirmed));
      setPhase("ready");
    }).catch((error) => {
      if (denied(error)) onRevoked();
      else if (active && request.isCurrent()) setPhase("error");
    });
    return () => { active = false; };
  }, [api, setupLane, attempt, onRevoked]);
  const parsed = Number(years);
  const invalidYears = !Number.isSafeInteger(parsed) || parsed < 1 || parsed > 7;
  async function save(event) {
    event.preventDefault();
    if (pending || invalidYears) return;
    const request = setupLane.capture();
    setPending(true); setErrorKey(null); setSaved(false);
    try {
      const result = await api.saveArchivePolicy({ years: parsed, confirm });
      if (!live.current || !request.isCurrent()) return;
      setYears(String(result?.years ?? parsed));
      setConfirm(Boolean(result?.confirmed));
      setConfirmed(Boolean(result?.confirmed));
      setSaved(true);
    } catch (error) {
      if (sharedDemoPracticeRefusalKey(error)) { if (live.current && request.isCurrent()) setErrorKey("practiceOnly"); }
      else if (denied(error)) onRevoked();
      else if (live.current && request.isCurrent()) setErrorKey(error?.code === "22023" ? "archivePolicyInvalid" : "saveFailed");
      // A refusal always has a code, so this is only a reply that never came.
      if (saveMayHaveLanded(error) && live.current && request.isCurrent()) setErrorKey("saveUnconfirmed");
    } finally {
      if (live.current) setPending(false);
    }
  }
  return <section className="organizing-workspace__editor" aria-labelledby={`${id}-title`}>
    <h3 id={`${id}-title`}>{t("archivePolicyTitle")}</h3>
    <p>{t("archivePolicyBody")}</p>
    {phase === "loading" && <p role="status">{t("archivePolicyLoading")}</p>}
    {phase === "error" && <div className="organizing-workspace__actions">
      <p role="alert">{t("archivePolicyFailed")}</p>
      <Button variant="secondary" onClick={() => setAttempt((value) => value + 1)}>{t("retry")}</Button>
    </div>}
    {phase === "ready" && <form className="organizing-workspace__fields" onSubmit={(event) => { void save(event); }}>
      <p role="status">{t(confirmed ? "archivePolicyOn" : "archivePolicyOff")}</p>
      <label htmlFor={`${id}-years`}>{t("archivePolicyYears")}</label>
      <BusyInput id={`${id}-years`} type="number" min={1} max={7} step={1} value={years} pending={pending} onChange={(event) => { setYears(event.target.value); setSaved(false); }} />
      <label className="organizing-workspace__check"><BusyInput type="checkbox" checked={confirm} pending={pending} onChange={(event) => { setConfirm(event.target.checked); setSaved(false); }} />{t("archivePolicyConfirm")}</label>
      {errorKey && <p role="alert">{t(errorKey)}</p>}
      {saved && <SpokenMessage>{t("archivePolicySaved")}</SpokenMessage>}
      <div className="organizing-workspace__actions">
        <Button type="submit" variant="secondary" pending={pending} disabled={invalidYears} disabledReason={invalidYears ? t("archivePolicyInvalid") : undefined}>{t("archivePolicySave")}</Button>
      </div>
    </form>}
  </section>;
}

function ArchiveHoldPanel({ api, listId, timeZone, visit, setupLane, alertKey, onClearAlert, onHoldDenied, onRevoked }) {
  const { lang } = useLang();
  const t = (key, vars) => organizerPeopleT(lang, key, vars);
  const id = useId();
  const [query, setQuery] = useState("");
  const [results, setResults] = useState(null);
  const [searching, setSearching] = useState(false);
  const [selectedMember, setSelectedMember] = useState(null);
  const [hold, setHold] = useState(null);
  const [pending, setPending] = useState(false);
  const [noticeKey, setNoticeKey] = useState(null);
  const [errorKey, setErrorKey] = useState(null);
  const live = useRef(false);
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  const trimmed = query.trim();
  const tooShort = trimmed.length < 2;
  const matchesMember = (record, memberId) => Boolean(record && record.listId === listId && record.memberId === memberId);
  const matchedHold = selectedMember && matchesMember(hold, selectedMember.userId) ? hold : null;
  const shownErrorKey = errorKey ?? alertKey;
  async function search(event) {
    event.preventDefault();
    if (tooShort || searching) return;
    const request = setupLane.capture();
    setSearching(true); setErrorKey(null); setNoticeKey(null); onClearAlert?.();
    try {
      const rows = await api.searchMembers(trimmed);
      if (!live.current || !request.isCurrent()) return;
      setResults(Array.isArray(rows) ? rows : []);
    } catch (error) {
      if (denied(error)) onRevoked();
      else if (live.current && request.isCurrent()) { setResults(null); setErrorKey("searchFailed"); }
    } finally {
      if (live.current) setSearching(false);
    }
  }
  async function checkHold(member) {
    if (pending) return;
    const visitTicket = visit.capture();
    const request = setupLane.capture();
    setPending(true); setErrorKey(null); setNoticeKey(null); onClearAlert?.(); setSelectedMember(member); setHold(null);
    try {
      const result = await api.loadArchiveHold({ listId, memberId: member.userId });
      if (!live.current || !request.isCurrent()) return;
      if (!matchesMember(result, member.userId)) { setHold(null); setErrorKey("archiveHoldFailed"); return; }
      setHold(result);
    } catch (error) {
      if (live.current) setHold(null);
      if (denied(error)) onHoldDenied(listId, visitTicket);
      else if (live.current && request.isCurrent()) setErrorKey("archiveHoldFailed");
    } finally {
      if (live.current) setPending(false);
    }
  }
  async function toggleHold(nextHeld) {
    if (pending || !matchedHold || !selectedMember) return;
    const visitTicket = visit.capture();
    const request = setupLane.capture();
    setPending(true); setErrorKey(null); setNoticeKey(null); onClearAlert?.();
    try {
      const result = await api.setArchiveHold({ listId, memberId: selectedMember.userId, held: nextHeld });
      if (!live.current || !request.isCurrent()) return;
      if (!matchesMember(result, selectedMember.userId)) { setHold(null); setErrorKey("archiveHoldFailed"); return; }
      setHold(result); setNoticeKey("archiveHoldUpdated");
    } catch (error) {
      if (sharedDemoPracticeRefusalKey(error)) { if (live.current && request.isCurrent()) setErrorKey("practiceOnly"); return; }
      if (live.current) setHold(null);
      if (denied(error)) onHoldDenied(listId, visitTicket);
      else if (live.current && request.isCurrent()) setErrorKey(saveMayHaveLanded(error) ? "holdUnconfirmed" : "archiveHoldFailed");
    } finally {
      if (live.current) setPending(false);
    }
  }
  const placedText = matchedHold?.placedAt ? formatGroupMoment(matchedHold.placedAt, lang, timeZone) : null;
  const releasedText = matchedHold?.releasedAt ? formatGroupMoment(matchedHold.releasedAt, lang, timeZone) : null;
  return <section className="organizing-workspace__editor" aria-labelledby={`${id}-title`}>
    <h3 id={`${id}-title`}>{t("archiveHoldTitle")}</h3>
    <p>{t("archiveHoldBody")}</p>
    <form className="organizing-workspace__fields" onSubmit={(event) => { void search(event); }}>
      <label htmlFor={`${id}-query`}>{t("archiveHoldSearchLabel")}</label>
      <BusyInput id={`${id}-query`} type="search" value={query} placeholder={t("addMemberSearchPlaceholder")} maxLength={100} pending={searching} onChange={(event) => setQuery(event.target.value)} />
      <div className="organizing-workspace__actions">
        <Button type="submit" variant="secondary" pending={searching} disabled={tooShort} disabledReason={tooShort ? t("searchQueryTooShort") : undefined}>{t("searchMembers")}</Button>
      </div>
    </form>
    {shownErrorKey && <p role="alert">{t(shownErrorKey)}</p>}
    {noticeKey && <SpokenMessage>{t(noticeKey)}</SpokenMessage>}
    {results && results.length === 0 && <SpokenMessage>{t("searchEmpty")}</SpokenMessage>}
    {results && results.length > 0 && <ul className="organizing-workspace__results">
      {results.map((member) => <li key={member.userId}>
        <span><strong>{member.fullName}</strong>{member.chapterName ? ` · ${member.chapterName}` : ""}</span>
        <Button variant="secondary" pending={pending && selectedMember?.userId === member.userId} disabled={pending && selectedMember?.userId !== member.userId} disabledReason={t("actionWaiting")} onClick={() => { void checkHold(member); }}>{t("archiveHoldCheckButton", { name: member.fullName })}</Button>
      </li>)}
    </ul>}
    {matchedHold && <div className="organizing-workspace__draft">
      <SpokenMessage>{t(matchedHold.held ? "archiveHoldStatusHeld" : "archiveHoldStatusClear", { name: selectedMember.fullName })}</SpokenMessage>
      {placedText && <p>{t("archiveHoldPlacedAt", { time: placedText })}</p>}
      {releasedText && <p>{t("archiveHoldReleasedAt", { time: releasedText })}</p>}
      <div className="organizing-workspace__actions">
        {matchedHold.held
          ? <Button variant="destructive" pending={pending} onClick={() => { void toggleHold(false); }}>{t("archiveHoldRelease")}</Button>
          : <Button variant="secondary" pending={pending} onClick={() => { void toggleHold(true); }}>{t("archiveHoldPlace")}</Button>}
      </div>
    </div>}
  </section>;
}

/** Configuration only: api.loadSetup/saveSetup/archiveList/archivePolicy/archiveHold
 * must enforce organization-admin authority independently of Coordinator content
 * rights. No person reader is accepted or invoked.
 * saveSetup returns refreshed {chapters, lists, savedListId}; new lists contain
 * no people, default stages or default goal. Server validates zone and revision.
 */
export function OrganizerPeopleSetup({ api, scopeKey }) {
  return <SetupVisit key={scopeKey} api={api} scopeKey={scopeKey} />;
}

function SetupVisit({ api, scopeKey }) {
  const { lang } = useLang(); const t = (key, vars) => organizerPeopleT(lang, key, vars);
  const id = useId(); const [data, setData] = useState(null); const [phase, setPhase] = useState("loading");
  const [selected, setSelected] = useState(""); const [attempt, setAttempt] = useState(0); const [noticeKey, setNoticeKey] = useState(null);
  const [holdAlertKey, setHoldAlertKey] = useState(null);
  const [resetEpoch, setResetEpoch] = useState(0);
  const [pendingRecheck, setPendingRecheck] = useState(null);
  const intendedSelectionRef = useRef("");
  const pendingDeniedIdsRef = useRef(new Set());
  const visit = useRequestGeneration(scopeKey);
  const setupLane = useRequestGeneration(scopeKey);
  const revoked = useRef(false);
  const available = Boolean(api?.loadSetup && api?.saveSetup);
  const supportsPolicy = typeof api?.loadArchivePolicy === "function" && typeof api?.saveArchivePolicy === "function";
  const supportsHold = typeof api?.loadArchiveHold === "function" && typeof api?.setArchiveHold === "function" && typeof api?.searchMembers === "function";
  const revoke = useCallback(() => {
    if (!visit.capture().isCurrent() || revoked.current) return;
    revoked.current = true; visit.invalidate(); setupLane.invalidate();
    intendedSelectionRef.current = "";
    pendingDeniedIdsRef.current.clear();
    setPendingRecheck(null);
    setResetEpoch((value) => value + 1);
    setData(null); setPhase("revoked"); setSelected(""); setNoticeKey(null); setHoldAlertKey(null);
  }, [visit, setupLane]);
  const handleHoldDenied = useCallback((deniedListId, visitTicket) => {
    if (revoked.current || !visitTicket.isCurrent()) return;
    // Immediately retire all outstanding setup/policy/search/hold responses and
    // commit a cleared loading render (incrementing resetEpoch) BEFORE starting
    // api.loadSetup() in the effect below, so React can never batch loading and
    // same-revision ready into one commit that preserves old draft/hold state.
    // Keep intendedSelectionRef intact across overlapping refusals.
    const request = setupLane.begin();
    pendingDeniedIdsRef.current.add(deniedListId);
    const deniedListIds = [...pendingDeniedIdsRef.current];
    const restoreListId = intendedSelectionRef.current;
    setResetEpoch((value) => value + 1);
    setPhase("loading"); setData(null); setSelected(""); setNoticeKey(null); setHoldAlertKey(null);
    setPendingRecheck({ deniedListIds, restoreListId, request, visitTicket });
  }, [setupLane]);
  useEffect(() => {
    if (!pendingRecheck || revoked.current) return undefined;
    const { deniedListIds, restoreListId, request, visitTicket } = pendingRecheck;
    if (!request.isCurrent() || !visitTicket.isCurrent()) return undefined;
    let live = true;
    Promise.resolve().then(() => api.loadSetup()).then((fresh) => {
      if (!live || !request.isCurrent() || !visitTicket.isCurrent() || revoked.current) return;
      const freshLists = Array.isArray(fresh?.lists) ? fresh.lists : [];
      if (!deniedListIds.every((idCandidate) => freshLists.some((item) => item.id === idCandidate))) { revoke(); return; }
      const nextSelected = restoreListId === ""
        ? ""
        : freshLists.some((item) => item.id === restoreListId) ? restoreListId : deniedListIds[deniedListIds.length - 1];
      const showRefusal = Boolean(nextSelected) && deniedListIds.includes(nextSelected);
      pendingDeniedIdsRef.current.clear();
      intendedSelectionRef.current = nextSelected;
      setPendingRecheck(null);
      setData(fresh);
      setSelected(nextSelected);
      setPhase("ready");
      setHoldAlertKey(showRefusal ? "archiveHoldUnavailable" : null);
    }).catch((checkError) => {
      if (denied(checkError)) { revoke(); return; }
      if (!live || !request.isCurrent() || !visitTicket.isCurrent() || revoked.current) return;
      pendingDeniedIdsRef.current.clear();
      setPendingRecheck(null);
      setData(null); setSelected(""); setNoticeKey(null); setHoldAlertKey(null); setPhase("error");
    });
    return () => { live = false; };
  }, [pendingRecheck, api, revoke]);
  useEffect(() => {
    if (!available || revoked.current) return undefined;
    const request = setupLane.begin();
    let live = true;
    intendedSelectionRef.current = "";
    pendingDeniedIdsRef.current.clear();
    setPendingRecheck(null);
    setResetEpoch((value) => value + 1);
    setPhase("loading"); setData(null); setSelected(""); setNoticeKey(null); setHoldAlertKey(null);
    Promise.resolve().then(() => api.loadSetup()).then((result) => {
      if (!live || !request.isCurrent()) return;
      const firstId = result.lists[0]?.id ?? "";
      intendedSelectionRef.current = firstId;
      setData(result); setSelected(firstId); setPhase("ready");
    }).catch((error) => { if (denied(error)) revoke(); else if (live && request.isCurrent()) setPhase("error"); });
    return () => { live = false; };
  }, [api, available, attempt, setupLane, revoke]);
  if (!available) return <p role="status">{t("unavailable")}</p>;
  const activeList = data?.lists.find((list) => list.id === selected) ?? null;
  return <section className="organizing-workspace" aria-labelledby={`${id}-title`}>
    <h2 id={`${id}-title`}>{t("setupTitle")}</h2><p>{t("setupAccess")}</p>
    {phase !== "ready" ? <><SpokenMessage urgent={phase === "error"}>{t(phase === "revoked" ? "setupRevoked" : phase === "error" ? "setupFailed" : "setupLoading")}</SpokenMessage>{phase === "error" && <Button variant="secondary" onClick={() => setAttempt((value) => value + 1)}>{t("retry")}</Button>}</> : data.chapters.length === 0 ? <p role="status">{t("noChapters")}</p> : <div key={`setup:${resetEpoch}`} className="organizing-workspace">
      <div className="organizing-workspace__list"><label htmlFor={`${id}-list`}>{t("chooseList")}</label><select id={`${id}-list`} value={selected} onChange={(event) => { const next = event.target.value; intendedSelectionRef.current = next; setSelected(next); setNoticeKey(null); setHoldAlertKey(null); }}><option value="">{t("newList")}</option>{data.lists.map((list) => <option key={list.id} value={list.id}>{list.name}</option>)}</select></div>
      {activeList && <p>{t("selectedList", { name: activeList.name })}</p>}
      {noticeKey && <SpokenMessage>{t(noticeKey)}</SpokenMessage>}
      <ListSetupEditor key={`${resetEpoch}:${selected}:${activeList?.revision ?? "new"}`} api={api} list={activeList ?? freshList(data.chapters[0].id)} chapters={data.chapters} onRevoked={revoke}
        onSaved={(result) => { if (revoked.current) return; const next = result.savedListId ?? selected ?? ""; intendedSelectionRef.current = next; setData(result); setSelected(next); setNoticeKey("setupSaved"); setHoldAlertKey(null); }}
        onArchived={(result) => { if (revoked.current) return; const next = result.lists[0]?.id ?? ""; intendedSelectionRef.current = next; setData(result); setSelected(next); setNoticeKey("archiveListSaved"); setHoldAlertKey(null); }} />
      {supportsPolicy && <ArchivePolicyPanel key={`policy:${resetEpoch}`} api={api} setupLane={setupLane} onRevoked={revoke} />}
      {supportsHold && activeList && <ArchiveHoldPanel key={`hold:${resetEpoch}:${activeList.id}`} api={api} listId={activeList.id} timeZone={activeList.timeZone} visit={visit} setupLane={setupLane} alertKey={holdAlertKey} onClearAlert={() => setHoldAlertKey(null)} onHoldDenied={handleHoldDenied} onRevoked={revoke} />}
    </div>}
  </section>;
}
