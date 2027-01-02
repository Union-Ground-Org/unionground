import { useCallback, useEffect, useId, useRef, useState } from "react";
import { BusyButton } from "../../components/BusyControls.jsx";
import { useLang } from "../../lib/LanguageContext.jsx";
import { runBusyWrite } from "../../lib/busyWrite.js";
import { formatCalendarDay, formatGroupMoment } from "../../lib/i18n/zonedDates.js";
import { isStepUpRequired } from "../../lib/sessionRestriction.js";
import { groupTimeZone } from "../../lib/zoneTime.js";
import "../../lib/i18n/features/payProofLogStrings.js";
import { formatCaseReadableAudienceList, formatHourlyRateCents, payProofLogEnabled } from "./payProofLog.js";
import {
  downloadSharedEvidenceLogFile,
  listCaseAttachedEvidenceLogEntries,
  listSharedEvidenceLogEntriesForSteward,
} from "./payProofLogApi.js";
import "./PayAndProofLog.css";

// Why a file did not open when its entry could not be written first.
const OPENING_KEYS = { refused: "rpcError.private_file_opening_refused", unionless: "rpcError.private_file_opening_unionless", unrecorded: "rpcError.private_file_opening_unrecorded" };

function SharedEntryCard({ entry, client, lang, t, busyFileId, setBusyFileId, busyRef, fileError, setFileError }) {
  const entryZone = groupTimeZone(entry.timeZone);
  const recordedLabel = formatGroupMoment(entry.recordedAt, lang, entryZone);
  const sharedLabel = entry.sharedAt ? formatGroupMoment(entry.sharedAt, lang, entryZone) : "";
  const files = Array.isArray(entry.files) ? entry.files : [];

  async function handleOpenFile(file) {
    if (!client) return;
    await runBusyWrite(busyRef, `open-shared-file:${file.id}`, async () => {
      setBusyFileId(file.id);
      setFileError(null);
      try {
        // Private-file bytes are downloaded via /api/sensitive-case-files with the
        // caller's own bearer token so Storage re-checks quarantine/scan verdict on every read.
        const blob = await downloadSharedEvidenceLogFile(client, file.id, entry.userId);
        const url = URL.createObjectURL(blob);
        const link = document.createElement("a");
        link.href = url;
        link.download = file.filename;
        link.rel = "noopener noreferrer";
        document.body.appendChild(link);
        link.click();
        link.remove();
        setTimeout(() => URL.revokeObjectURL(url), 60_000);
      } catch (error) {
        // The panel keeps one error and names its card, so a failed open alerts
        // on that card only.
        setFileError({ entryId: entry.id, message: t(isStepUpRequired(error) ? "payProofLog.stepUpRequired" : OPENING_KEYS[error?.reason] ?? "payProofLog.fileOpenFailed"), retry: error?.reason === "unrecorded" ? file : null });
      } finally {
        setBusyFileId(null);
      }
    });
  }

  return (
    <article className="pay-proof-log__card">
      <div className="pay-proof-log__card-head">
        <span className="pay-proof-log__kind-badge">{t(`payProofLog.kind.${entry.entryKind}`)}</span>
        {entry.memberName && (
          <span className="pay-proof-log__vis pay-proof-log__vis--shared">
            {t("payProofLog.stewardSharedBy", { name: entry.memberName })}
          </span>
        )}
      </div>

      <h4 className="pay-proof-log__card-title">{entry.title}</h4>
      <p className="pay-proof-log__meta">
        {t("payProofLog.recordedAt", { time: recordedLabel })}
        {sharedLabel ? ` · ${t("payProofLog.sharedAt", { time: sharedLabel })}` : ""}
      </p>

      {entry.entryKind === "pay_offer" && entry.payOffer && (
        <div className="pay-proof-log__structured">
          <p>
            <strong>
              {t("payProofLog.payOfferSummary", {
                rate: formatHourlyRateCents(entry.payOffer.rateCents, entry.payOffer.currency, lang),
                role: entry.payOffer.role,
                facility: entry.payOffer.facility,
                agency: entry.payOffer.agency,
              })}
            </strong>
          </p>
          {entry.payOffer.shiftDate && (
            <p>{t("payProofLog.shiftDateValue", { date: formatCalendarDay(entry.payOffer.shiftDate, lang) || entry.payOffer.shiftDate })}</p>
          )}
          {entry.payOffer.shiftStart && entry.payOffer.shiftEnd && (
            <p>{t("payProofLog.shiftTimeValue", {
              start: formatGroupMoment(entry.payOffer.shiftStart, lang, entryZone),
              end: formatGroupMoment(entry.payOffer.shiftEnd, lang, entryZone),
            })}</p>
          )}
        </div>
      )}

      {entry.entryKind === "hours" && (entry.hoursWorked || entry.workDate) && (
        <div className="pay-proof-log__structured">
          {entry.hoursWorked ? <p><strong>{t("payProofLog.hoursSummary", { hours: entry.hoursWorked })}</strong></p> : null}
          {entry.workDate ? <p>{t("payProofLog.workDateValue", { date: formatCalendarDay(entry.workDate, lang) || entry.workDate })}</p> : null}
        </div>
      )}

      {entry.entryKind === "witness" && (entry.witnessName || entry.witnessContact) && (
        <div className="pay-proof-log__structured">
          {entry.witnessName ? <p><strong>{t("payProofLog.witnessSummary", { name: entry.witnessName })}</strong></p> : null}
          {entry.witnessContact ? <p>{entry.witnessContact}</p> : null}
        </div>
      )}

      {entry.notes && <p className="pay-proof-log__notes">{entry.notes}</p>}

      {entry.attachedCase && (
        <p className="pay-proof-log__meta">
          <strong>{t("payProofLog.attachedBadge", { ref: entry.attachedCase.reference, title: entry.attachedCase.title })}</strong>
        </p>
      )}

      {files.length > 0 && (
        <ul className="pay-proof-log__file-list">
          {files.map((file) => (
            <li key={file.id} className="pay-proof-log__file-row">
              <span>{file.filename} ({Math.ceil(file.sizeBytes / 1024)} KB)</span>
              <span className="pay-proof-log__file-actions">
                <BusyButton
                  type="button"
                  className="pay-proof-log__secondary"
                  pending={busyFileId === file.id}
                  onClick={() => void handleOpenFile(file)}
                >
                  {t("payProofLog.openFile")}
                </BusyButton>
              </span>
            </li>
          ))}
        </ul>
      )}
      {fileError?.entryId === entry.id && <p className="pay-proof-log__error" role="alert">{fileError.message}{fileError.retry && <> <BusyButton type="button" className="pay-proof-log__secondary" pending={busyFileId === fileError.retry.id} aria-label={`${t("app.tryAgain")}: ${fileError.retry.filename}`} onClick={() => void handleOpenFile(fileError.retry)}>{t("app.tryAgain")}</BusyButton></>}</p>}
    </article>
  );
}

