import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { WageClaimDeadlinesPanel } from "../../components/WageClaimDeadlinesPanel.jsx";
import { paySignalCopy } from "../../lib/i18n/payPracticeSignals.js";
import { BusyButton } from "../../components/BusyControls.jsx";
import { EvidenceUpload } from "../../components/EvidenceUpload.jsx";
import { useLang } from "../../lib/LanguageContext.jsx";
import { runBusyWrite } from "../../lib/busyWrite.js";
import { formatCalendarDay, formatGroupMoment } from "../../lib/i18n/zonedDates.js";
import { zonedDateTimeInputToIso } from "../../lib/localDateTime.js";
import { isStepUpRequired } from "../../lib/sessionRestriction.js";
import { useKeptForm } from "../../lib/keptDrafts.jsx";
import { useKeptSend } from "../../lib/keptSend.js";
import { isConfirmedRefusal } from "../../lib/outbox.js";
import { duringTypedTextWrite, useStepUpText } from "../../lib/stepUpText.js";
import { groupTimeZone } from "../../lib/zoneTime.js";
import "../../lib/i18n/features/payProofLogStrings.js";
import { caseTypeLabel } from "../../lib/caseTypes.js";
import {
  NO_ENTRY_REQUEST,
  PAY_PROOF_ENTRY_KINDS,
  PAY_PROOF_LIMITS,
  entryRequest,
  entryTryFailed,
  filingCategoryForEntryKind,
  formatCaseReadableAudienceList,
  formatHourlyRateCents,
  payProofCaseType,
  payProofCaseTypeChoices,
  validateEvidenceLogDraft,
} from "./payProofLog.js";
import {
  archiveEvidenceLogEntry,
  attachEvidenceLogToCase,
  createEvidenceLogEntry,
  detachEvidenceLogFromCase,
  downloadEvidenceLogFile,
  listMyEvidenceLogEntries,
  removeEvidenceLogFile,
  setEvidenceLogShare,
  uploadEvidenceLogFile,
} from "./payProofLogApi.js";
import { WHERE_TO_FILE_CATEGORIES } from "../rightsLibrary/rightsLawLibrary.js";
import { EvidencePack } from "./EvidencePack.jsx";
import { sharedDemoPracticeRefusalKey } from "../../lib/rpcErrorText.js";
import "./PayAndProofLog.css";
import SpokenMessage from "../../components/SpokenMessage.jsx";

const INITIAL_DRAFT = Object.freeze({
  entryKind: "pay_offer",
  title: "",
  notes: "",
  workDate: "",
  hoursWorked: "",
  payOfferFacility: "",
  payOfferShiftDate: "",
  payOfferShiftStartTime: "",
  payOfferShiftEndTime: "",
  payOfferRole: "",
  payOfferRate: "",
  payOfferCurrency: "USD",
  payOfferAgency: "",
  witnessName: "",
  witnessContact: "",
  ...NO_ENTRY_REQUEST,
});

// The kind alone is a choice, not something written, and the request key is ours.
const writtenIn = (draft) => Object.keys(INITIAL_DRAFT).some((name) => name !== "entryKind" && !(name in NO_ENTRY_REQUEST) && String(draft[name] ?? "").trim() !== INITIAL_DRAFT[name]);
// Two drafts with the same words: the tries they remember are not words.
const sameWords = (a, b) => JSON.stringify({ ...a, ...NO_ENTRY_REQUEST }) === JSON.stringify({ ...b, ...NO_ENTRY_REQUEST });
const newCaseWritten = ({ title, includeNotes, from }) => Boolean(includeNotes) || (Boolean(String(title).trim()) && title !== from);

function EntryReferral({ kind, onOpen }) {
  const { t } = useLang();
  const [choosing, setChoosing] = useState(false);
  const category = filingCategoryForEntryKind(kind);
  return (
    <div className="pay-proof-log__actions pay-proof-log__referral">
      <button
        type="button"
        className="pay-proof-log__secondary"
        aria-expanded={category ? undefined : choosing}
        onClick={() => category ? onOpen(category) : setChoosing(!choosing)}
      >
        {t("whereToFile.openFromCard")}
      </button>
      {choosing && WHERE_TO_FILE_CATEGORIES.map((topic) => (
        <button key={topic} type="button" className="pay-proof-log__secondary" onClick={() => onOpen(topic)}>
          {t(`whereToFile.category.${topic}`)}
        </button>
      ))}
    </div>
  );
}

function EntryFiling({ client, entry }) {
  const { t } = useLang();
  const [topic, setTopic] = useState(null);
  const api = useMemo(() => {
    async function windows(state, schedule) {
      const { data, error } = await client.rpc("evidence_log_filing_windows", {
        p_entry_id: entry.id, p_topic: topic, p_state: state, p_schedule: schedule,
      });
      if (error || !data || (schedule && (!Number.isInteger(data.pending) || data.pending < 0
        || data.enabled !== true || data.applicable !== true || !Array.isArray(data.windows) || !data.windows.length))) throw new Error("Filing unavailable");
      return data;
    }
    return {
      loadFilingWindowsForKind: (_kind, _day, state) => windows(state, false),
      scheduleEntry: (state) => windows(state, true),
    };
  }, [client, entry.id, topic]);
  return (
    <>
      {["wage", "retaliation"].map((kind) => (
        <button key={kind} type="button" className="cwk-btn cwk-btn--ghost"
          aria-expanded={topic === kind} onClick={() => setTopic(topic === kind ? null : kind)}>
          {t(kind === "wage" ? "caseworkDeadlines.filingWindows.logWage" : "caseworkDeadlines.filingWindows.logRetaliation")}
        </button>
      ))}
      {topic && <WageClaimDeadlinesPanel key={topic} logEntryKind={topic} featureEnabled api={api} />}
    </>
  );
}

