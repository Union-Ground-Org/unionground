import { Fragment, useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useKeptAgain, useKeptEdit, useKeptForm, useKeptScope } from "../../lib/keptDrafts.jsx";
import { useChoiceLoss } from "../../lib/draftChapter.js";
import { Building2, Landmark } from "lucide-react";
import { WorkspaceSection } from "../../components/WorkspacePages.jsx";
import { useLang } from "../../lib/LanguageContext.jsx";
import { PLANE_CARD_CLASS } from "../../lib/staffPlaneStyles.js";
import { LOCAL_PROFILE_FIELDS, UNIT_KINDS } from "./unitsApi.js";
import { announceChapterSetupChanged } from "../../lib/onboardingGuide.js";
import { BusyButton } from "../../components/BusyControls.jsx";
import { KeptClashes } from "../../components/KeptClashes.jsx";
import { runBusyWrite } from "../../lib/busyWrite.js";
import "./unitHeadcounts.css";
import { failedSaveKey } from "../../lib/lostReply.js";
import SpokenMessage from "../../components/SpokenMessage.jsx";

// REQ-UG-CHAPTER-UNITS-WORKSITES-AND-LOCAL-PROFILE-20261030: units
// and worksites inside a chapter (never sibling chapters) with headcounts, and
// the local's own profile, on the admin Organization page. Each card hides
// itself when its API is absent (the fixture demo) and says so when the read
// fails, rather than showing an empty list.

const EMPTY_UNIT = { id: null, chapterId: "", name: "", kind: "unit", headcount: "", headcountBadInput: false };
const MAX_UNIT_NAME_LENGTH = 120;
const MAX_HEADCOUNT = 1_000_000;

function headcountValue(value) {
  const text = String(value ?? "").trim();
  if (!text) return null;
  const number = Number(text);
  return Number.isInteger(number) && number >= 0 && number <= MAX_HEADCOUNT ? number : undefined;
}

// #7663: the server refuses (23514) moving or removing a unit an open
// steward invitation still reserves.
const reservedUnit = (failure) => failure?.code === "23514" && /reserved by an open steward invitation/u.test(String(failure?.message));

// Removing a unit archives it. Each refusal the server names is told
// in the unit's own confirm box (or its archived row), never as a bare failure.
const ARCHIVE_REFUSALS = Object.freeze({
  unit_is_default: "units.archiveDefault",
  unit_is_last: "units.archiveLast",
  unit_has_assignments: "units.archiveAssigned",
  unit_limits_access: "units.archiveScoped",
  unit_not_found: "units.archiveGone",
});
const RESTORE_REFUSALS = Object.freeze({
  unit_name_taken: "units.restoreTaken",
  unit_not_found: "units.restoreGone",
});
// The server refuses a new or changed name with no letter or
// number, or with hidden or text-direction characters (hint name-characters).
const nameCharacters = (failure) => failure?.code === "22023" && failure?.hint === "name-characters";
const archiveError = (failure) => (reservedUnit(failure) ? "units.reserved" : ARCHIVE_REFUSALS[failure?.hint] ?? failedSaveKey(failure, "units.archiveFailed"));
const restoreError = (failure) => RESTORE_REFUSALS[failure?.hint] ?? (failure?.code === "23505" ? "units.restoreTaken" : failedSaveKey(failure, "units.restoreFailed"));

const unitForm = (unit) => ({ ...EMPTY_UNIT, id: unit.id, chapterId: unit.chapterId, name: unit.name, kind: unit.kind, headcount: unit.headcount ?? "" });

function unchangedUnit(row, baseline) {
  return row?.id === baseline.id && row.chapterId === baseline.chapterId && row.chapterName === baseline.chapterName
    && row.name === baseline.name && row.kind === baseline.kind && row.headcount === baseline.headcount;
}

// List replies outlive both the card and a discarded draft. Share them
// only while a write is in flight, keyed by this activation of the keeper.
const writingUnits = new Map();

function listFor(scope) {
  return writingUnits.get(scope) ?? {
    scope, next: 0, confirmed: 0, pending: new Map(), rows: null, current: null, desk: null, reloadArchived: null,
    // Archive page requests, counted here so a stamp means the same on every visit.
    pages: 0,
    knownIds: new Set(),
    // A picker read overtaken by a partial save can still introduce a unit.
    // It cannot replace an existing row or bring a removed one back. Only
    // a subsequent full read or write can do that.
    addNewChoices(rows) {
      const additions = rows.filter((row) => !this.knownIds.has(row.id));
      if (additions.length) this.remember([...this.rows, ...additions]);
      return this.rows;
    },
    // Once the edited row changes or leaves, even a later return to its
    // original values is not evidence that the delayed edit is newest.
    remember(rows) {
      for (const row of rows) this.knownIds.add(row.id);
      for (const change of this.pending.values()) {
        if (change?.baseline && !rows.some((row) => unchangedUnit(row, change.baseline))) change.changed = true;
      }
      this.rows = rows;
    },
    // A later action can leave identical fields (e.g. a restore). Even
    // then, an older edit is not safe to replay against this same ID.
    confirm(order) {
      const change = this.pending.get(order);
      const target = change?.unit ?? change?.baseline;
      for (const [earlier, edit] of this.pending) {
        if (earlier < order && target && edit?.baseline?.id === target.id) edit.changed = true;
      }
      this.confirmed = Math.max(this.confirmed, order);
    },
    // Our own restore, already sent when a list was asked for, explains a unit
    // in both lists. An older list still showing the unit is not its result.
    restoring(id, through) {
      return [...this.pending].some(([order, change]) => order <= through && change?.restored && change.unit.id === id);
    },
    // A read can see an archive or restore before its reply. Only consider
    // changes already requested when this read started. A pre-commit list
    // still showing the old membership must not suppress the real result.
    read(rows, through) {
      for (const [order, change] of this.pending) {
        if (!change?.unit || order > through || order <= this.confirmed) continue;
        if (rows.some((unit) => unit.id === change.unit.id) === change.restored) this.confirm(order);
      }
      this.remember(rows);
    },
  };
}