/**
 * Steward desk view of member-shared Pay and proof entries. Stays completely
 * invisible while features.rights.pay_and_proof_log is held or off.
 */
export function StewardSharedPayProofPanel({ client, organizationConfiguration }) {
  const enabled = Boolean(client) && payProofLogEnabled(organizationConfiguration);
  if (!enabled) return null;
  return <StewardSharedPayProofContent client={client} />;
}

function StewardSharedPayProofContent({ client }) {
  const { t, lang } = useLang();
  const headingId = useId();
  const [entries, setEntries] = useState([]);
  const [serverEnabled, setServerEnabled] = useState(true);
  const [loading, setLoading] = useState(true);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [loadError, setLoadError] = useState(null);
  const [hasMore, setHasMore] = useState(false);
  const [nextCursor, setNextCursor] = useState(null);
  const [totalCount, setTotalCount] = useState(0);
  const [busyFileId, setBusyFileId] = useState(null);
  const [fileError, setFileError] = useState(null);
  const busyRef = useRef(new Set());
  const loadGen = useRef(0);

  const loadShared = useCallback(async ({ append = false, cursor = null } = {}) => {
    const gen = ++loadGen.current;
    if (append) setLoadingOlder(true);
    else setLoading(true);
    setLoadError(null);
    try {
      const result = await listSharedEvidenceLogEntriesForSteward(client, {
        limit: 50,
        before: cursor?.before ?? null,
        beforeId: cursor?.beforeId ?? null,
      });
      if (loadGen.current !== gen) return;
      if (result?.enabled === false) {
        setServerEnabled(false);
        setEntries([]);
        setHasMore(false);
        setNextCursor(null);
        setTotalCount(0);
      } else {
        setServerEnabled(true);
        const page = Array.isArray(result?.entries) ? result.entries : [];
        setEntries((current) => {
          if (!append) return page;
          const seen = new Set(current.map((item) => item.id));
          return [...current, ...page.filter((item) => !seen.has(item.id))];
        });
        setHasMore(result?.hasMore === true);
        setNextCursor(result?.hasMore === true && result?.nextBefore
          ? { before: result.nextBefore, beforeId: result.nextBeforeId || null }
          : null);
        setTotalCount(typeof result?.totalCount === "number" ? result.totalCount : page.length);
      }
    } catch (error) {
      if (loadGen.current !== gen) return;
      setLoadError(isStepUpRequired(error) ? t("payProofLog.stepUpRequired") : t("payProofLog.loadFailed"));
    } finally {
      if (loadGen.current === gen) {
        setLoading(false);
        setLoadingOlder(false);
      }
    }
  }, [client, t]);

  useEffect(() => {
    void loadShared({ append: false, cursor: null });
  }, [loadShared]);

  if (!serverEnabled) return null;

  return (
    <section className="cwk-panel pay-proof-log__shared-panel" aria-labelledby={headingId}>
      <div className="cwk-panel__head">
        <div className="cwk-panel__heading">
          <h3 id={headingId} className="cwk-panel__title">{t("payProofLog.stewardSharedTitle")}</h3>
        </div>
        <p className="cwk-panel__note">{t("payProofLog.stewardSharedSub")}</p>
      </div>
      {loading && <p className="pay-proof-log__loading" role="status">{t("payProofLog.loading")}</p>}
      {!loading && loadError && (
        <div className="pay-proof-log__error-box" role="alert">
          <p>{loadError}</p>
          <button type="button" className="pay-proof-log__secondary" onClick={() => void loadShared({ append: false, cursor: null })}>
            {t("payProofLog.retry")}
          </button>
        </div>
      )}
      {!loading && !loadError && entries.length === 0 && (
        <p className="pay-proof-log__empty">{t("payProofLog.stewardSharedEmpty")}</p>
      )}
      {entries.length > 0 && (
        <div className="pay-proof-log__list">
          {entries.map((entry) => (
            <SharedEntryCard
              key={entry.id}
              entry={entry}
              client={client}
              lang={lang}
              t={t}
              busyFileId={busyFileId}
              setBusyFileId={setBusyFileId}
              busyRef={busyRef}
              fileError={fileError}
              setFileError={setFileError}
            />
          ))}
        </div>
      )}
      {!loading && entries.length > 0 && (
        <div className="pay-proof-log__pager">
          <p className="pay-proof-log__hint">
            {t("payProofLog.showingCount", { shown: entries.length, total: Math.max(totalCount, entries.length) })}
          </p>
          {hasMore && nextCursor && (
            <BusyButton
              type="button"
              className="pay-proof-log__secondary"
              pending={loadingOlder}
              onClick={() => void loadShared({ append: true, cursor: nextCursor })}
            >
              {loadingOlder ? t("payProofLog.loadingOlder") : t("payProofLog.loadOlder")}
            </BusyButton>
          )}
        </div>
      )}
    </section>
  );
}