function PayRanges({ client, entry }) {
  const { t, lang } = useLang();
  const [result, setResult] = useState(null);
  const [pending, setPending] = useState(false);
  const [retry, setRetry] = useState(null);
  const [confirmation, setConfirmation] = useState("");
  const busy = useRef(false);

  const compare = useCallback(async (include = null) => {
    if (busy.current) return;
    busy.current = true;
    setPending(true);
    setRetry(null);
    setConfirmation("");
    try {
      const { data, error } = await client.rpc("member_pay_offer_ranges", {
        p_entry_id: entry.id, p_include: include,
      });
      if (error || typeof data?.included !== "boolean" || (include !== null && data.included !== include)) {
        throw error || new Error("Unconfirmed pay range");
      }
      setResult(data);
      if (include !== null) setConfirmation(include ? "payProofLog.poolAdded" : "payProofLog.poolRemoved");
    } catch (error) {
      setResult(null);
      setRetry({ include, stepUp: isStepUpRequired(error) });
    } finally {
      busy.current = false;
      setPending(false);
    }
  }, [client, entry.id]);

  function band(value) {
    if (!value) return t("payProofLog.poolHidden");
    const money = (cents) => new Intl.NumberFormat(lang, {
      style: "currency", currency: entry.payOffer.currency, maximumFractionDigits: 0,
    }).format(cents / 100);
    return t(value.middle ? "payProofLog.poolMiddle" : "payProofLog.poolRange", {
      band: `${money(value.lowCents)}–${money(value.highCents)}`,
    });
  }

  useEffect(() => { void compare(); }, [compare]);
  return (
    <div className="pay-proof-log__structured">
      {pending && <p role="status">{t("payProofLog.poolPending")}</p>}
      {retry && <>
        <p role="alert">{t(retry.stepUp ? "payProofLog.stepUpRequired" : "payProofLog.poolFailed")}</p>
        <button type="button" className="pay-proof-log__secondary" onClick={() => void compare(retry.include)}>
          {t("payProofLog.poolRetry")}
        </button>
      </>}
      {result && <>
        <p>{t("payProofLog.poolShift")}: {entry.payOffer.shiftStart && entry.payOffer.shiftEnd
          ? band(result.shift) : t("payProofLog.poolMissing")}</p>
        <p>{t("payProofLog.poolWeek")}: {band(result.week)}</p>
        <p className="pay-proof-log__hint">{t("payProofLog.poolInfo")}</p>
        <label className="pay-proof-log__checkbox">
          <input type="checkbox" checked={result.included} aria-busy={pending}
            onChange={(event) => void compare(event.currentTarget.checked)} />
          {t("payProofLog.poolChoice")}
        </label>
        {confirmation && <SpokenMessage>{t(confirmation)}</SpokenMessage>}
      </>}
    </div>
  );
}