// Access and Invitations still consume the unit list with the card absent.
export function useDeskUnitList(owner, publish) {
  const scope = `${useKeptScope()}:${owner}`;
  const list = useMemo(() => listFor(scope), [scope]);
  useLayoutEffect(() => {
    list.desk = publish;
    return () => { list.desk = null; };
  }, [list, publish]);
  return list;
}

export function ChapterUnitsCard(props) {
  const scope = useKeptScope();
  const list = useMemo(() => props.unitList ?? listFor(scope), [scope, props.unitList]);
  return <ChapterUnits key={list.scope} {...props} list={list} />;
}

function ChapterUnits({ list, api, chapters = [], onNotice = () => {}, onUnitsChange = null }) {
  const { t, lang } = useLang();
  const formId = useId();
  function beginWrite(change = null) {
    writingUnits.set(list.scope, list);
    list.next += 1;
    list.pending.set(list.next, { ...change, asked: asking() });
    return list.next;
  }
  function endWrite(order) {
    list.pending.delete(order);
    if (!list.pending.size) writingUnits.delete(list.scope);
  }
  const [units, setUnits] = useState(null);
  const [failed, setFailed] = useState(false);
  const [form, setForm] = useState(EMPTY_UNIT);
  // The chapter an untouched pick stands for, fixed by the first word. It is no
  // field of the form, so words typed and taken out again leave nothing unsaved.
  const [standing, setStanding] = useState("");
  const chapterLoss = useChoiceLoss();
  // What is typed here stays over a menu press, and Edit on another unit asks
  // before it takes the form (lib/keptDrafts.jsx).
  const listed = form.id ? units?.find((unit) => unit.id === form.id) : null;
  // The same save can span several visits. A draft left before the answer
  // needs the submitted row as its new baseline only if that save landed.
  const pending = useRef(null);
  const [waitingFor, setWaitingFor] = useState(null);
  function resume(save) {
    if (save?.stored) kept.saved(save.form);
    else if (save && kept.saving) {
      pending.current = save;
      setWaitingFor(save.form.id);
    }
  }
  const label = (value) => (value.name.trim() ? t("leave.quoted", { text: value.name.trim() }) : t("leave.unit"));
  const kept = useKeptEdit("unit:form", form, setForm, label, {
    // On a return, a list can show our write before its reply. Let the
    // reply establish the baseline before merging list changes into it.
    saved: listed && listed.id !== waitingFor ? unitForm(listed) : null,
    carry: {
      read: () => ({ standing, lost: chapterLoss.lost, save: pending.current }),
      restore: (value) => { setStanding(value.standing); chapterLoss.restore(value.lost); resume(value.save); },
    },
  });
  const [busy, setBusy] = useState("");
  useLayoutEffect(() => {
    if (waitingFor && !kept.saving) setWaitingFor(null);
  }, [waitingFor, kept.saving]);
  // Returning to the old row is clean to useKeptEdit, but becomes an edit
  // if the pending rename lands. Keep just that case until the reply.
  const changedSinceSubmit = () => form.id && pending.current?.form.id === form.id
    && JSON.stringify(form) !== JSON.stringify(pending.current.form);
  // The keeper carries this same save across visits. Its receipt must
  // describe the last visible form, including a return to the old name.
  useLayoutEffect(() => {
    if (pending.current) pending.current.hasDraft = Boolean(changedSinceSubmit());
  });
  const undo = useKeptForm("unit:undo", {
    read: () => ((busy === "save" || kept.saving) && kept.done() && changedSinceSubmit() ? { form, save: pending.current } : null),
    label: (value) => label(value.form),
    restore: (value) => { kept.start(value.form); resume(value.save); },
    reset: () => { pending.current = null; },
  });
  // Record 8435: a unit's save or removal is locked by that unit synchronously.
  const busyWriteRef = useRef(new Set());
  const [error, setError] = useState("");
  const [confirming, setConfirming] = useState(null);
  const [rowError, setRowError] = useState(null);
  const [archived, setArchived] = useState(null);
  const [archivedFailed, setArchivedFailed] = useState(false);
  const [archivedAttempt, setArchivedAttempt] = useState(0);
  const [unitsAttempt, setUnitsAttempt] = useState(0);
  const chapterList = useMemo(() => (Array.isArray(chapters) ? chapters : []).filter((chapter) => chapter?.id && chapter?.name), [chapters]);
  // A unit being
  // written never moves to another chapter by itself. `chapterId: null` in the
  // form waits for the person: the chapter it was for is gone.
  const written = JSON.stringify({ ...form, chapterId: "" }) !== JSON.stringify(EMPTY_UNIT);
  const requestedChapterId = form.chapterId === null ? "" : form.chapterId || (written && standing) || chapterList[0]?.id || "";
  const chapterId = chapterList.find((chapter) => chapter.id === requestedChapterId)?.id ?? "";
  // A stored unit left in its own chapter belongs there, listed or not.
  // `chapters` is null while they could not be read: then none is known gone.
  const chaptersKnown = Array.isArray(chapters);
  const chapterLost = chaptersKnown && Boolean(requestedChapterId) && !chapterId && !(listed && listed.chapterId === form.chapterId);
  useLayoutEffect(() => {
    const waits = busy === "save" || kept.saving;
    const went = chapterLoss.went(requestedChapterId, chapterLost, waits);
    if (written && !standing && chapterId) setStanding(chapterId);
    else if (waits) return;
    else if (!written && (went || form.chapterId === null)) kept.start(EMPTY_UNIT);
    else if (went && !kept.done()) setForm((current) => (current === form ? { ...current, chapterId: null } : current));
    else if (!written && standing) setStanding("");
  }, [chapterLoss, busy, kept, requestedChapterId, chapterLost, written, standing, chapterId, form]);
  const enabled = Boolean(api?.listChapterUnits && api?.saveChapterUnit && api?.deleteChapterUnit);
  const archiveEnabled = Boolean(enabled && api?.listArchivedChapterUnits && api?.restoreChapterUnit);

  // A section change leaves the desk mounted. Its old card must no longer
  // publish rows or an edit receipt over the current card's result.
  const listeners = useRef(null);
  useLayoutEffect(() => {
    listeners.current = { onUnitsChange, onNotice };
    return () => { listeners.current = null; };
  }, [onUnitsChange, onNotice]);
  const apply = useCallback((rows) => {
    setUnits(rows);
    listeners.current?.onUnitsChange?.(rows);
  }, []);
  const applyPartial = useCallback((rows) => {
    setUnits(rows);
    listeners.current?.onUnitsChange?.(rows, { partial: true });
  }, []);

  // A unit in both the active list and the archive page changed between the two
  // reads. Requests overlap, so which was sent first proves nothing. An active
  // list may hide Restore only if this page had already arrived when that list
  // was asked for. Otherwise Restore stays and one fresh read, which has that
  // proof, decides. `ids` are the units on the page now on screen.
  const archivedPage = useRef(null);
  // Set while a unit is in both lists, or left both, without that proof.
  const undecided = useRef(false);
  const [checking, setChecking] = useState(false);
  const mark = useCallback((value) => { undecided.current = value; setChecking(value); }, []);
  // What an active list must carry from the moment it is asked for.
  const asking = () => ({ page: archivedPage.current, pages: list.pages, through: list.next, rows: list.rows });
  const rowsAsked = useRef({ pages: -1, through: 0 });
  const accept = useCallback((rows, asked) => {
    const page = archivedPage.current;
    rowsAsked.current = asked;
    if (asked.page === page) {
      mark(false);
      return rows;
    }
    if (!page || !rows.some((row) => page.ids.has(row.id))) return rows;
    mark(true);
    return rows.filter((row) => !page.ids.has(row.id) || list.restoring(row.id, asked.through));
  }, [list, mark]);
  const reloadArchived = useCallback(() => {
    list.pages += 1;
    setArchivedAttempt((attempt) => attempt + 1);
  }, [list]);
  const recheckActive = useCallback(() => setUnitsAttempt((attempt) => attempt + 1), []);
  const writes = useRef(0);
  useLayoutEffect(() => {
    if (!enabled) return undefined;
    // A successful read replaces the fallback for the next visit too.
    if (list.confirmed && list.rows) apply(list.rows);
    list.reloadArchived = reloadArchived;
    list.current = (rows, change, partial, held) => {
      // This voids an active read in flight. If that read was to decide a
      // unit in both lists, it is asked again below.
      writes.current += 1;
      if (partial) applyPartial(rows);
      else {
        const { unit, restored, asked } = change;
        const page = archivedPage.current;
        // Our own archive or restore speaks for its unit. The archive page
        // read next supplies the timestamp, ordering and any replacement row.
        if (unit) {
          const ids = new Set(page?.ids);
          if (restored) ids.delete(unit.id);
          else ids.add(unit.id);
          archivedPage.current = { ids };
          setArchived((shown) => {
            if (!shown) return shown;
            const rest = shown.units.filter((row) => row.id !== unit.id);
            return { ...shown, units: restored ? rest : [unit, ...rest] };
          });
        }
        const kept = accept(rows, asked.page === page ? { ...asked, page: archivedPage.current } : asked);
        if (kept !== rows) list.remember(kept);
        // Nor may a slow reply drop a unit that a list accepted since it was
        // asked for showed as active, or bring back one that list had left out.
        const lacks = (some, others) => some.some(({ id }) => id !== unit?.id && !others.some((row) => row.id === id));
        const left = held && lacks(held, rows);
        if (held && asked.rows !== held && (left || lacks(kept, held))) mark(true);
        setFailed(false);
        apply(kept);
        // A unit is archived, never deleted: one that left since is on that page.
        if (unit || (left && !undecided.current)) reloadArchived();
      }
      if (undecided.current) recheckActive();
    };
    return () => { list.current = null; list.reloadArchived = null; };
  }, [list, enabled, apply, applyPartial, accept, mark, reloadArchived, recheckActive]);

  function confirmWrite(order, rows) {
    announceChapterSetupChanged();
    const change = list.pending.get(order);
    const suppressed = order <= list.confirmed;
    list.confirm(order);
    if (suppressed) {
      // Active membership says nothing about the separately paged archive.
      // Read it on the current card, without replaying an old membership change.
      if (change?.unit) list.reloadArchived?.();
      // Dispatch order isn't commit order for unrelated units. Only carry
      // over the edited row, in place, if it has stayed at its baseline.
      if (!change?.baseline || change.changed) return;
      const saved = rows.find((row) => row.id === change.baseline.id);
      if (!saved || !list.rows?.some((row) => unchangedUnit(row, change.baseline))) return;
      const merged = list.rows.map((row) => row.id === saved.id ? saved : row);
      list.remember(merged);
      if (list.current) list.current(merged, null, true);
      else list.desk?.(merged, { partial: true });
      return;
    }
    const held = list.rows;
    list.remember(rows);
    if (list.current) list.current(rows, change, false, held);
    else list.desk?.(rows);
  }
  useEffect(() => {
    if (!enabled) return undefined;
    let live = true;
    const before = writes.current;
    const through = list.next;
    const asked = { page: archivedPage.current, pages: list.pages, through };
    api.listChapterUnits().then((read) => {
      if (!live || writes.current !== before) return;
      const rows = accept(read, asked);
      list.read(rows, through);
      setFailed(false);
      apply(rows);
      if (undecided.current) recheckActive();
    })
      .catch(() => { if (live && writes.current === before) setFailed(true); });
    return () => { live = false; };
  }, [api, enabled, apply, accept, list, unitsAttempt, recheckActive]);
  useKeptAgain("unit:", ({ done, stored }) => {
    if (stored && changedSinceSubmit()) kept.saved(pending.current.form);
    else if (done) kept.start({ ...EMPTY_UNIT, chapterId: form.chapterId || "" });
    pending.current = null;
    // Start a fresh read without replaying the departed card's snapshot.
    writes.current += 1;
    recheckActive();
  });

  // The archived list is its own read: a failure says so and offers a retry,
  // and is never shown as an empty list.
  useEffect(() => {
    if (!archiveEnabled) return undefined;
    const request = ++list.pages;
    api.listArchivedChapterUnits().then((page) => {
      if (request !== list.pages) return;
      setArchivedFailed(false);
      const ids = new Set(page.units.map((unit) => unit.id));
      for (const id of ids) list.knownIds.add(id);
      const before = archivedPage.current?.ids ?? [];
      archivedPage.current = { ids };
      setArchived(page);
      // Two different archives can commit in reverse order, and another Admin
      // can archive or restore a unit at any time. These rows were asked for
      // before this page arrived, so a unit in both needs the fresh read. So
      // does one that left the page and is in neither: it may be active again.
      const rows = list.rows ?? [];
      const both = rows.filter((row) => ids.has(row.id));
      if (both.length || [...before].some((id) => !ids.has(id) && !rows.some((row) => row.id === id))) mark(true);
      // Restore shows meanwhile, except where the rows are the later request
      // or our own restore is still in progress: those stay as they are.
      const { pages, through } = rowsAsked.current;
      const retired = new Set(pages >= request ? [] : both.filter((row) => !list.restoring(row.id, through)));
      if (retired.size) {
        const remaining = rows.filter((row) => !retired.has(row));
        list.remember(remaining);
        applyPartial(remaining);
      }
      if (undecided.current) recheckActive();
    }).catch(() => {
      if (request !== list.pages) return;
      archivedPage.current = null;
      setArchived(null);
      setArchivedFailed(true);
    });
    return () => { list.pages += 1; };
  }, [api, archiveEnabled, archivedAttempt, list, applyPartial, mark, recheckActive]);

  // A recheck (including Retry) can see a restore after the archive page
  // was read. Keep the page, but only offer Restore for currently absent IDs.
  const visibleArchived = useMemo(() => {
    if (!archived || !units?.length) return archived?.units;
    const activeIds = new Set(units.map((unit) => unit.id));
    return archived.units.filter((unit) => !activeIds.has(unit.id));
  }, [archived, units]);

  if (!enabled) return null;
  const headcount = form.headcountBadInput ? undefined : headcountValue(form.headcount);
  const nameLength = form.name.trim().length;
  const maxHeadcountLabel = MAX_HEADCOUNT.toLocaleString(lang);
  const blockedReason = !chapterId ? t("units.chooseChapterFirst")
    : headcount === undefined ? t("units.headcountRule", { max: maxHeadcountLabel })
    : nameLength === 0 || nameLength > MAX_UNIT_NAME_LENGTH ? t("units.nameRule", { max: MAX_UNIT_NAME_LENGTH }) : null;

  function save(event) {
    event.preventDefault();
    if (busy || kept.saving) return undefined;
    if (blockedReason) return event.currentTarget.querySelector('button[type="submit"]')?.click();
    return runBusyWrite(busyWriteRef, `unit:${form.id || "new"}`, () => saveNow());
  }

  async function saveNow() {
    const order = beginWrite(listed ? { baseline: listed } : null);
    setBusy("save"); setError("");
    const update = form.id ? { form, stored: false } : null;
    pending.current = update;
    try {
      const receipt = {
        key: "units.created",
        values: { name: form.name.trim(), chapter: chapterList.find((chapter) => chapter.id === chapterId)?.name },
      };
      const rows = await kept.save(() => api.saveChapterUnit({ id: form.id, chapterId, name: form.name, kind: form.kind, headcount }), { receipt });
      if (update) update.stored = true;
      if (update?.hasDraft) receipt.key = "units.savedWithDraft";
      kept.forget();
      confirmWrite(order, rows);
      // Only the scoped keeper speaks for an edit after its card left.
      if (update && !listeners.current) return;
      // An edit made during the save still belongs to the same unit.
      const done = kept.done();
      if (done) kept.start({ ...EMPTY_UNIT, chapterId });
      const updateNotice = done ? "units.saved" : "units.savedWithDraft";
      if (update) listeners.current.onNotice(t(updateNotice, receipt.values));
      else onNotice(t(receipt.key, receipt.values));
    } catch (failure) {
      if (update) undo.gone();
      setError(failure?.code === "23505" ? "units.duplicate" : reservedUnit(failure) ? "units.reserved"
        : nameCharacters(failure) ? "units.nameCharacters" : failedSaveKey(failure, "units.failed"));
    } finally {
      endWrite(order);
      pending.current = null;
      setBusy("");
    }
  }

  function remove(unit) {
    if (busy) return undefined;
    return runBusyWrite(busyWriteRef, `unit:${unit.id}`, () => removeNow(unit));
  }

  async function removeNow(unit) {
    const order = beginWrite({ unit, restored: false });
    setBusy(`remove:${unit.id}`); setRowError(null);
    try {
      const rows = await api.deleteChapterUnit(unit.id);
      confirmWrite(order, rows);
      if (!listeners.current) return;
      setConfirming(null);
      if (form.id === unit.id) kept.start({ ...EMPTY_UNIT, chapterId: unit.chapterId });
      onNotice(t("units.removed"));
    } catch (failure) {
      setRowError({ id: unit.id, key: archiveError(failure) });
    } finally {
      endWrite(order);
      setBusy("");
    }
  }

  function restore(unit) {
    if (busy) return undefined;
    return runBusyWrite(busyWriteRef, `unit:${unit.id}`, () => restoreNow(unit));
  }

  async function restoreNow(unit) {
    const order = beginWrite({ unit, restored: true });
    setBusy(`restore:${unit.id}`); setRowError(null);
    try {
      const rows = await api.restoreChapterUnit(unit.id);
      confirmWrite(order, rows);
      if (!listeners.current) return;
      onNotice(t("units.restored"));
    } catch (failure) {
      setRowError({ id: `archived:${unit.id}`, key: restoreError(failure) });
    } finally {
      endWrite(order);
      setBusy("");
    }
  }

  const archivedDate = (value) => {
    const date = value ? new Date(value) : null;
    return date && !Number.isNaN(date.getTime()) ? date.toLocaleDateString(lang, { year: "numeric", month: "short", day: "numeric" }) : "";
  };

  const total = (units ?? []).reduce((sum, unit) => sum + (unit.headcount ?? 0), 0);
  return <WorkspaceSection name="admin-organization"><article id="admin-units" className={`${PLANE_CARD_CLASS} xus-card role-section-target`} tabIndex="-1">
    <header className="xus-cardhead">
      <span className="xus-glyph" aria-hidden="true"><Building2 size={18} /></span>
      <div className="xus-cardhead__copy"><h2 className="xus-cardttl">{t("units.title")}</h2><p className="xus-cardsub">{t("units.sub")}</p></div>
    </header>
    <div className="xus-cardbody xus-form">
      {failed && <div className="xus-btnrow">
        <p className="xus-note xus-note--error" role="alert">{t("units.unavailable")}</p>
        <button type="button" className="xus-btn" onClick={recheckActive}>{t("app.tryAgain")}</button>
      </div>}
      {units && units.length === 0 && <p className="xus-note">{t("units.empty")}</p>}
      {units && units.length > 0 && <>
        {chapterList.filter((chapter) => units.some((unit) => unit.chapterId === chapter.id)).map((chapter) => <section key={chapter.id} aria-label={chapter.name}>
          <h3 className="xus-etitle">{chapter.name}</h3>
          {units.filter((unit) => unit.chapterId === chapter.id).map((unit) => <div className="xus-row" key={unit.id}>
            <div className="xus-rowmain">
              <strong className="xus-name">{unit.name}</strong>
              <span className="xus-chiprow">
                <span className="xus-chip xus-chip--note">{t(`units.kind.${unit.kind}`)}</span>
                <span className="xus-chip xus-chip--note">{unit.headcount === null ? t("units.headcountUnknown") : t("units.headcountValue", { count: unit.headcount })}</span>
              </span>
            </div>
            <span className="xus-rowact">
              <BusyButton type="button" className="xus-btn" pending={Boolean(busy)} aria-label={t("units.edit", { name: unit.name })}
                onClick={() => kept.leave(() => kept.start(unitForm(unit)))}>{t("units.editShort")}</BusyButton>
              <BusyButton type="button" className="xus-btn" pending={Boolean(busy)} aria-label={t("units.remove", { name: unit.name })} onClick={() => { setRowError(null); setConfirming(unit.id); }}>{t("units.removeShort")}</BusyButton>
            </span>
            {confirming === unit.id && <div role="group" aria-label={t("units.removeConfirm", { name: unit.name })} className="xus-confirm">
              <p className="xus-note">{t("units.removeConfirm", { name: unit.name })}</p>
              {rowError?.id === unit.id && <p className="xus-note xus-note--error" role="alert">{t(rowError.key)}</p>}
              <div className="xus-btnrow">
                <BusyButton type="button" className="xus-btn xus-btn--danger" pending={Boolean(busy)} onClick={() => remove(unit)}>{t("units.removeYes")}</BusyButton>
                <BusyButton type="button" className="xus-btn" pending={Boolean(busy)} onClick={() => setConfirming(null)}>{t("units.cancel")}</BusyButton>
              </div>
            </div>}
          </div>)}
        </section>)}
        <p className="xus-meta">{t("units.total", { count: total })}</p>
      </>}
      {archiveEnabled && <section aria-labelledby={`${formId}-archived`}>
        <h3 className="xus-etitle" id={`${formId}-archived`}>{t("units.archived.title")}</h3>
        {archivedFailed && <div className="xus-btnrow">
          <p className="xus-note xus-note--error" role="alert">{t("units.archived.unavailable")}</p>
          <button type="button" className="xus-btn" onClick={reloadArchived}>{t("units.archived.retry")}</button>
        </div>}
        {visibleArchived?.length === 0 && !archived.more && !checking && <p className="xus-note">{t("units.archived.empty")}</p>}
        {visibleArchived?.map((unit) => <div className="xus-row" key={unit.id}>
          <div className="xus-rowmain">
            <strong className="xus-name">{unit.name}</strong>
            <span className="xus-chiprow">
              <span className="xus-chip xus-chip--note">{unit.chapterName || unit.chapterId}</span>
              <span className="xus-chip xus-chip--note">{t(`units.kind.${unit.kind}`)}</span>
              {unit.archivedAt && <span className="xus-chip xus-chip--note">{t("units.archived.when", { date: archivedDate(unit.archivedAt) })}</span>}
            </span>
          </div>
          <span className="xus-rowact">
            <BusyButton type="button" className="xus-btn" pending={Boolean(busy)} aria-label={t("units.restore", { name: unit.name })} onClick={() => restore(unit)}>{t("units.restoreShort")}</BusyButton>
          </span>
          {rowError?.id === `archived:${unit.id}` && <p className="xus-note xus-note--error" role="alert">{t(rowError.key)}</p>}
        </div>)}
        {archived?.more && <p className="xus-meta">{t("units.archived.more")}</p>}
        {visibleArchived?.length > 0 && <p className="xus-meta">{t("units.archived.note")}</p>}
      </section>}
      {chapterList.length === 0 && written && (chaptersKnown ? <p className="xus-note xus-note--error" role="alert">{t("units.chapterNoneLeft")}</p>
        : <SpokenMessage className="xus-note">{t("units.chaptersUnknown")}</SpokenMessage>)}
      {chapterList.length > 0 && <form className="xus-form" aria-labelledby={`${formId}-title`} onSubmit={save}>
        <h3 className="xus-etitle" id={`${formId}-title`}>{form.id ? t("units.editTitle") : t("units.add")}</h3>
        <label className="xus-field"><span>{t("units.chapter")}</span>
          <select className="xus-input" value={chapterId} aria-invalid={form.chapterId === null || undefined} aria-describedby={form.chapterId === null ? `${formId}-chapter-gone` : undefined} onChange={(event) => {
            chapterLoss.restore(null);
            setForm((current) => ({ ...current, chapterId: event.target.value }));
          }}>
            {!chapterId && <option value="" disabled>{t("units.chooseChapterFirst")}</option>}
            {chapterList.map((chapter) => <option key={chapter.id} value={chapter.id}>{chapter.name}</option>)}
          </select>
        </label>
        {form.chapterId === null && <p className="xus-note xus-note--error" role="alert" id={`${formId}-chapter-gone`}>{t("units.chapterGone")}</p>}
        <label className="xus-field"><span>{t("units.name")}</span>
          <input className="xus-input" required maxLength={MAX_UNIT_NAME_LENGTH} value={form.name} onChange={(event) => setForm((current) => ({ ...current, name: event.target.value }))} />
        </label>
        <label className="xus-field"><span>{t("units.kind")}</span>
          <select className="xus-input" value={form.kind} onChange={(event) => setForm((current) => ({ ...current, kind: event.target.value }))}>
            {UNIT_KINDS.map((kind) => <option key={kind} value={kind}>{t(`units.kind.${kind}`)}</option>)}
          </select>
        </label>
        <label className="xus-field"><span>{t("units.headcount")}</span>
          <input className="xus-input" type="number" inputMode="numeric" min="0" max={MAX_HEADCOUNT} step="1" value={form.headcount}
            aria-invalid={headcount === undefined || undefined} aria-describedby={`${formId}-headcount`}
            onInput={(event) => {
              const { value, validity } = event.currentTarget;
              const headcountBadInput = validity.badInput;
              setForm((current) => ({ ...current, headcount: value, headcountBadInput }));
            }} />
        </label>
        <small className="xus-note" id={`${formId}-headcount`}>{t("units.headcountHelp")} {t("units.headcountRule", { max: maxHeadcountLabel })}</small>
        {error && <p className="xus-note xus-note--error" role="alert">{t(error)}</p>}
        <KeptClashes className="xus-note xus-note--error" kept={kept} label={(name) => ({ chapterId: t("units.chapter"), name: t("units.name"), kind: t("units.kind"), headcount: t("units.headcount") })[name] ?? ""}
          show={(name, value) => (name === "kind" ? t(`units.kind.${value}`) : name === "chapterId" ? chapterList.find((chapter) => chapter.id === value)?.name ?? "" : value)} />
        <div className="xus-btnrow">
          <BusyButton type="submit" className="xus-btn xus-btn--go" pending={Boolean(busy) || kept.saving} disabled={Boolean(blockedReason)} disabledReason={blockedReason}>{busy === "save" ? t("auth.working") : t("units.save")}</BusyButton>
          {form.id && <BusyButton type="button" className="xus-btn" pending={Boolean(busy)} onClick={() => kept.leave(() => kept.start({ ...EMPTY_UNIT, chapterId }))}>{t("units.cancel")}</BusyButton>}
        </div>
      </form>}
    </div>
  </article></WorkspaceSection>;
}