/**
 * Case-detail view of Pay and proof entries attached to this case, visible to
 * everyone who can read the case. Stays invisible while the switch is held.
 */
export function CaseAttachedPayProofPanel({ client, caseId, organizationConfiguration }) {
  const enabled = Boolean(client && caseId) && payProofLogEnabled(organizationConfiguration);
  if (!enabled) return null;
  return <CaseAttachedPayProofContent client={client} caseId={caseId} />;
}

function CaseAttachedPayProofContent({ client, caseId }) {
  const { t, lang } = useLang();
  const headingId = useId();
  const [entries, setEntries] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(null);
  const [busyFileId, setBusyFileId] = useState(null);
  const [fileError, setFileError] = useState(null);
  const busyRef = useRef(new Set());
  const loadGen = useRef(0);

  const loadAttached = useCallback(async () => {
    const gen = ++loadGen.current;
    setLoading(true);
    setLoadError(null);
    try {
      const result = await listCaseAttachedEvidenceLogEntries(client, caseId);
      if (loadGen.current !== gen) return;
      setEntries(Array.isArray(result?.entries) ? result.entries : []);
    } catch (error) {
      if (loadGen.current !== gen) return;
      setLoadError(isStepUpRequired(error) ? t("payProofLog.stepUpRequired") : t("payProofLog.loadFailed"));
    } finally {
      if (loadGen.current === gen) setLoading(false);
    }
  }, [client, caseId, t]);

  useEffect(() => {
    void loadAttached();
  }, [loadAttached]);

  if (!loading && !loadError && entries.length === 0) return null;

  return (
    <section className="case-files pay-proof-log__case-panel" aria-labelledby={headingId}>
      <div className="case-files__head">
        <div>
          <h3 id={headingId}>{t("payProofLog.caseAttachedTitle")}</h3>
          <p>{t("payProofLog.caseAttachedSub", { audience: formatCaseReadableAudienceList(lang) })}</p>
        </div>
      </div>
      {loading && <p className="pay-proof-log__loading" role="status">{t("payProofLog.loading")}</p>}
      {!loading && loadError && (
        <div className="pay-proof-log__error-box" role="alert">
          <p>{loadError}</p>
          <button type="button" className="pay-proof-log__secondary" onClick={() => void loadAttached()}>
            {t("payProofLog.retry")}
          </button>
        </div>
      )}
      {entries.length > 0 && (
        <div className="pay-proof-log__list">
          {entries.map((entry) => (
            <SharedEntryCard
              key={entry.id}
              entry={entry}
              client={client}
              lang={lang}
              t={t}
              busyFileId={busyFileId}
              setBusyFileId={setBusyFileId}
              busyRef={busyRef}
              fileError={fileError}
              setFileError={setFileError}
            />
          ))}
        </div>
      )}
    </section>
  );
}