export function PayAndProofLog({ client, packEnabled = false, rangesEnabled = false, filingEnabled = false, patternsEnabled = false, onOpenCases = null, onOpenWhereToFile = null }) {
  const { t, lang, caseTypes, shutOffAndLegalThreatEnabled = false } = useLang();
  const caseTypeOptions = useMemo(
    () => payProofCaseTypeChoices(caseTypes, shutOffAndLegalThreatEnabled),
    [caseTypes, shutOffAndLegalThreatEnabled],
  );
  const defaultCaseType = payProofCaseType(caseTypeOptions);
  const [comparisonId, setComparisonId] = useState(null);
  const baseId = useId();
  const [entries, setEntries] = useState([]);
  const [cases, setCases] = useState([]);
  const [timeZone, setTimeZone] = useState(null);
  const [serverEnabled, setServerEnabled] = useState(true);
  const [loading, setLoading] = useState(Boolean(client));
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [loadError, setLoadError] = useState(null);
  const [filterKind, setFilterKind] = useState("all");
  const [hasMore, setHasMore] = useState(false);
  const [nextCursor, setNextCursor] = useState(null);
  const [totalCount, setTotalCount] = useState(0);
  const [countsByKind, setCountsByKind] = useState({});

  const [draft, setDraft] = useState(() => ({ ...INITIAL_DRAFT }));
  // A new entry, whole: its words mean little without their kind and date.
  const entryKey = "pay-proof-new";
  useStepUpText(entryKey, () => (draft.title.trim() || draft.notes.trim() ? draft : null), (kept) => setDraft(kept));
  const [fieldErrors, setFieldErrors] = useState({});
  const [saveError, setSaveError] = useState(null);
  const [saveConfirm, setSaveConfirm] = useState("");
  // A menu press keeps the entry, and one that was being saved waits for its
  // answer (keptSend.js). An answer meant for an earlier visit, or one that
  // never came, reads the list again.
  const entrySend = useKeptSend("pay-proof.entry", {
    read: () => (writtenIn(draft) ? { draft } : null),
    restore: (kept) => setDraft(kept.draft),
    label: () => t("payProofLog.leaveEntry"),
    reset: () => setDraft({ ...INITIAL_DRAFT }),
    same: (a, b) => sameWords(a.draft, b.draft),
    ended: ({ saved, error, result }, { draft: sent, words }, elsewhere) => {
      if (!saved) {
        // Only a refusal the server proved may say that nothing was saved.
        // Otherwise the list shows what arrived, and the kept key makes the
        // next press safe, unless a try of these words had to go without one.
        const refused = isStepUpRequired(error) || isConfirmedRefusal(error);
        const { safe, check, requests } = entryTryFailed(sent, words, error);
        setDraft((now) => ({ ...now, requests }));
        const said = t(sharedDemoPracticeRefusalKey(error) ?? (isStepUpRequired(error) ? "payProofLog.stepUpRequired" : refused ? "payProofLog.saveFailed" : safe ? "payProofLog.maybeSaved" : "offline.unconfirmed"));
        setSaveError(refused && check ? `${said} ${t("payProofLog.earlierTry")}` : said);
        if (!refused) void loadLog();
        return;
      }
      const { created, again } = result;
      if (filterKind === "all" || filterKind === created.entryKind) {
        setEntries((current) => [created, ...current.filter((item) => item.id !== created.id)]);
      }
      // An entry sent again may be counted already: the list says.
      if (elsewhere || again) void loadLog();
      else {
        setTotalCount((count) => count + 1);
        setCountsByKind((counts) => ({ ...counts, [created.entryKind]: (counts[created.entryKind] || 0) + 1 }));
      }
      setDraft((now) => (sameWords(now, sent) ? { ...INITIAL_DRAFT, entryKind: sent.entryKind } : { ...now, ...NO_ENTRY_REQUEST }));
      const stamped = formatGroupMoment(created.recordedAt, lang, created.timeZone || groupTimeZone(timeZone));
      setSaveConfirm(t("payProofLog.savedConfirm", { time: stamped }));
    },
  });
  const saving = entrySend.waiting;

  const [busyEntryId, setBusyEntryId] = useState(null);
  const [entryNotice, setEntryNotice] = useState({});
  const [uploadOpenFor, setUploadOpenFor] = useState(null);
  const [attachCaseSelection, setAttachCaseSelection] = useState({});
  const [newCaseOpenFor, setNewCaseOpenFor] = useState(null);
  const [newCaseDraft, setNewCaseDraft] = useState({});
  const caseForm = useKeptForm("pay-proof.new-case", {
    read: () => {
      const drafts = Object.fromEntries(Object.entries(newCaseDraft).filter(([id, item]) => newCaseWritten(item) && !entries.some((entry) => entry.id === id && entry.attachedCaseId)));
      return Object.keys(drafts).length ? { drafts, open: newCaseOpenFor } : null;
    },
    restore: (kept) => { setNewCaseDraft(kept.drafts); setNewCaseOpenFor(kept.open); },
    label: () => t("payProofLog.leaveNewCase"),
    reset: () => { setNewCaseDraft({}); setNewCaseOpenFor(null); void loadLog(); },
  });
  // A case an earlier visit was making is made or refused: the list says which.
  const making = useRef(false);
  useEffect(() => {
    if (making.current && !caseForm.saving) void loadLog();
    making.current = caseForm.saving;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only the end of that save reads the list
  }, [caseForm.saving]);
  const [archiveConfirmFor, setArchiveConfirmFor] = useState(null);

  const busyWriteRef = useRef(new Set());
  const loadGen = useRef(0);

  const loadLog = useCallback(async ({ kind = filterKind, append = false, cursor = null } = {}) => {
    if (!client) {
      setLoading(false);
      return;
    }
    const gen = ++loadGen.current;
    if (append) setLoadingOlder(true);
    else setLoading(true);
    setLoadError(null);
    try {
      const result = await listMyEvidenceLogEntries(client, {
        kind: kind === "all" ? null : kind,
        limit: 50,
        before: cursor?.before ?? null,
        beforeId: cursor?.beforeId ?? null,
      });
      if (loadGen.current !== gen) return;
      if (result?.enabled === false) {
        setServerEnabled(false);
        setEntries([]);
        setCases([]);
        setHasMore(false);
        setNextCursor(null);
        setTotalCount(0);
        setCountsByKind({});
      } else {
        setServerEnabled(true);
        const pageEntries = Array.isArray(result?.entries) ? result.entries : [];
        setEntries((current) => {
          if (!append) return pageEntries;
          const seen = new Set(current.map((item) => item.id));
          return [...current, ...pageEntries.filter((item) => !seen.has(item.id))];
        });
        if (!append && Array.isArray(result?.cases)) {
          setCases(result.cases);
        }
        setTimeZone(result?.timeZone || null);
        setHasMore(result?.hasMore === true);
        setNextCursor(result?.hasMore === true && result?.nextBefore
          ? { before: result.nextBefore, beforeId: result.nextBeforeId || null }
          : null);
        if (typeof result?.totalCount === "number") {
          setTotalCount(result.totalCount);
        } else if (!append) {
          setTotalCount(pageEntries.length);
        }
        if (result?.countsByKind && typeof result.countsByKind === "object") {
          setCountsByKind(result.countsByKind);
        } else if (!append && kind === "all") {
          const derived = {};
          for (const item of pageEntries) derived[item.entryKind] = (derived[item.entryKind] || 0) + 1;
          setCountsByKind(derived);
        }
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
  }, [client, filterKind, t]);

  useEffect(() => {
    void loadLog({ kind: filterKind, append: false, cursor: null });
  }, [loadLog, filterKind]);

  if (!serverEnabled) return null;

  const activeZone = groupTimeZone(timeZone);

  function updateField(name, value) {
    setDraft((current) => ({ ...current, [name]: value }));
    setFieldErrors((current) => (current[name] ? { ...current, [name]: undefined } : current));
    if (saveError) setSaveError(null);
  }

  function showEntryMessage(entryId, kind, text) {
    setEntryNotice((current) => ({ ...current, [entryId]: { kind, text } }));
  }

  async function handleSave(event) {
    if (event) event.preventDefault();
    setSaveConfirm("");
    setSaveError(null);

    const validated = validateEvidenceLogDraft(draft, {
      resolveZonedDateTime: (localValue) => zonedDateTimeInputToIso(localValue, activeZone),
      timeZone: activeZone,
    });
    if (!validated.ok) {
      setFieldErrors(validated.errors);
      setSaveError(t("payProofLog.error.reviewFields"));
      return;
    }
    if (!client) {
      setSaveError(t("payProofLog.noLiveClient"));
      return;
    }

    await runBusyWrite(busyWriteRef, "pay-proof-create", async () => {
      setFieldErrors({});
      const { again, words, requestKey, requests } = entryRequest(draft, validated.payload, () => crypto.randomUUID());
      setDraft((now) => ({ ...now, requests }));
      await entrySend.send({ draft: { ...draft, requests }, words }, () => duringTypedTextWrite(entryKey, async () => ({ again, created: await createEvidenceLogEntry(client, validated.payload, requestKey) }),
        { sent: (typed) => typed.title === draft.title && typed.notes === draft.notes }));
    });
  }

  async function handleToggleShare(entry) {
    if (!client) return;
    const nextShared = !entry.sharedWithSteward;
    if (!nextShared && entry.attachedCaseId) {
      showEntryMessage(entry.id, "error", t("payProofLog.unshareBlockedAttached"));
      return;
    }
    await runBusyWrite(busyWriteRef, `share:${entry.id}`, async () => {
      setBusyEntryId(entry.id);
      try {
        const updated = await setEvidenceLogShare(client, entry.id, nextShared);
        setEntries((current) => current.map((item) => (item.id === updated.id ? updated : item)));
        showEntryMessage(entry.id, "ok", t(nextShared ? "payProofLog.shareConfirmed" : "payProofLog.unshareConfirmed"));
      } catch (error) {
        showEntryMessage(entry.id, "error", t(sharedDemoPracticeRefusalKey(error) ?? (isStepUpRequired(error) ? "payProofLog.stepUpRequired" : "payProofLog.shareFailed")));
      } finally {
        setBusyEntryId(null);
      }
    });
  }

  async function handleAttachExisting(entry) {
    const selectedCaseId = attachCaseSelection[entry.id] || "";
    if (!client || !selectedCaseId) return;
    await runBusyWrite(busyWriteRef, `attach:${entry.id}`, async () => {
      setBusyEntryId(entry.id);
      try {
        const updated = await attachEvidenceLogToCase(client, { entryId: entry.id, caseId: selectedCaseId });
        setEntries((current) => current.map((item) => (item.id === updated.id ? updated : item)));
        showEntryMessage(entry.id, "ok", t("payProofLog.attachConfirmed"));
      } catch (error) {
        showEntryMessage(entry.id, "error", t(sharedDemoPracticeRefusalKey(error) ?? (isStepUpRequired(error) ? "payProofLog.stepUpRequired" : "payProofLog.attachFailed")));
      } finally {
        setBusyEntryId(null);
      }
    });
  }

  async function handleAttachNewCase(entry) {
    const draftCase = newCaseDraft[entry.id] || { title: entry.title, caseType: defaultCaseType, includeNotes: false };
    const cleanTitle = String(draftCase.title || "").trim();
    if (!client || !cleanTitle) return;
    await runBusyWrite(busyWriteRef, `attach-new:${entry.id}`, async () => {
      setBusyEntryId(entry.id);
      try {
        const updated = await caseForm.save(async () => {
          const attached = await attachEvidenceLogToCase(client, {
            entryId: entry.id,
            caseId: null,
            newCaseTitle: cleanTitle,
            newCaseType: payProofCaseType(caseTypeOptions, draftCase.caseType),
            includeNotes: Boolean(draftCase.includeNotes),
          });
          // Made, on screen or not: this title is not unsaved any more. One
          // kept for another entry stays.
          caseForm.forget((now) => {
            if (now.drafts[entry.id]?.title !== draftCase.title) return false;
            delete now.drafts[entry.id];
            return Object.keys(now.drafts).length === 0;
          });
          return attached;
        });
        setNewCaseDraft(({ [entry.id]: _made, ...others }) => others);
        setEntries((current) => current.map((item) => (item.id === updated.id ? updated : item)));
        if (updated.attachedCase) {
          setCases((current) => [updated.attachedCase, ...current.filter((c) => c.id !== updated.attachedCase.id)]);
        }
        setNewCaseOpenFor(null);
        showEntryMessage(entry.id, "ok", t(updated.alreadyAttached ? "payProofLog.alreadyAttached" : "payProofLog.attachConfirmed"));
      } catch (error) {
        showEntryMessage(entry.id, "error", t(sharedDemoPracticeRefusalKey(error) ?? (isStepUpRequired(error) ? "payProofLog.stepUpRequired" : "payProofLog.attachFailed")));
      } finally {
        setBusyEntryId(null);
      }
    });
  }

  async function handleDetachCase(entry) {
    if (!client) return;
    await runBusyWrite(busyWriteRef, `detach:${entry.id}`, async () => {
      setBusyEntryId(entry.id);
      try {
        const updated = await detachEvidenceLogFromCase(client, entry.id);
        setEntries((current) => current.map((item) => (item.id === updated.id ? updated : item)));
        showEntryMessage(entry.id, "ok", t("payProofLog.detachConfirmed"));
      } catch (error) {
        showEntryMessage(entry.id, "error", t(sharedDemoPracticeRefusalKey(error) ?? (isStepUpRequired(error) ? "payProofLog.stepUpRequired" : "payProofLog.attachFailed")));
      } finally {
        setBusyEntryId(null);
      }
    });
  }

  async function handleArchiveEntry(entry) {
    if (!client) return;
    await runBusyWrite(busyWriteRef, `archive:${entry.id}`, async () => {
      setBusyEntryId(entry.id);
      try {
        await archiveEvidenceLogEntry(client, entry.id);
        setComparisonId(null);
        setEntries((current) => current.filter((item) => item.id !== entry.id));
        setTotalCount((count) => Math.max(0, count - 1));
        setCountsByKind((counts) => ({
          ...counts,
          [entry.entryKind]: Math.max(0, (counts[entry.entryKind] || 0) - 1),
        }));
        setArchiveConfirmFor(null);
        setSaveConfirm(t("payProofLog.archiveConfirmed"));
      } catch (error) {
        showEntryMessage(entry.id, "error", t(sharedDemoPracticeRefusalKey(error) ?? (isStepUpRequired(error) ? "payProofLog.stepUpRequired" : "payProofLog.archiveFailed")));
      } finally {
        setBusyEntryId(null);
      }
    });
  }

  async function handleOpenFile(entryId, file) {
    if (!client) return;
    await runBusyWrite(busyWriteRef, `open-file:${file.id}`, async () => {
      setBusyEntryId(entryId);
      try {
        const blob = await downloadEvidenceLogFile(client, file.id);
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
        showEntryMessage(entryId, "error", isStepUpRequired(error) ? t("payProofLog.stepUpRequired") : t("payProofLog.fileOpenFailed"));
      } finally {
        setBusyEntryId(null);
      }
    });
  }

  async function handleRemoveFile(entryId, fileId) {
    if (!client) return;
    await runBusyWrite(busyWriteRef, `remove-file:${fileId}`, async () => {
      setBusyEntryId(entryId);
      try {
        await removeEvidenceLogFile(client, fileId);
        setEntries((current) => current.map((item) => (
          item.id === entryId
            ? { ...item, files: (item.files || []).filter((f) => f.id !== fileId) }
            : item
        )));
        showEntryMessage(entryId, "ok", t("payProofLog.fileRemoved"));
      } catch (error) {
        showEntryMessage(entryId, "error", isStepUpRequired(error) ? t("payProofLog.stepUpRequired") : t("payProofLog.fileRemoveFailed"));
      } finally {
        setBusyEntryId(null);
      }
    });
  }

  const visibleEntries = entries;
  const filteredTotal = filterKind === "all" ? totalCount : (countsByKind[filterKind] || 0);
  const caseAudience = formatCaseReadableAudienceList(lang);

  return (
    <section className="pay-proof-log" aria-labelledby={`${baseId}-heading`}>
      <header className="pay-proof-log__head">
        <h2 id={`${baseId}-heading`}>{t("payProofLog.sectionTitle")}</h2>
        <p className="pay-proof-log__sub">{t("payProofLog.sectionSub")}</p>
        <p className="pay-proof-log__privacy">{t("payProofLog.privacyBanner")}</p>
      </header>

      <form className="pay-proof-log__form" onSubmit={handleSave} noValidate>
        <h3>{t("payProofLog.newEntryHeading")}</h3>

        <div className="pay-proof-log__field">
          <label htmlFor={`${baseId}-kind`}>{t("payProofLog.kindLabel")}</label>
          <select
            id={`${baseId}-kind`}
            value={draft.entryKind}
            onChange={(event) => updateField("entryKind", event.currentTarget.value)}
            aria-invalid={Boolean(fieldErrors.entryKind)}
          >
            {PAY_PROOF_ENTRY_KINDS.map((kind) => (
              <option key={kind} value={kind}>{t(`payProofLog.kind.${kind}`)}</option>
            ))}
          </select>
          {fieldErrors.entryKind && <p className="pay-proof-log__error" role="alert">{t(`payProofLog.error.${fieldErrors.entryKind}`)}</p>}
        </div>

        <div className="pay-proof-log__field">
          <label htmlFor={`${baseId}-title`}>{t("payProofLog.titleLabel")}</label>
          <p className="pay-proof-log__hint" id={`${baseId}-title-hint`}>{t("payProofLog.titleHint")}</p>
          <input
            id={`${baseId}-title`}
            type="text"
            value={draft.title}
            placeholder={t("payProofLog.titlePlaceholder")}
            aria-describedby={`${baseId}-title-hint`}
            aria-invalid={Boolean(fieldErrors.title)}
            onChange={(event) => updateField("title", event.currentTarget.value)}
          />
          {fieldErrors.title && <p className="pay-proof-log__error" role="alert">{t(`payProofLog.error.${fieldErrors.title}`)}</p>}
        </div>

        {draft.entryKind === "hours" && (
          <div className="pay-proof-log__grid">
            <div className="pay-proof-log__field">
              <label htmlFor={`${baseId}-work-date`}>{t("payProofLog.workDateLabel")}</label>
              <input
                id={`${baseId}-work-date`}
                type="date"
                value={draft.workDate}
                aria-invalid={Boolean(fieldErrors.workDate)}
                onChange={(event) => updateField("workDate", event.currentTarget.value)}
              />
              {fieldErrors.workDate && <p className="pay-proof-log__error" role="alert">{t(`payProofLog.error.${fieldErrors.workDate}`)}</p>}
            </div>
            <div className="pay-proof-log__field">
              <label htmlFor={`${baseId}-hours`}>{t("payProofLog.hoursWorkedLabel")}</label>
              <p className="pay-proof-log__hint" id={`${baseId}-hours-hint`}>{t("payProofLog.hoursWorkedHint")}</p>
              <input
                id={`${baseId}-hours`}
                type="text"
                inputMode="decimal"
                value={draft.hoursWorked}
                aria-describedby={`${baseId}-hours-hint`}
                aria-invalid={Boolean(fieldErrors.hoursWorked)}
                onChange={(event) => updateField("hoursWorked", event.currentTarget.value)}
              />
              {fieldErrors.hoursWorked && <p className="pay-proof-log__error" role="alert">{t(`payProofLog.error.${fieldErrors.hoursWorked}`)}</p>}
            </div>
          </div>
        )}

        {draft.entryKind === "pay_offer" && (
          <fieldset className="pay-proof-log__fieldset">
            <legend>{t("payProofLog.payOfferGroup")}</legend>
            <div className="pay-proof-log__grid">
              <div className="pay-proof-log__field">
                <label htmlFor={`${baseId}-facility`}>{t("payProofLog.facilityLabel")}</label>
                <p className="pay-proof-log__hint" id={`${baseId}-facility-hint`}>{t("payProofLog.facilityHint")}</p>
                <input
                  id={`${baseId}-facility`}
                  type="text"
                  value={draft.payOfferFacility}
                  aria-describedby={`${baseId}-facility-hint`}
                  aria-invalid={Boolean(fieldErrors.payOfferFacility)}
                  onChange={(event) => updateField("payOfferFacility", event.currentTarget.value)}
                />
                {fieldErrors.payOfferFacility && <p className="pay-proof-log__error" role="alert">{t(`payProofLog.error.${fieldErrors.payOfferFacility}`)}</p>}
              </div>
              <div className="pay-proof-log__field">
                <label htmlFor={`${baseId}-agency`}>{t("payProofLog.agencyLabel")}</label>
                <p className="pay-proof-log__hint" id={`${baseId}-agency-hint`}>{t("payProofLog.agencyHint")}</p>
                <input
                  id={`${baseId}-agency`}
                  type="text"
                  value={draft.payOfferAgency}
                  aria-describedby={`${baseId}-agency-hint`}
                  aria-invalid={Boolean(fieldErrors.payOfferAgency)}
                  onChange={(event) => updateField("payOfferAgency", event.currentTarget.value)}
                />
                {fieldErrors.payOfferAgency && <p className="pay-proof-log__error" role="alert">{t(`payProofLog.error.${fieldErrors.payOfferAgency}`)}</p>}
              </div>
              <div className="pay-proof-log__field">
                <label htmlFor={`${baseId}-role`}>{t("payProofLog.roleLabel")}</label>
                <p className="pay-proof-log__hint" id={`${baseId}-role-hint`}>{t("payProofLog.roleHint")}</p>
                <input
                  id={`${baseId}-role`}
                  type="text"
                  value={draft.payOfferRole}
                  aria-describedby={`${baseId}-role-hint`}
                  aria-invalid={Boolean(fieldErrors.payOfferRole)}
                  onChange={(event) => updateField("payOfferRole", event.currentTarget.value)}
                />
                {fieldErrors.payOfferRole && <p className="pay-proof-log__error" role="alert">{t(`payProofLog.error.${fieldErrors.payOfferRole}`)}</p>}
              </div>
              <div className="pay-proof-log__field">
                <label htmlFor={`${baseId}-rate`}>{t("payProofLog.rateLabel")}</label>
                <p className="pay-proof-log__hint" id={`${baseId}-rate-hint`}>{t("payProofLog.rateHint")}</p>
                <input
                  id={`${baseId}-rate`}
                  type="text"
                  inputMode="decimal"
                  value={draft.payOfferRate}
                  aria-describedby={`${baseId}-rate-hint`}
                  aria-invalid={Boolean(fieldErrors.payOfferRate)}
                  onChange={(event) => updateField("payOfferRate", event.currentTarget.value)}
                />
                {fieldErrors.payOfferRate && <p className="pay-proof-log__error" role="alert">{t(`payProofLog.error.${fieldErrors.payOfferRate}`)}</p>}
              </div>
              <div className="pay-proof-log__field">
                <label htmlFor={`${baseId}-shift-date`}>{t("payProofLog.shiftDateLabel")}</label>
                <input
                  id={`${baseId}-shift-date`}
                  type="date"
                  value={draft.payOfferShiftDate}
                  aria-invalid={Boolean(fieldErrors.payOfferShiftDate)}
                  onChange={(event) => updateField("payOfferShiftDate", event.currentTarget.value)}
                />
                {fieldErrors.payOfferShiftDate && <p className="pay-proof-log__error" role="alert">{t(`payProofLog.error.${fieldErrors.payOfferShiftDate}`)}</p>}
              </div>
              <div className="pay-proof-log__field">
                <label htmlFor={`${baseId}-shift-start`}>{t("payProofLog.shiftStartLabel")}</label>
                <input
                  id={`${baseId}-shift-start`}
                  type="time"
                  value={draft.payOfferShiftStartTime}
                  aria-invalid={Boolean(fieldErrors.payOfferShiftStartTime)}
                  onChange={(event) => updateField("payOfferShiftStartTime", event.currentTarget.value)}
                />
                {fieldErrors.payOfferShiftStartTime && <p className="pay-proof-log__error" role="alert">{t(`payProofLog.error.${fieldErrors.payOfferShiftStartTime}`)}</p>}
              </div>
              <div className="pay-proof-log__field">
                <label htmlFor={`${baseId}-shift-end`}>{t("payProofLog.shiftEndLabel")}</label>
                <p className="pay-proof-log__hint" id={`${baseId}-shift-end-hint`}>{t("payProofLog.shiftEndHint")}</p>
                <input
                  id={`${baseId}-shift-end`}
                  type="time"
                  value={draft.payOfferShiftEndTime}
                  aria-describedby={`${baseId}-shift-end-hint`}
                  aria-invalid={Boolean(fieldErrors.payOfferShiftEndTime)}
                  onChange={(event) => updateField("payOfferShiftEndTime", event.currentTarget.value)}
                />
                {fieldErrors.payOfferShiftEndTime && <p className="pay-proof-log__error" role="alert">{t(`payProofLog.error.${fieldErrors.payOfferShiftEndTime}`)}</p>}
              </div>
            </div>
          </fieldset>
        )}

        {draft.entryKind === "witness" && (
          <div className="pay-proof-log__grid">
            <div className="pay-proof-log__field">
              <label htmlFor={`${baseId}-witness-name`}>{t("payProofLog.witnessNameLabel")}</label>
              <p className="pay-proof-log__hint" id={`${baseId}-witness-name-hint`}>{t("payProofLog.witnessNameHint")}</p>
              <input
                id={`${baseId}-witness-name`}
                type="text"
                value={draft.witnessName}
                aria-describedby={`${baseId}-witness-name-hint`}
                aria-invalid={Boolean(fieldErrors.witnessName)}
                onChange={(event) => updateField("witnessName", event.currentTarget.value)}
              />
              {fieldErrors.witnessName && <p className="pay-proof-log__error" role="alert">{t(`payProofLog.error.${fieldErrors.witnessName}`)}</p>}
            </div>
            <div className="pay-proof-log__field">
              <label htmlFor={`${baseId}-witness-contact`}>{t("payProofLog.witnessContactLabel")}</label>
              <p className="pay-proof-log__hint" id={`${baseId}-witness-contact-hint`}>{t("payProofLog.witnessContactHint")}</p>
              <input
                id={`${baseId}-witness-contact`}
                type="text"
                value={draft.witnessContact}
                aria-describedby={`${baseId}-witness-contact-hint`}
                aria-invalid={Boolean(fieldErrors.witnessContact)}
                onChange={(event) => updateField("witnessContact", event.currentTarget.value)}
              />
              {fieldErrors.witnessContact && <p className="pay-proof-log__error" role="alert">{t(`payProofLog.error.${fieldErrors.witnessContact}`)}</p>}
            </div>
          </div>
        )}

        <div className="pay-proof-log__field">
          <label htmlFor={`${baseId}-notes`}>{t("payProofLog.notesLabel")}</label>
          <p className="pay-proof-log__hint" id={`${baseId}-notes-hint`}>{t("payProofLog.notesHint")}</p>
          <textarea
            id={`${baseId}-notes`}
            rows={3}
            value={draft.notes}
            aria-describedby={`${baseId}-notes-hint`}
            aria-invalid={Boolean(fieldErrors.notes)}
            onChange={(event) => updateField("notes", event.currentTarget.value)}
          />
          {fieldErrors.notes && <p className="pay-proof-log__error" role="alert">{t(`payProofLog.error.${fieldErrors.notes}`)}</p>}
        </div>

        <div className="pay-proof-log__actions">
          <BusyButton type="submit" className="pay-proof-log__primary" pending={saving}>
            {saving ? t("payProofLog.saving") : t("payProofLog.saveButton")}
          </BusyButton>
          {saveError && (
            <BusyButton type="button" className="pay-proof-log__secondary" pending={saving} onClick={() => void handleSave()}>
              {t("payProofLog.retry")}
            </BusyButton>
          )}
        </div>
        <SpokenMessage className={saveConfirm ? "pay-proof-log__status" : "sr-only"}>{saveConfirm}</SpokenMessage>
        {saveError && <p className="pay-proof-log__error" role="alert">{saveError}</p>}
      </form>

      <div className="pay-proof-log__filters" role="group" aria-label={t("payProofLog.kindLabel")}>
        <button type="button" className="pay-proof-log__chip" aria-pressed={filterKind === "all"} onClick={() => setFilterKind("all")}>
          {t("payProofLog.filterAll")} ({totalCount})
        </button>
        {PAY_PROOF_ENTRY_KINDS.map((kind) => {
          const count = countsByKind[kind] || 0;
          return (
            <button key={kind} type="button" className="pay-proof-log__chip" aria-pressed={filterKind === kind} onClick={() => setFilterKind(kind)}>
              {t(`payProofLog.kind.${kind}`)} ({count})
            </button>
          );
        })}
      </div>

      {loading && <p className="pay-proof-log__loading" role="status">{t("payProofLog.loading")}</p>}
      {!loading && loadError && (
        <div className="pay-proof-log__error-box" role="alert">
          <p>{loadError}</p>
          <button type="button" className="pay-proof-log__secondary" onClick={() => void loadLog({ kind: filterKind, append: false, cursor: null })}>{t("payProofLog.retry")}</button>
        </div>
      )}
      {!loading && !loadError && !visibleEntries.length && (
        <p className="pay-proof-log__empty">
          {totalCount ? t("payProofLog.emptyFiltered") : t("payProofLog.empty")}
        </p>
      )}

      {packEnabled && client && !loading && !loadError && visibleEntries.length > 0 && (
        <EvidencePack key={filterKind} client={client} entries={visibleEntries} />
      )}
      <div className="pay-proof-log__list">
        {visibleEntries.map((entry) => {
          const entryZone = groupTimeZone(entry.timeZone || activeZone);
          const recordedLabel = formatGroupMoment(entry.recordedAt, lang, entryZone);
          const sharedLabel = entry.sharedAt ? formatGroupMoment(entry.sharedAt, lang, entryZone) : "";
          const files = Array.isArray(entry.files) ? entry.files : [];
          const isBusy = busyEntryId === entry.id;
          const notice = entryNotice[entry.id];
          const selectedCase = attachCaseSelection[entry.id] || "";
          const caseDraft = newCaseDraft[entry.id] || { title: entry.title, caseType: defaultCaseType };

          return (
            <article className="pay-proof-log__card" key={entry.id}>
              <div className="pay-proof-log__card-head">
                <span className="pay-proof-log__kind-badge">{t(`payProofLog.kind.${entry.entryKind}`)}</span>
                <span className={entry.sharedWithSteward ? "pay-proof-log__vis pay-proof-log__vis--shared" : "pay-proof-log__vis pay-proof-log__vis--private"}>
                  {entry.sharedWithSteward ? t("payProofLog.sharedBadge") : t("payProofLog.privateBadge")}
                </span>
              </div>

              <h3 className="pay-proof-log__card-title">{entry.title}</h3>
              {filingEnabled && !entry.attachedCaseId && <EntryFiling client={client} entry={entry} />}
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

              {rangesEnabled && entry.entryKind === "pay_offer" && entry.payOffer && <>
                {patternsEnabled && <p className="pay-proof-log__hint">{paySignalCopy[lang].consent}</p>}
                <button type="button" className="pay-proof-log__secondary" aria-expanded={comparisonId === entry.id}
                  onClick={() => setComparisonId(comparisonId === entry.id ? null : entry.id)}>
                  {t("payProofLog.compare")}
                </button>
                {comparisonId === entry.id && <PayRanges client={client} entry={entry} />}
              </>}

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
              {onOpenWhereToFile && <EntryReferral kind={entry.entryKind} onOpen={onOpenWhereToFile} />}

              <div className="pay-proof-log__files">
                <div className="pay-proof-log__files-head">
                  <strong>{t("payProofLog.filesHeading", { count: files.length, max: PAY_PROOF_LIMITS.maxFilesPerEntry })}</strong>
                  {files.length < PAY_PROOF_LIMITS.maxFilesPerEntry && (
                    <button
                      type="button"
                      className="pay-proof-log__secondary"
                      onClick={() => setUploadOpenFor((current) => (current === entry.id ? null : entry.id))}
                    >
                      {uploadOpenFor === entry.id ? t("payProofLog.hideFileToggle") : t("payProofLog.addFileToggle")}
                    </button>
                  )}
                </div>
                <p className="pay-proof-log__hint">{t("payProofLog.filesLimit", { max: PAY_PROOF_LIMITS.maxFilesPerEntry })}</p>
                {files.length > 0 && (
                  <ul className="pay-proof-log__file-list">
                    {files.map((file) => (
                      <li key={file.id} className="pay-proof-log__file-row">
                        <span>{file.filename} ({Math.ceil(file.sizeBytes / 1024)} KB)</span>
                        <span className="pay-proof-log__file-actions">
                          <BusyButton type="button" className="pay-proof-log__secondary" pending={isBusy} onClick={() => void handleOpenFile(entry.id, file)}>
                            {t("payProofLog.openFile")}
                          </BusyButton>
                          <BusyButton type="button" className="pay-proof-log__secondary" pending={isBusy} onClick={() => void handleRemoveFile(entry.id, file.id)}>
                            {t("payProofLog.removeFile")}
                          </BusyButton>
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
                {uploadOpenFor === entry.id && client && (
                  <EvidenceUpload
                    scopeKey={`evidence-log:${entry.id}`}
                    onUpload={async (file, { onPhase }) => {
                      const confirmed = await uploadEvidenceLogFile(client, entry.id, file, { onPhase });
                      setEntries((current) => current.map((item) => (
                        item.id === entry.id
                          ? { ...item, files: [...(item.files || []).filter((f) => f.id !== confirmed.id), confirmed] }
                          : item
                      )));
                      setUploadOpenFor(null);
                    }}
                  />
                )}
              </div>

              <div className="pay-proof-log__share-box">
                <p className="pay-proof-log__who-sees">{t("payProofLog.whoSeesShare")}</p>
                <div className="pay-proof-log__actions">
                  <BusyButton
                    type="button"
                    className={entry.sharedWithSteward ? "pay-proof-log__secondary" : "pay-proof-log__primary"}
                    pending={isBusy}
                    disabled={Boolean(entry.sharedWithSteward && entry.attachedCaseId)}
                    disabledReason={entry.sharedWithSteward && entry.attachedCaseId ? t("payProofLog.unshareBlockedAttached") : undefined}
                    onClick={() => void handleToggleShare(entry)}
                  >
                    {entry.sharedWithSteward ? t("payProofLog.unshareButton") : t("payProofLog.shareButton")}
                  </BusyButton>
                </div>
              </div>

              <div className="pay-proof-log__case-box">
                <h4>{t("payProofLog.attachSection")}</h4>
                {entry.attachedCaseId ? (
                  <div className="pay-proof-log__attached">
                    <p>
                      <strong>
                        {entry.attachedCase
                          ? t("payProofLog.attachedBadge", { ref: entry.attachedCase.reference, title: entry.attachedCase.title })
                          : t("payProofLog.attachedUnavailableBadge")}
                      </strong>
                    </p>
                    <div className="pay-proof-log__actions">
                      {onOpenCases && entry.attachedCase && (
                        <button type="button" className="pay-proof-log__secondary" onClick={onOpenCases}>
                          {t("payProofLog.openCases")}
                        </button>
                      )}
                      <BusyButton type="button" className="pay-proof-log__secondary" pending={isBusy} onClick={() => void handleDetachCase(entry)}>
                        {t("payProofLog.detachButton")}
                      </BusyButton>
                    </div>
                  </div>
                ) : !entry.sharedWithSteward ? (
                  <p className="pay-proof-log__hint">{t("payProofLog.attachNeedsShare")}</p>
                ) : (
                  <div className="pay-proof-log__attach-controls">
                    <p className="pay-proof-log__who-sees">{t("payProofLog.whoSeesCaseAttach", { audience: caseAudience })}</p>
                    {cases.length > 0 && (
                      <div className="pay-proof-log__attach-row">
                        <label htmlFor={`${baseId}-case-${entry.id}`}>{t("payProofLog.attachExistingLabel")}</label>
                        <select
                          id={`${baseId}-case-${entry.id}`}
                          value={selectedCase}
                          onChange={(event) => {
                            const value = event.currentTarget.value;
                            setAttachCaseSelection((current) => ({ ...current, [entry.id]: value }));
                          }}
                        >
                          <option value="">{t("payProofLog.attachExistingNone")}</option>
                          {cases.map((c) => (
                            <option key={c.id} value={c.id}>{c.reference} — {c.title}</option>
                          ))}
                        </select>
                        <BusyButton
                          type="button"
                          className="pay-proof-log__secondary"
                          pending={isBusy}
                          disabled={!selectedCase}
                          disabledReason={!selectedCase ? t("payProofLog.attachExistingDisabledReason") : undefined}
                          onClick={() => void handleAttachExisting(entry)}
                        >
                          {t("payProofLog.attachExistingButton")}
                        </BusyButton>
                      </div>
                    )}

                    <button
                      type="button"
                      className="pay-proof-log__link-btn"
                      onClick={() => {
                        setNewCaseDraft((current) => ({
                          ...current,
                          [entry.id]: current[entry.id] || { title: entry.title, caseType: defaultCaseType, includeNotes: false, from: entry.title },
                        }));
                        setNewCaseOpenFor((current) => (current === entry.id ? null : entry.id));
                      }}
                    >
                      {t("payProofLog.openNewCaseToggle")}
                    </button>

                    {newCaseOpenFor === entry.id && (
                      <div className="pay-proof-log__new-case">
                        <div className="pay-proof-log__field">
                          <label htmlFor={`${baseId}-new-title-${entry.id}`}>{t("payProofLog.newCaseTitleLabel")}</label>
                          <input
                            id={`${baseId}-new-title-${entry.id}`}
                            type="text"
                            value={caseDraft.title}
                            onChange={(event) => {
                              const value = event.currentTarget.value;
                              setNewCaseDraft((current) => ({ ...current, [entry.id]: { ...caseDraft, title: value } }));
                            }}
                          />
                        </div>
                        <div className="pay-proof-log__field">
                          <label htmlFor={`${baseId}-new-type-${entry.id}`}>{t("payProofLog.newCaseTypeLabel")}</label>
                          <select
                            id={`${baseId}-new-type-${entry.id}`}
                            value={payProofCaseType(caseTypeOptions, caseDraft.caseType)}
                            onChange={(event) => {
                              const value = event.currentTarget.value;
                              setNewCaseDraft((current) => ({ ...current, [entry.id]: { ...caseDraft, caseType: value } }));
                            }}
                          >
                            {caseTypeOptions.map((ct) => (
                              <option key={ct} value={ct}>{caseTypeLabel(ct, t)}</option>
                            ))}
                          </select>
                        </div>
                        {entry.notes && (
                          <label className="pay-proof-log__checkbox">
                            <input
                              type="checkbox"
                              checked={Boolean(caseDraft.includeNotes)}
                              onChange={(event) => {
                                const checked = event.currentTarget.checked;
                                setNewCaseDraft((current) => ({ ...current, [entry.id]: { ...caseDraft, includeNotes: checked } }));
                              }}
                            />
                            <span>{t("payProofLog.newCaseIncludeNotes", { audience: caseAudience })}</span>
                          </label>
                        )}
                        <BusyButton
                          type="button"
                          className="pay-proof-log__primary"
                          pending={isBusy || caseForm.saving}
                          disabled={!String(caseDraft.title || "").trim()}
                          disabledReason={!String(caseDraft.title || "").trim() ? t("payProofLog.attachNewCaseDisabledReason") : undefined}
                          onClick={() => void handleAttachNewCase(entry)}
                        >
                          {t("payProofLog.attachNewCaseButton")}
                        </BusyButton>
                      </div>
                    )}
                  </div>
                )}
              </div>

              <div className="pay-proof-log__foot">
                {archiveConfirmFor === entry.id ? (
                  <div className="pay-proof-log__confirm-remove" role="alert">
                    <p>{t("payProofLog.archiveConfirm")}</p>
                    <div className="pay-proof-log__actions">
                      <BusyButton type="button" className="pay-proof-log__danger" pending={isBusy} onClick={() => void handleArchiveEntry(entry)}>
                        {t("payProofLog.archiveConfirmYes")}
                      </BusyButton>
                      <button type="button" className="pay-proof-log__secondary" onClick={() => setArchiveConfirmFor(null)}>
                        {t("payProofLog.cancel")}
                      </button>
                    </div>
                  </div>
                ) : (
                  <button type="button" className="pay-proof-log__danger-link" onClick={() => setArchiveConfirmFor(entry.id)}>
                    {t("payProofLog.archiveButton")}
                  </button>
                )}
              </div>

              {notice && (
                <SpokenMessage
                  className={notice.kind === "error" ? "pay-proof-log__error" : "pay-proof-log__status"}
                  urgent={notice.kind === "error"}
                >
                  {notice.text}
                </SpokenMessage>
              )}
            </article>
          );
        })}
      </div>

      {!loading && visibleEntries.length > 0 && (
        <div className="pay-proof-log__pager">
          <p className="pay-proof-log__hint">
            {t("payProofLog.showingCount", { shown: visibleEntries.length, total: Math.max(filteredTotal, visibleEntries.length) })}
          </p>
          {hasMore && nextCursor && (
            <BusyButton
              type="button"
              className="pay-proof-log__secondary"
              pending={loadingOlder}
              onClick={() => void loadLog({ kind: filterKind, append: true, cursor: nextCursor })}
            >
              {loadingOlder ? t("payProofLog.loadingOlder") : t("payProofLog.loadOlder")}
            </BusyButton>
          )}
        </div>
      )}
    </section>
  );
}