function profileDraft(profile) {
  return Object.fromEntries(LOCAL_PROFILE_FIELDS.map((key) => [key, profile?.[key] ?? ""]));
}

const OFFICE_PHONE_LIMITS = { min: 7, max: 40 };
const OFFICE_PHONE_CHARACTERS = /^[0-9+(). -]+$/u;

const PROFILE_INPUTS = {
  officeAddress: { multiline: true, maxLength: 300 },
  phone: { type: "tel", maxLength: OFFICE_PHONE_LIMITS.max },
  officeHours: { maxLength: 200 },
  employer: { maxLength: 200 },
  contractStartsOn: { type: "date" },
  contractEndsOn: { type: "date" },
};

// The fields this card asks for, in order. Board schedule and the old
// time zone are still in LOCAL_PROFILE_FIELDS but are never shown: nothing
// reads either (each group's zone lives on the Time zones card).
// Their loaded values stay in the draft because the save RPC replaces the
// whole profile. tests/local-profile-field-readers.test.js names a reader for
// every field listed here.
export const LOCAL_PROFILE_CARD_FIELDS = Object.freeze(Object.keys(PROFILE_INPUTS));

// `units`, when given, is the Units card's latest list, so both cards on the
// page show the same headcounts after an edit.
// The save replaces the whole profile. A chapter switch that was refused keeps
// the page but empties its forms, so the card starts anew and reads again.
export function LocalProfileCard(props) {
  return <LocalProfile key={useKeptScope()} {...props} />;
}

