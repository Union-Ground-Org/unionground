import { Fragment, useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { BusyButton, BusyInput, BusySelect } from "./BusyControls.jsx";
import { useLang } from "../lib/LanguageContext.jsx";
import { Globe } from "lucide-react";
import { formatGroupTimestampRange } from "../lib/easternTimestamp.js";
import { rpcErrorTextStrict } from "../lib/rpcErrorText.js";
import { useGroupTimeZones, zoneForGroup, zonePlaceLabel } from "../lib/groupTimeZones.js";
import { homeViewerTimeZone } from "../lib/homeFeed.js";
import { Chip } from "./Chip.jsx";
import { appointmentTone } from "../lib/statusTone.js";
import "./ChapterAppointmentsPanel.css";
import { saveMayHaveLanded } from "../lib/lostReply.js";

function revealReassignmentReceipt(node) {
  node?.scrollIntoView?.({ block: "nearest" });
}

function appointmentLabel(t, key, fallbackKey) {
  const label = t(key);
  return label === key ? t(fallbackKey) : label;
}

export function ChapterAppointmentsPanel({ api, chapterId = null }) {
  const { t, lang } = useLang();
  const zones = useGroupTimeZones()?.zones;
  const viewerZone = homeViewerTimeZone(zones, chapterId);
  const owningZone = zoneForGroup(zones, { chapterId });
  const [rows, setRows] = useState([]);
  // The moment the list is split into upcoming and past: fixed per mount so a
  // row does not jump groups while the page is open.
  const [listedAt] = useState(() => Date.now());
  const [cursor, setCursor] = useState(null);
  const [total, setTotal] = useState(null);
  // The count speaks after "Load more" only: beside a reassignment receipt
  // Orca may say one of the two lines and drop the other.
  const [added, setAdded] = useState(false);
  const [loading, setLoading] = useState(true);
  // Error states keep the raw refusal plus a catalogue fallback key and are
  // translated during render (see errorText below): storing translated copy
  // would freeze the notice in the language that was active when the failure
  // happened, so an in-place language switch would leave a stale-language
  // alert on an otherwise re-translated panel.
  const [loadError, setLoadError] = useState(null);
  const [moreError, setMoreError] = useState(null);
  const detailsPrefix = useId();
  const [expandedId, setExpandedId] = useState(null);
  const [openId, setOpenId] = useState(null);
  const candidateScope = useMemo(() => ({ api, appointmentId: openId }), [api, openId]);
  const activeCandidateScope = useRef(null);
  const candidateGeneration = useRef(0);
  const [loadedCandidateScope, setLoadedCandidateScope] = useState(null);
  const [loadedCandidates, setCandidates] = useState(null);
  const [loadedCandidateError, setCandidateError] = useState(null);
  const candidates = loadedCandidateScope === candidateScope ? loadedCandidates : null;
  const candidateError = loadedCandidateScope === candidateScope ? loadedCandidateError : null;
  const [selectedId, setSelectedId] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState(null);
  const [receipt, setReceipt] = useState(null);
  const receiptId = receipt && receipt.api === api ? receipt.appointmentId : null;
  const writeInFlight = useRef(false);
  const formRef = useRef(null);
  const reassignButtons = useRef(new Map());
  const returnFocusId = useRef(null);

  useLayoutEffect(() => {
    activeCandidateScope.current = candidateScope;
    setSelectedId("");
    setConfirmed(false);
    return () => {
      activeCandidateScope.current = null;
      candidateGeneration.current += 1;
    };
  }, [candidateScope]);

  useEffect(() => {
    if (openId) {
      formRef.current?.focus();
      return;
    }
    if (!returnFocusId.current) return;
    const appointmentId = returnFocusId.current;
    returnFocusId.current = null;
    reassignButtons.current.get(appointmentId)?.focus();
  }, [openId]);

  const load = useCallback(async ({ after = null, append = false } = {}) => {
    setLoading(true);
    if (append) setMoreError(null);
    else setLoadError(null);
    try {
      const page = await api.loadChapterAppointments({ cursor: after });
      setRows((current) => append ? [...current, ...page.rows] : page.rows);
      setCursor(page.nextCursor);
      setAdded(append);
      setTotal((current) => page.total ?? current ?? 0);
    } catch (error) {
      // A refused read arrives as raw database policy text; the alert must
      // stay catalogue copy in the member's own language.
      const failure = { error, fallbackKey: "appointmentSupervision.loadError" };
      if (append) setMoreError(failure);
      else setLoadError(failure);
    } finally {
      setLoading(false);
    }
  }, [api]);

  useEffect(() => { load(); }, [load]);

  const loadCandidates = useCallback(async (appointmentId) => {
    if (activeCandidateScope.current !== candidateScope || appointmentId !== candidateScope.appointmentId) return;
    const generation = ++candidateGeneration.current;
    setLoadedCandidateScope(candidateScope);
    setCandidates(null);
    setCandidateError(null);
    setSelectedId("");
    setConfirmed(false);
    try {
      const rows = await api.loadChapterAppointmentCandidates(appointmentId);
      if (activeCandidateScope.current === candidateScope && generation === candidateGeneration.current) setCandidates(rows);
    } catch (error) {
      if (activeCandidateScope.current !== candidateScope || generation !== candidateGeneration.current) return;
      setCandidates([]);
      setCandidateError({ error, fallbackKey: "appointmentSupervision.candidateError" });
    }
  }, [api, candidateScope]);

  useEffect(() => { if (openId) void loadCandidates(openId); }, [loadCandidates, openId]);

  function openReassignment(appointmentId) {
    returnFocusId.current = appointmentId;
    setOpenId(appointmentId);
    setSelectedId("");
    setConfirmed(false);
    setSaveError(null);
    setReceipt(null);
  }

  function closeReassignment() {
    if (saving) return;
    activeCandidateScope.current = null;
    candidateGeneration.current += 1;
    setOpenId(null);
    setCandidates(null);
    setCandidateError(null);
    setSelectedId("");
    setConfirmed(false);
    setSaveError(null);
  }

  async function submitReassignment(event) {
    event.preventDefault();
    if (!openId || !selectedId || !confirmed || writeInFlight.current) return;
    writeInFlight.current = true;
    setSaving(true);
    setSaveError(null);
    try {
      await api.reassignChapterAppointment(openId, selectedId);
      setOpenId(null);
      setCandidates(null);
      setSelectedId("");
      setConfirmed(false);
      await load();
      setReceipt({ api, appointmentId: openId });
    } catch (error) {
      setSaveError(saveMayHaveLanded(error) ? { error: null, fallbackKey: "offline.unconfirmed" } : { error, fallbackKey: "appointmentSupervision.failure" });
    } finally {
      writeInFlight.current = false;
      setSaving(false);
    }
  }

  const errorText = (failure) => failure
    ? rpcErrorTextStrict(t, failure.error, t(failure.fallbackKey))
    : "";
  const loadErrorText = errorText(loadError);
  const moreErrorText = errorText(moreError);
  const candidateErrorText = errorText(candidateError);
  const saveErrorText = errorText(saveError);

  return (
    <section className="chapter-appts" aria-labelledby="chapter-appts-title">
      <header className="chapter-appts__head">
        <div>
          <h2 id="chapter-appts-title">{t("appointmentSupervision.title")}</h2>
          <p>{t("appointmentSupervision.privacy")}</p>
        </div>
        {/* The zone is a labelled chip, not stray text. */}
        <p className="chapter-appts__timezone">
          <Globe size={14} aria-hidden="true" />
          {zonePlaceLabel(viewerZone, lang)}
        </p>
      </header>

      {loadError && rows.length === 0 ? (
        <div className="chapter-appts__alert" role="alert">
          <p>{loadErrorText}</p>
          <button type="button" onClick={() => load()}>{t("appointmentSupervision.retry")}</button>
        </div>
      ) : null}

      {loading && rows.length === 0 && !loadError ? (
        <p className="chapter-appts__state" role="status">{t("appointmentSupervision.loading")}</p>
      ) : null}

      {!loading && !loadError && rows.length === 0 ? (
        <p className="chapter-appts__state">{t("appointmentSupervision.empty")}</p>
      ) : null}

      {rows.length > 0 ? (
        <ul className="chapter-appts__list" role="list">
          {rows.map((appointment, index) => {
            // Upcoming and long-past appointments
            // looked the same; a heading marks where each group starts.
            const groupOf = (row) => (Date.parse(row.startsAt) >= listedAt ? "upcoming" : "past");
            const group = groupOf(appointment);
            const groupStarts = index === 0 || groupOf(rows[index - 1]) !== group;
            const canReassign = appointment.status === "confirmed"
              && Date.parse(appointment.startsAt) > Date.now();
            const formOpen = openId === appointment.id;
            const hasReceipt = receiptId === appointment.id;
            const detailsOpen = expandedId === appointment.id;
            const detailsId = `${detailsPrefix}-${appointment.id}`;
            return (
              <Fragment key={appointment.id}>
              {groupStarts ? <li className="chapter-appts__group"><h3>{t(`appointmentSupervision.group.${group}`)}</h3></li> : null}
              <li>
                <article className="chapter-appts__row" aria-label={appointment.memberName}>
                  <div className="chapter-appts__row-head">
                    <p className="chapter-appts__summary">
                      <strong>{appointment.memberName}</strong>
                      <span>{appointmentLabel(t, `appointmentSupervision.type.${appointment.appointmentType}`, "appointmentSupervision.typeUnavailable")}</span>
                      <span>{formatGroupTimestampRange(appointment.startsAt, appointment.endsAt, lang, viewerZone, owningZone)}</span>
                      {/* The status is a chip, not plain text. */}
                      <span><Chip tone={appointmentTone(appointment.status, appointment.endsAt)} size="compact" data-status={appointment.status}>{appointmentLabel(t, `appointmentSupervision.status.${appointment.status}`, "appointmentSupervision.statusUnavailable")}</Chip></span>
                    </p>
                    <div className="chapter-appts__row-actions">
                      {canReassign && !formOpen ? (
                        <button
                          ref={(node) => {
                            if (node) reassignButtons.current.set(appointment.id, node);
                            else reassignButtons.current.delete(appointment.id);
                          }}
                          className="chapter-appts__reassign"
                          type="button"
                          onClick={() => openReassignment(appointment.id)}
                        >
                          {t("appointmentSupervision.reassign")}
                        </button>
                      ) : null}
                      {/* Details is the group's last button, so it
                          keeps the row's right edge whether or not Reassign is offered. */}
                      <button
                        className="chapter-appts__details"
                        type="button"
                        aria-label={t(detailsOpen ? "appointmentSupervision.hideDetailsFor" : "appointmentSupervision.detailsFor", { name: appointment.memberName })}
                        aria-expanded={detailsOpen}
                        aria-controls={detailsId}
                        onClick={() => setExpandedId((current) => current === appointment.id ? null : appointment.id)}
                      >
                        {/* The label says what a press does next,
                            and its accessible name says the same. */}
                        {t(detailsOpen ? "appointmentSupervision.hideDetails" : "appointmentSupervision.details")}
                      </button>
                    </div>
                  </div>
                  <div className={hasReceipt ? undefined : "sr-only"} aria-live="polite" aria-atomic="true">
                    {hasReceipt && <p ref={revealReassignmentReceipt} className="chapter-appts__state">{t("appointmentSupervision.success")}</p>}
                  </div>
                  <dl className="chapter-appts__meta" id={detailsId} hidden={!detailsOpen}>
                    <div><dt>{t("appointmentSupervision.steward")}</dt><dd>{appointment.stewardName}</dd></div>
                    <div><dt>{t("appointmentSupervision.duration")}</dt><dd>{t("appointmentSupervision.minutes", { minutes: appointment.durationMinutes })}</dd></div>
                  </dl>

                  {formOpen ? (
                    <form
                      className="chapter-appts__form"
                      aria-label={t("appointmentSupervision.formLabel", { name: appointment.memberName })}
                      ref={formRef}
                      tabIndex="-1"
                      onSubmit={submitReassignment}
                    >
                      {candidates === null ? (
                        <p role="status">{t("appointmentSupervision.candidateLoading")}</p>
                      ) : null}
                      {candidateError ? (
                        <div className="chapter-appts__inline-alert" role="alert">
                          <p>{candidateErrorText}</p>
                          <BusyButton type="button" pending={saving} onClick={() => loadCandidates(appointment.id)}>
                            {t("appointmentSupervision.candidateRetry")}
                          </BusyButton>
                        </div>
                      ) : null}
                      {candidates?.length === 0 && !candidateError ? (
                        <p className="chapter-appts__state">{t("appointmentSupervision.candidateEmpty")}</p>
                      ) : null}
                      {candidates?.length ? (
                        <label>
                          <span>{t("appointmentSupervision.selectLabel")}</span>
                          <BusySelect required value={selectedId} pending={saving} onChange={(event) => setSelectedId(event.target.value)}>
                            <option value="">{t("appointmentSupervision.selectPrompt")}</option>
                            {candidates.map((candidate) => (
                              <option key={candidate.id} value={candidate.id}>{candidate.name}</option>
                            ))}
                          </BusySelect>
                        </label>
                      ) : null}
                      <label className="chapter-appts__confirm">
                        <BusyInput
                          type="checkbox"
                          checked={confirmed}
                          pending={saving} disabled={!candidates?.length}
                          onChange={(event) => setConfirmed(event.target.checked)}
                        />
                        <span>{t("appointmentSupervision.confirm")}</span>
                      </label>
                      {saveError ? <p className="chapter-appts__save-error" role="alert">{saveErrorText}</p> : null}
                      <div className="chapter-appts__actions">
                        <BusyButton type="button" pending={saving} onClick={closeReassignment}>
                          {t("appointmentSupervision.cancel")}
                        </BusyButton>
                        {/* blocked-control: candidateLoading, candidateErrorText or candidateEmpty above explains why no Steward can be selected. */}
                        <BusyButton type="submit" pending={saving} disabledReason={candidates?.length ? t(selectedId ? "appointmentSupervision.confirmNeeded" : "appointmentSupervision.selectPrompt") : null} disabled={!selectedId || !confirmed}>
                          {saving ? t("appointmentSupervision.saving") : t("appointmentSupervision.save")}
                        </BusyButton>
                      </div>
                    </form>
                  ) : null}
                </article>
              </li>
              </Fragment>
            );
          })}
        </ul>
      ) : null}

      <div aria-live="polite" aria-atomic="true">
        {receiptId && !rows.some((appointment) => appointment.id === receiptId) && (
          <p ref={revealReassignmentReceipt} className="chapter-appts__showing">{t("appointmentSupervision.success")}</p>
        )}
      </div>
      {rows.length > 0 && total != null ? (
        <p className="chapter-appts__showing" aria-live={added ? "polite" : undefined} aria-atomic={added ? "true" : undefined}>
          {t("appointmentSupervision.showing", { shown: rows.length, total })}
        </p>
      ) : null}
      {moreError ? <p className="chapter-appts__save-error" role="alert">{moreErrorText}</p> : null}
      {cursor && (total == null || rows.length < total) ? (
        <BusyButton className="chapter-appts__more" type="button" pending={loading} onClick={() => load({ after: cursor, append: true })}>
          {loading ? t("appointmentSupervision.loadingMore") : t("appointmentSupervision.loadMore")}
        </BusyButton>
      ) : null}
    </section>
  );
}