function LocalProfile({ api, units: currentUnits = null, onNotice = () => {} }) {
  const { t } = useLang();
  const formId = useId();
  const [profile, setProfile] = useState(null);
  const [failed, setFailed] = useState(false);
  const [draft, setDraft] = useState(() => profileDraft(null));
  const kept = useKeptEdit("local-profile", draft, setDraft, () => t("leave.localProfile"), { stays: true, late: true, groups: [["contractStartsOn", "contractEndsOn"]] });
  const [running, setBusy] = useState(false);
  const busy = running || kept.saving;
  // Record 8435: the profile save is locked synchronously, before busy commits.
  const busyWriteRef = useRef(new Set());
  const [error, setError] = useState("");
  const enabled = Boolean(api?.loadLocalProfile);
  const loadedRef = useRef(kept.loaded);
  loadedRef.current = kept.loaded;

  useEffect(() => {
    if (!enabled) return undefined;
    let live = true;
    api.loadLocalProfile().then((next) => {
      if (!live) return;
      setFailed(!next);
      setProfile(next);
      loadedRef.current(profileDraft(next));
    }).catch(() => { if (live) setFailed(true); });
    return () => { live = false; };
  }, [api, enabled]);
  useKeptAgain("local-profile", ({ stored }) => { if (stored) api.loadLocalProfile().then((next) => { if (next) setProfile(next); }, () => {}); });

  if (!enabled) return null;
  const contractOrderInvalid = Boolean(draft.contractStartsOn && draft.contractEndsOn && draft.contractEndsOn < draft.contractStartsOn);

  function save(event) {
    event.preventDefault();
    if (busy || contractOrderInvalid || !api.saveLocalProfile) return undefined;
    // Measure the same trimmed, space-normalized text as the existing RPC.
    const phone = draft.phone.trim().replace(/[ \t]+/gu, " ");
    if (phone && (phone.length < OFFICE_PHONE_LIMITS.min || phone.length > OFFICE_PHONE_LIMITS.max || !OFFICE_PHONE_CHARACTERS.test(phone))) {
      setError("phone");
      return undefined;
    }
    return runBusyWrite(busyWriteRef, "local-profile", () => saveNow());
  }

  async function saveNow() {
    setBusy(true); setError("");
    try {
      const next = await kept.save(() => api.saveLocalProfile(draft));
      kept.forget((value) => JSON.stringify(value.form) === JSON.stringify(draft));
      setProfile(next);
      kept.start(profileDraft(next));
      onNotice(t("localProfile.saved"));
    } catch (failure) {
      setError(failedSaveKey(failure, "localProfile.failed"));
    } finally {
      setBusy(false);
    }
  }

  const units = Array.isArray(currentUnits) ? currentUnits : profile?.units ?? [];
  return <WorkspaceSection name="admin-organization"><article id="admin-local-profile" className={`${PLANE_CARD_CLASS} xus-card role-section-target`} tabIndex="-1">
    <header className="xus-cardhead">
      <span className="xus-glyph" aria-hidden="true"><Landmark size={18} /></span>
      <div className="xus-cardhead__copy"><h2 className="xus-cardttl">{t("localProfile.title")}</h2><p className="xus-cardsub">{t("localProfile.sub")}</p></div>
    </header>
    <div className="xus-cardbody xus-form">
      {failed && <p className="xus-note xus-note--error" role="alert">{t("localProfile.unavailable")}</p>}
      {profile && (profile.canEdit && api.saveLocalProfile ? <form className="xus-form" onSubmit={save}>
        {LOCAL_PROFILE_CARD_FIELDS.map((key) => {
          const spec = PROFILE_INPUTS[key];
          const hasHint = key === "officeAddress" || key === "phone";
          const hintValues = key === "phone" ? OFFICE_PHONE_LIMITS : undefined;
          const hintId = `${formId}-${key}-hint`;
          const errorId = `${formId}-${key}-error`;
          const common = {
            className: "xus-input",
            value: draft[key],
            maxLength: spec.maxLength,
            "aria-describedby": hasHint ? (error === key ? `${hintId} ${errorId}` : hintId) : undefined,
            "aria-invalid": error === key || (key === "contractEndsOn" && contractOrderInvalid) || undefined,
            onChange: (event) => {
              setDraft((current) => ({ ...current, [key]: event.target.value }));
              if (error === key) setError("");
            },
          };
          return <Fragment key={key}>
            <label className="xus-field"><span>{t(`localProfile.${key}`)}</span>
              {spec.multiline ? <textarea {...common} rows={2} />
                : <input {...common} type={spec.type ?? "text"} />}
            </label>
            {hasHint && <small className="xus-note" id={hintId}>
              {t(`localProfile.${key}Hint`, hintValues)}
              {key === "phone" && <span aria-live="polite">{draft.phone.length >= OFFICE_PHONE_LIMITS.max * 0.8
                ? ` ${t("localProfile.phoneCount", { count: draft.phone.length, max: OFFICE_PHONE_LIMITS.max })}` : null}</span>}
            </small>}
            {error === key && <p className="xus-note xus-note--error" role="alert" id={errorId}>{t(`localProfile.${key}Error`, OFFICE_PHONE_LIMITS)}</p>}
          </Fragment>;
        })}
        {contractOrderInvalid && <p className="xus-note xus-note--error" role="alert">{t("localProfile.contractOrder")}</p>}
        {(error === "localProfile.failed" || error.startsWith("offline.")) && <p className="xus-note xus-note--error" role="alert">{t(error)}</p>}
        <KeptClashes className="xus-note xus-note--error" kept={kept} label={(name) => (LOCAL_PROFILE_CARD_FIELDS.includes(name) ? t(`localProfile.${name}`) : "")} />
        {/* blocked-control: the contractOrder alert immediately above the button gives the date rule */}
        <BusyButton type="submit" className="xus-btn xus-btn--go" pending={busy} disabled={contractOrderInvalid}>{busy ? t("auth.working") : t("localProfile.save")}</BusyButton>
      </form> : <dl className="xus-form">
        {LOCAL_PROFILE_CARD_FIELDS.map((key) => <div key={key}><dt>{t(`localProfile.${key}`)}</dt><dd>{profile[key] ?? t("localProfile.notSet")}</dd></div>)}
      </dl>)}
      {profile && <section aria-label={t("localProfile.unitHeadcounts")}>
        <h3 className="xus-etitle">{t("localProfile.unitHeadcounts")}</h3>
        {/* A small table with the headcount in its own
            column, not a browser bullet list. */}
        {units.length === 0 ? <p className="xus-note">{t("units.empty")}</p> : <table className="unit-headcounts">
          <thead><tr>
            <th scope="col">{t("units.name")}</th>
            <th scope="col">{t("units.chapter")}</th>
            <th scope="col" className="unit-headcounts__num">{t("units.headcount")}</th>
          </tr></thead>
          <tbody>{units.map((unit) => <tr key={unit.id}>
            <td>{unit.name}</td>
            <td>{unit.chapterName?.trim() && unit.name.trim() !== unit.chapterName.trim() ? unit.chapterName : ""}</td>
            <td className={`unit-headcounts__num${unit.headcount === null ? " unit-headcounts__unset" : ""}`}>{unit.headcount === null ? t("units.headcountUnknown") : t("units.headcountValue", { count: unit.headcount })}</td>
          </tr>)}</tbody>
        </table>}
      </section>}
    </div>
  </article></WorkspaceSection>;
}
