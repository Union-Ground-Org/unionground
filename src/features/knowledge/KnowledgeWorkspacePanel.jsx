import { useCallback, useEffect, useEffectEvent, useId, useMemo, useRef, useState } from "react";
import { useKeptAgain } from "../../lib/keptDrafts.jsx";
import { useKeptFields } from "../../lib/keptFields.js";
import { Cloud, Download, FileUp, FolderPlus, History, RefreshCw, RotateCcw, ShieldCheck } from "lucide-react";
import {
  beginGoogleDriveConnection,
  clearKnowledgeSource,
  deleteKnowledgeCollection,
  disconnectGoogleDrive,
  downloadConnectedDriveFile,
  getKnowledgeIngestSource,
  knowledgeFileBlob,
  listConnectedDriveFiles,
  listGoogleDriveFilingTargets,
  isMissingConversionReviewColumnError,
  knowledgeConversionReviewColumnsAvailable,
  listKnowledgeCollections,
  listKnowledgeConversions,
  listKnowledgeReviewArticles,
  listKnowledgeRevisions,
  loadKnowledgeWorkspace,
  publishStewardLibraryFile,
  recheckKnowledgeFile,
  rejectKnowledgeConversion,
  restoreKnowledgeRevision,
  retryKnowledgeIngestSource,
  retryKnowledgeSource,
  reviewKnowledgeConversion,
  reviewStewardLibraryFile,
  setStewardFileAudience,
  saveKnowledgeCollection,
  setKnowledgeCollectionItem,
  uploadConnectedDriveFile,
  uploadStewardLibraryFile,
} from "./knowledgeApi.js";
import { KnowledgeConversionReviewCard } from "./KnowledgeConversionReviewCard.jsx";
import { KnowledgeCollectionArchive } from "./KnowledgeCollectionArchive.jsx";
import { UPLOAD_CATEGORY_KEYS, fileCategoryLabel } from "./fileCategories.js";
import { StewardFileAccessDialog, StewardSharedFiles } from "./StewardSharedFiles.jsx";
import "./knowledgeLibraryRows.css";
// Card, Status and Empty were private to this module, so the conversion review
// card re-implemented all three. They now live in a shared module that both
// this panel and that card import. They are NOT re-exported from here: this
// module imports the card, so the card importing them back would be an import
// cycle, and an unread re-export is a new unused export -- both of which
// scripts/verify-static-quality.mjs refuses.
import { Card, Empty, Status } from "./knowledgeWorkspacePrimitives.jsx";
import { useLang } from "../../lib/LanguageContext.jsx";
import { useEvidenceUploadPractice } from "../../lib/evidenceUploadPractice.js";
import { uploadPracticeErrorKey, UPLOAD_PRACTICE_NOTICE_KEY } from "../../lib/attachmentPracticeHint.js";
import { formatGroupMoment } from "../../lib/i18n/zonedDates.js";
import { groupClockKnown, useGroupTimeZone, useGroupTimeZones, useViewerTimeZone } from "../../lib/groupTimeZones.js";
import { PRIVATE_FILE_CHECKS_PER_DAY, PRIVATE_FILE_CHECKS_PER_HOUR, withObjectUrl } from "../../lib/privateFileAccess.js";
import { uploadExpiryStatus } from "../../lib/privateUploadExpiry.js";
import { BusyButton, BusySelect } from "../../components/BusyControls.jsx";
import { runBusyWrite } from "../../lib/busyWrite.js";
import { PRIVATE_UPLOAD_MAX_BYTES } from "../../lib/privateUploadValidation.js";
import SpokenMessage from "../../components/SpokenMessage.jsx";

const COLLECTION_ITEM_KIND_KEYS = new Map([
  ["kb_article", "knowledge.article"],
  ["knowledge_file", "knowledge.file"],
]);

const KNOWLEDGE_REFUSAL_KEYS = new Map([
  ["title must be between 1 and 200 characters", "knowledge.titleLengthInvalid"],
  ["file inspection required", "knowledge.inspectionRequired"],
  ["verification confirmation is required before publication", "knowledge.verificationRequired"],
  ["published document requires a new version or archive", "knowledge.publishedDocumentRequiresVersion"],
  ["knowledge ingestion is unavailable right now; try again later", "knowledge.ingestUnavailable"],
  ["only approved files can be shared with stewards", "knowledge.shared.notApproved"],
]);

// A failure whose words are ours carries their key, so that a message already
// on the page follows a change of language.
const keyedFailure = (t, key, cause) => Object.assign(new Error(t(key), { cause }), { messageKey: key });

function knowledgeFailureText(t, error) {
  if (error?.messageKey) return t(error.messageKey);
  const raw = typeof error?.message === "string" ? error.message : "";
  const message = raw.replace(/^[^:\r\n]+:\s*/u, "");
  const key = KNOWLEDGE_REFUSAL_KEYS.get(message);
  return key ? t(key) : (error?.message || t("knowledge.failed"));
}

// Past this many collections the list gets a search and folded items.
const COLLECTION_FOLD_FROM = 4;

// An archived article keeps its collection links so a restore brings it back,
// but it leaves the usual Collections list meanwhile.
function visibleCollectionItems(collection) {
  return (collection.items || []).filter((item) => !(item.kind === "kb_article" && item.status === "retired"));
}

function collectionItemLabel(t, item) {
  const kindKey = COLLECTION_ITEM_KIND_KEYS.get(item.kind);
  const kind = kindKey ? t(kindKey) : t("knowledge.collectionItem.kindUnavailable");
  return [kind, knowledgeStatusLabel(t, item.status)].join(" · ");
}

function knowledgeStatusLabel(t, status) {
  const key = `knowledge.collectionItem.status.${status}`;
  const label = t(key);
  return label === key ? t("knowledge.collectionItem.status.unavailable") : label;
}

const FILE_INDEX_STATUS_KEYS = new Map([
  ["pending", "knowledge.fileIndex.pending"],
  ["chunked", "knowledge.fileIndex.chunked"],
  ["failed", "knowledge.fileIndex.failed"],
  ["skipped_unset", "knowledge.fileIndex.skippedUnset"],
  ["embedded", "knowledge.fileIndex.embedded"],
]);

function fileIndexStatusLabel(t, status) {
  const key = FILE_INDEX_STATUS_KEYS.get(status);
  return key ? t(key) : t("knowledge.fileIndex.unavailable");
}

// Within a section the cursor advances. When the needs-review section ends the
// settled section begins, and when that ends there is nothing further to read.
function nextConversionRequest(page) {
  if (page?.hasMore) return { section: page.section, cursor: page.nextCursor };
  return page?.section === "needs_review" ? { section: "settled", cursor: null } : null;
}

function sourceHealthLabel(t, health) {
  const key = `knowledge.sourceHealth.status.${health}`;
  const label = t(key);
  return label === key ? t("knowledge.sourceHealth.status.unknown") : label;
}

// REQ-UG-TRUSTED-SOURCE-STALENESS-CHECK-20261001: the hourly roll-up of
// stale, pending and failed trusted sources (old cron/trusted-info-source-health).
function SourceHealthCheck({ health, t, lang, timeZone }) {
  const checkedAt = health.checkedAt ? new Date(health.checkedAt) : null;
  const attention = Array.isArray(health.attention) ? health.attention : [];
  return <section className="knowledge-workspace__source-health" aria-label={t("knowledge.sourceHealth.title")}>
    <div className="knowledge-workspace__row"><strong>{t("knowledge.sourceHealth.title")}</strong><Status tone={health.enabled ? "ok" : "neutral"}>{t(health.enabled ? "knowledge.sourceHealth.on" : "knowledge.sourceHealth.offShort")}</Status></div>
    {!health.enabled ? <p>{t("knowledge.sourceHealth.off")}</p> : checkedAt && !Number.isNaN(checkedAt.valueOf())
      ? <p>{t("knowledge.sourceHealth.checked", { when: formatGroupMoment(health.checkedAt, lang, timeZone), days: health.checkedStaleDays ?? health.staleDays })}</p>
      : <p>{t("knowledge.sourceHealth.notChecked")}</p>}
    {health.enabled && checkedAt && <ul className="knowledge-workspace__resource-list">
      <li><small>{t("knowledge.sourceHealth.articles", { total: health.articles?.total ?? 0, stale: health.articles?.stale ?? 0 })}</small></li>
      <li><small>{t("knowledge.sourceHealth.documents", { total: health.documents?.total ?? 0, stale: health.documents?.stale ?? 0, pending: health.documents?.pending ?? 0, failed: health.documents?.failed ?? 0 })}</small></li>
      <li><small>{t("knowledge.sourceHealth.sources", { total: health.sources?.total ?? 0, stale: health.sources?.stale ?? 0, pending: health.sources?.pending ?? 0, failed: health.sources?.failed ?? 0 })}</small></li>
    </ul>}
    {health.enabled && attention.length > 0 && <>
      <strong>{t("knowledge.sourceHealth.attention", { days: health.staleDays })}</strong>
      <ul className="knowledge-workspace__resource-list">
        {attention.map((item) => <li key={`${item.kind}-${item.id}`}><div><strong>{item.label}</strong><small>{t(`knowledge.sourceHealth.kind.${item.kind}`)} · {t(`knowledge.sourceHealth.reason.${item.reason}`)}</small></div></li>)}
      </ul>
    </>}
  </section>;
}

// The Drive card and the search provider row show the catalogue label for the
// activation state, never the stored token; an unknown state reads as not set
// up.
const ACTIVATION_STATUS_KEYS = Object.freeze({
  unset: "knowledge.unset",
  requested: "knowledge.requested",
  connected: "knowledge.connected",
  revoked: "knowledge.revoked",
  // An admin can switch a connection off (set_organization_integration_status).
  disabled: "knowledge.turnedOff",
});

// Not set up and requested wait on someone (amber),
// connected is green, revoked and turned off are neutral; a source that is
// healthy is green, partly working or not prepared amber, failed red.
function activationTone(status) {
  const key = activationStatusKey(status);
  return key === "knowledge.connected" ? "ok" : key === "knowledge.unset" || key === "knowledge.requested" ? "due" : "neutral";
}
const SOURCE_HEALTH_TONES = new Map([["healthy", "ok"], ["partial", "due"], ["unset_embedding", "due"], ["failed", "danger"]]);

function activationStatusKey(status) {
  return Object.hasOwn(ACTIVATION_STATUS_KEYS, status) ? ACTIVATION_STATUS_KEYS[status] : ACTIVATION_STATUS_KEYS.unset;
}

export function KnowledgeWorkspacePanel({
  client,
  organizationId = null,
  canStaff,
  canAdmin,
  canDriveOperate = false,
  canHealth = false,
  // A chapter's Steward, without an organization-wide role.
  canReadStewardFiles = false,
  articles = [],
  driveOutcome = "",
  onKnowledgeChanged = null,
  libraryWrites = 0,
  collectionChapterId = null,
  reviewChapterId: controlledReviewChapterId = null,
  onReviewChapterChange = null,
  onNotice,
}) {
  const { t, lang } = useLang();
  const organizationTimeZone = useGroupTimeZone();
  const practice = useEvidenceUploadPractice();
  const [snapshot, setSnapshot] = useState(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [practiceAction, setPracticeAction] = useState("");
  const [busy, setBusy] = useState(false);
  const [workspaceLoading, setWorkspaceLoading] = useState(false);
  const [reviewLoading, setReviewLoading] = useState(false);
  const [revisions, setRevisions] = useState([]);
  const [localReviewChapterId, setLocalReviewChapterId] = useState("");
  const [reviewArticles, setReviewArticles] = useState([]);
  const [revisionArticleId, setRevisionArticleId] = useState("");
  const [showArticleArchive, setShowArticleArchive] = useState(false);
  // The archived collections and removed links view, and a counter
  // of archive writes made in the list so an open view reads them again.
  const [showCollectionArchive, setShowCollectionArchive] = useState(false);
  const [collectionArchiveRevision, setCollectionArchiveRevision] = useState(0);
  const [driveFiles, setDriveFiles] = useState([]);
  // REQ-UG-DRIVE-PER-CASE-FOLDERS-20261001: "" is the shared resources
  // folder; "case:<id>" / "meeting:<id>" file into that case or meeting folder.
  const [driveFiling, setDriveFiling] = useState({ enabled: false, cases: [], meetings: [] });
  const [driveTargetKey, setDriveTargetKey] = useState("");
  const [uploadCategory, setUploadCategory] = useState("general");
  // What is typed here stays over a menu press (keptDrafts.jsx). A file cannot
  // be put back into its field: the person chooses it again.
  const collectionForm = useKeptFields("knowledge:collection", { label: () => t("leave.collection") });
  const uploadForm = useKeptFields("knowledge:upload", {
    label: () => t("leave.upload"), except: ["category"],
    also: { read: () => (uploadCategory === "general" ? null : uploadCategory), restore: setUploadCategory, reset: () => setUploadCategory("general") },
  });
  const [uploadSizeRefused, setUploadSizeRefused] = useState(false);
  const uploadFieldId = useId();
  const uploadHintId = `${uploadFieldId}-hint`;
  const uploadErrorId = `${uploadFieldId}-error`;
  const sizeValues = { max: PRIVATE_UPLOAD_MAX_BYTES / (1024 * 1024) };
  // A steward can discover a stale verdict through a denied download. The
  // member catalog gets its re-check eligibility from the listing itself.
  const [uploadPhase, setUploadPhase] = useState("");
  const [staleFileId, setStaleFileId] = useState("");
  // What a press on one row of the Steward file library led to, said in that
  // row: the list is long, and the workspace's own message is far above it.
  // { fileId, fileName, key or cause, error, checking }: words are chosen when shown.
  const [libraryFeedback, setLibraryFeedback] = useState(null);
  // Files whose last check from this open page was refused. Another press on
  // Download spends no check and says just that: somebody else may have had the
  // file checked since. Re-check still asks for a new one.
  const refusedFilesRef = useRef(new Set());
  // { file, approving } while the Steward reading step is open.
  const [accessStep, setAccessStep] = useState(null);
  const [catalogCheckingId, setCatalogCheckingId] = useState("");
  const [catalogRefusals, setCatalogRefusals] = useState([]);
  const [catalogFeedback, setCatalogFeedback] = useState(null);
  const [conversions, setConversions] = useState([]);
  const [conversionNext, setConversionNext] = useState(null);
  const [reviewColumnsAvailable, setReviewColumnsAvailable] = useState(true);
  const workspaceRequestRef = useRef(0);
  const reviewRequestRef = useRef(0);
  // Every history reset advances this, so a history response that arrives
  // after the selection changed or the review list reloaded is dropped
  // instead of putting the old revisions back.
  const historyRequestRef = useRef(0);
  // Both reads that carry Collections (the full workspace read and the
  // Collections-only refresh after a Library write) take a start number.
  // Within one workspace scope only a later-started result may replace what
  // Collections shows; the newest applied result is kept here, so one that
  // lands before the first snapshot is merged in when that snapshot settles.
  // The Collections-only refresh has its own error, so it never clears the
  // workspace or its open forms.
  const collectionsStartRef = useRef(0);
  const latestCollectionsRef = useRef(null);
  // Collections failures, kept per chapter: each stays
  // with the chapter whose read produced it, shows only while that chapter is
  // the one Collections reads (so leaving and coming back shows it again over
  // that chapter's stale list), and leaves only when a read of that same
  // chapter succeeds. A Map, so no chapter id can read an inherited property.
  // Every Try again press starts its own read, as on Main.
  const [collectionsErrors, setCollectionsErrors] = useState(() => new Map());
  // A long collection list is searchable, its item lists folded.
  const [collectionQuery, setCollectionQuery] = useState("");
  const [collectionAsked, setCollectionAsked] = useState(false);
  const [openCollections, setOpenCollections] = useState(() => new Set());
  const collectionSearchId = useId();
  const collectionsChapter = collectionChapterId || "";
  const shownCollectionsError = collectionsErrors.get(collectionsChapter) || "";
  const setChapterCollectionsError = useCallback((chapter, message) => {
    setCollectionsErrors((errors) => {
      if ((errors.get(chapter) || "") === message) return errors;
      const next = new Map(errors);
      if (message) next.set(chapter, message);
      else next.delete(chapter);
      return next;
    });
  }, []);
  const reviewChapterId = controlledReviewChapterId ?? localReviewChapterId;
  // The history is the chosen chapter's, on the clock of a reader of it.
  // While that clock is not read the row says so and prints no time.
  const historyZone = useViewerTimeZone(reviewChapterId || null);
  const historyClockKnown = groupClockKnown(useGroupTimeZones());
  const working = busy || workspaceLoading || reviewLoading;
  const pickableArticles = reviewArticles.filter((article) =>
    (article.status === "retired" && !article.contentWithheld) === showArticleArchive);
  const pickedArticle = pickableArticles.find((article) => article.id === revisionArticleId);
  const visibleRevisions = showArticleArchive ? revisions.filter((revision) =>
    revision.status === "retired" && !revision.importCandidate && revision.version === pickedArticle?.version) : revisions;
  // Every write goes through run(): one synchronous lock refuses a second
  // activation before React commits `busy` .
  const busyWriteRef = useRef(new Set());

  const driveConnected = Boolean(snapshot?.drive?.connected);
  useEffect(() => {
    let active = true;
    if (!client || !canDriveOperate || !driveConnected) {
      setDriveFiling({ enabled: false, cases: [], meetings: [] });
      return () => { active = false; };
    }
    listGoogleDriveFilingTargets(client)
      .then((result) => {
        if (active) setDriveFiling({
          enabled: result?.enabled === true,
          cases: Array.isArray(result?.cases) ? result.cases : [],
          meetings: Array.isArray(result?.meetings) ? result.meetings : [],
        });
      })
      .catch(() => { if (active) setDriveFiling({ enabled: false, cases: [], meetings: [] }); });
    return () => { active = false; };
  }, [client, canDriveOperate, driveConnected]);


  const refresh = useCallback(async () => {
    const requestId = workspaceRequestRef.current + 1;
    workspaceRequestRef.current = requestId;
    if (!client) { setSnapshot(null); setWorkspaceLoading(false); return; }
    setWorkspaceLoading(true);
    setError("");
    const readChapter = collectionChapterId || "";
    try {
      const collectionsStart = collectionsStartRef.current + 1;
      collectionsStartRef.current = collectionsStart;
      const result = await loadKnowledgeWorkspace(client, {
        staff: canStaff,
        health: canHealth,
        chapterId: collectionChapterId,
      });
      let conversionRows = [];
      let conversionRequest = null;
      let reviewColumns = true;
      // The read is bound to one organization, so without one there is no
      // ledger to ask for rather than every organization's newest rows.
      if (canStaff && organizationId) {
        try {
          const page = await listKnowledgeConversions(client, organizationId);
          conversionRows = page.conversions;
          conversionRequest = nextConversionRequest(page);
          // An empty list has no row to read the flag from, so ask the probe.
          reviewColumns = conversionRows.length
            ? conversionRows.every((row) => row.reviewColumnsAvailable !== false)
            : knowledgeConversionReviewColumnsAvailable();
        } catch (cause) {
          if (isMissingConversionReviewColumnError(cause)) {
            conversionRows = [];
            conversionRequest = null;
            reviewColumns = false;
          } else if (workspaceRequestRef.current === requestId) {
            setError(cause?.message || t("knowledge.failed"));
          }
        }
      }
      if (workspaceRequestRef.current === requestId) {
        const newer = latestCollectionsRef.current;
        const keepNewer = newer && newer.scope === requestId && newer.start > collectionsStart;
        const collections = keepNewer ? newer.collections : result.collections;
        if (!keepNewer) latestCollectionsRef.current = { scope: requestId, start: collectionsStart, collections };
        if (collectionsStartRef.current === collectionsStart) setChapterCollectionsError(readChapter, "");
        setSnapshot({ ...result, collections });
        setConversions(conversionRows);
        setConversionNext(conversionRequest);
        setReviewColumnsAvailable(reviewColumns);
        return result;
      }
    } catch (cause) {
      if (workspaceRequestRef.current === requestId) {
        setSnapshot(null);
        setConversions([]);
        setConversionNext(null);
        setReviewColumnsAvailable(true);
        setError(cause?.message || t("knowledge.failed"));
      }
    } finally {
      if (workspaceRequestRef.current === requestId) setWorkspaceLoading(false);
    }
  }, [canHealth, canStaff, client, collectionChapterId, setChapterCollectionsError, t, organizationId]);

  useEffect(() => { void refresh(); }, [refresh]);
  useKeptAgain("knowledge:", () => refresh());

  useEffect(() => () => {
    workspaceRequestRef.current += 1;
    reviewRequestRef.current += 1;
  }, []);

  // Collections alone, in place: the rest of the snapshot, the open forms and
  // the conversion ledger stay as they are. A failure keeps the shown list
  // and says so inside Collections, with its own retry. A newer full
  // workspace read (another identity or chapter) wins over this one. A shown
  // failure and its retry stay while a retry runs, over the list they say
  // is stale, and leave only when the newest read of this scope succeeds.
  const refreshCollections = useCallback(async () => {
    if (!client) return;
    const scope = workspaceRequestRef.current;
    const start = collectionsStartRef.current + 1;
    collectionsStartRef.current = start;
    try {
      const read = await listKnowledgeCollections(client, { staff: canStaff, chapterId: collectionChapterId });
      // Another chapter or account started since: its own reads decide.
      if (workspaceRequestRef.current !== scope) return;
      const latest = latestCollectionsRef.current;
      if (latest && latest.scope === scope && latest.start > start) return;
      const collections = Array.isArray(read) ? read : [];
      latestCollectionsRef.current = { scope, start, collections };
      // Before the first snapshot there is nothing to update yet; the full
      // read merges this newer list when it settles.
      setSnapshot((shown) => shown ? { ...shown, collections } : shown);
      if (collectionsStartRef.current === start) setChapterCollectionsError(collectionChapterId || "", "");
    } catch (cause) {
      if (workspaceRequestRef.current === scope && collectionsStartRef.current === start) {
        setChapterCollectionsError(collectionChapterId || "", knowledgeFailureText(t, cause));
      }
    }
  }, [canStaff, client, collectionChapterId, setChapterCollectionsError, t]);


  // A save or archive in the Library editor changes articles this panel
  // fetched on its own: reload Collections, so it stops listing an archived
  // placement, and the review list, so the regular picker and Archived
  // articles never show the pre-write status, dropping a stale selection.
  // Both run even when no review chapter is selected.
  const reloadAfterLibraryWrite = useEffectEvent(() => {
    void refreshCollections();
    void reloadReviewChapter();
  });
  useEffect(() => {
    if (libraryWrites > 0) reloadAfterLibraryWrite();
  }, [libraryWrites]);

  useEffect(() => {
    if (driveOutcome === "connected") setNotice(t("knowledge.driveConnected"));
    if (driveOutcome === "failed") setError(t("knowledge.driveFailed"));
  }, [t, driveOutcome]);

  async function run(action, { reload = true, success = true, documentAction = "", fileId = "", onPractice, onFailure } = {}) {
    if (working) return null;
    if (documentAction && practice) {
      onPractice?.();
      setError(""); setNotice(""); setPracticeAction(documentAction);
      return null;
    }
    const outcome = await runBusyWrite(busyWriteRef, "knowledge", async () => {
      setBusy(true); setError(""); setNotice(""); setPracticeAction(""); setLibraryFeedback(null); setCollectionAsked(false);
      try {
        const result = await action();
        if (reload) await refresh();
        if (success) setNotice(t("knowledge.success"));
        return result;
      } catch (cause) {
        const practiceKey = uploadPracticeErrorKey(cause);
        if (onFailure) onFailure(cause, practiceKey);
        else if (practiceKey && documentAction) setPracticeAction(documentAction);
        else if (practiceKey) setNotice(t(practiceKey));
        else if (fileId) sayInRow(fileId, { error: true, cause });
        else setError(knowledgeFailureText(t, cause));
        return null;
      } finally { setBusy(false); }
    });
    return outcome ?? null;
  }

  const placementOptions = useMemo(() => [
    ...articles.filter((article) => !article.isSample && article.status !== "retired").map((article) => ({ kind: "kb_article", id: article.id, label: `${article.title} · v${article.version}` })),
    ...(snapshot?.files || []).map((file) => ({ kind: "knowledge_file", id: file.id, label: `${file.title} · ${knowledgeStatusLabel(t, file.reviewStatus)}` })),
  ], [articles, snapshot?.files, t]);

  const catalogFeedbackMessage = catalogFeedback && (
    <SpokenMessage as="div" urgent={catalogFeedback.error} className={catalogFeedback.error ? "knowledge-workspace__error" : "knowledge-workspace__notice"}>{catalogFeedback.text}</SpokenMessage>
  );

  // In the file's own row, or above the list with the file's name once the list
  // no longer has the file. The name is the one of the pressed row. A passed
  // check promises a download only where the row still offers one.
  function sayInRow(fileId, feedback) {
    const fileName = snapshot?.files?.find((file) => file.id === fileId)?.fileName ?? "";
    setLibraryFeedback({ fileId, fileName, ...feedback });
  }
  const libraryFeedbackMessage = ({ named = false, offered = false }) => {
    if (!libraryFeedback) return null;
    const { fileName, cause, error: failed, checking } = libraryFeedback;
    const key = libraryFeedback.key === "knowledge.catalogRecheckReady" && !offered ? "knowledge.checkedNotOffered" : libraryFeedback.key;
    const text = `${named && fileName ? `${fileName}: ` : ""}${key ? t(key) : knowledgeFailureText(t, cause)}`;
    return checking
      ? <p className="case-files__checking" role="status">{text}</p>
      : <SpokenMessage as="div" urgent={failed} className={failed ? "knowledge-workspace__error" : "knowledge-workspace__notice"}>{text}</SpokenMessage>;
  };

  if (!client) return <section className="knowledge-workspace" aria-label={t("knowledge.title")}><p className="knowledge-workspace__empty">{t("knowledge.unavailable")}</p></section>;
  if (!snapshot && catalogFeedback?.verifyIdentity) return <section className="knowledge-workspace" aria-label={t("knowledge.title")}>{catalogFeedbackMessage}</section>;
  if (!snapshot && !error) return <section className="knowledge-workspace" aria-label={t("knowledge.title")}><p role="status" className="knowledge-workspace__empty">{t("knowledge.loading")}</p></section>;
  // REQ-UG-ROLE-WORKSPACE-REFUSALS-20261030: a refused staff read is
  // a role question, not an outage. Say so in the page's language and offer no
  // "Try again", which could not change the role.
  if (!snapshot && /not authorized|42501/iu.test(String(error))) return <section className="knowledge-workspace" aria-label={t("knowledge.title")}><p role="status" className="knowledge-workspace__empty">{t("knowledge.unauthorized")}</p></section>;
  if (!snapshot) return <section className="knowledge-workspace" aria-label={t("knowledge.title")}><p role="alert" className="knowledge-workspace__error">{error}</p><button type="button" className="hub2-btn hub2-btn--primary" onClick={refresh}>{t("knowledge.retry")}</button></section>;

  const libraryFiles = [];
  const reviewedExpiredUploads = [];
  for (const file of canStaff ? snapshot.files : []) {
    const expiry = uploadExpiryStatus(file.uploadExpiresAt, file.uploadTimeZone, lang);
    if (expiry?.expired && (file.reviewStatus === "rejected" || file.reviewStatus === "quarantined")) {
      reviewedExpiredUploads.push(file);
    } else {
      libraryFiles.push({ file, expiry });
    }
  }

  // The signed URL this replaces was one decision honoured for its whole
  // lifetime, which a later quarantine could not revoke. An authenticated read
  // re-evaluates the restrictive policy on every request; the `download:`
  // disposition went with it, so the file name rides on an <a download>.
  async function openStoredFile(fileId, mode) {
    if (mode === "steward") setStaleFileId("");
    const requestId = workspaceRequestRef.current;
    const result = await run(async () => {
      if (mode === "catalog") setCatalogFeedback(null);
      try {
        const stored = await knowledgeFileBlob(client, fileId, mode);
        refusedFilesRef.current.delete(fileId);
        return stored;
      } catch (cause) {
        // A file recorded as an outside link is not stored here and can never
        // be served (it carries no scan verdict); it is not a stale verdict, so
        // it must not offer the safety re-check.
        if (cause?.details === "knowledge_file_external_unsupported") {
          throw keyedFailure(t, "knowledge.fileExternalUnsupported", cause);
        }
        // A 4xx for an authorized reader is the quarantine policy saying the
        // clean verdict aged out. `download_*` now refuses upstream of Storage
        // for the same reason, so the RPC's own refusal is the same condition
        // reaching us one step earlier. One re-check is the fix for both, and
        // in the Steward file library the press on Download asks for it: a
        // check lasts a day, so an older file would otherwise need three
        // presses. The bytes are read again only after the server
        // called this file clean.
        if (cause?.staleVerdict || isInspectionRefusal(cause) || (mode === "catalog" && cause?.code === "P0002")) {
          if (mode === "catalog") {
            if (requestId !== workspaceRequestRef.current) return null;
            const next = await refresh();
            if (next && !next.catalog.some((file) => file.id === fileId && file.needsRecheck)) {
              setCatalogFeedback({ fileId, error: true, text: t("knowledge.catalogDownloadUnavailable") });
            }
            return null;
          }
          if (refusedFilesRef.current.has(fileId)) {
            setStaleFileId(fileId);
            throw keyedFailure(t, "knowledge.lastCheckRefused", cause);
          }
          // The list was read again before the check began: say what the file
          // needs instead of starting a check the page may no longer be about.
          if (requestId !== workspaceRequestRef.current) {
            setStaleFileId(fileId);
            throw keyedFailure(t, "knowledge.staleFile", cause);
          }
          sayInRow(fileId, { key: "knowledge.checking", checking: true });
          await checkLibraryFile(fileId);
          // Read again during the check: nothing downloads by itself any more,
          // but the file is ready and the row says so.
          if (requestId !== workspaceRequestRef.current) {
            sayInRow(fileId, { key: "knowledge.catalogRecheckReady" });
            return null;
          }
          try {
            const checked = await knowledgeFileBlob(client, fileId, mode);
            if (requestId === workspaceRequestRef.current) setLibraryFeedback(null);
            else sayInRow(fileId, { key: "knowledge.catalogRecheckReady" });
            return checked;
          } catch (again) {
            if (!again?.staleVerdict && !isInspectionRefusal(again)) throw again;
            setStaleFileId(fileId);
            throw keyedFailure(t, "knowledge.staleFile", again);
          }
        }
        throw cause;
      }
    }, { reload: false, success: false, fileId: mode === "steward" ? fileId : "" });
    if (!result?.blob || requestId !== workspaceRequestRef.current) return;
    // withObjectUrl defers the revoke: the browser has not necessarily started
    // the download when this returns.
    withObjectUrl(result.blob, (url) => {
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = result.fileName;
      anchor.click();
    });
  }

  // One safety check of a Steward library file, or the reason in words with
  // the Re-check button under it.
  async function checkLibraryFile(fileId) {
    try {
      const checked = await recheckKnowledgeFile(client, fileId);
      refusedFilesRef.current.delete(fileId);
      return checked;
    } catch (cause) {
      if (cause?.code === "rejected") refusedFilesRef.current.add(fileId);
      // A newer check without an answer: the old refusal is no longer the last
      // result. A used-up number or a needed sign-in started no check.
      else if (cause?.code === "unavailable" || cause?.code === "busy") refusedFilesRef.current.delete(fileId);
      const key = {
        expired: "privateUpload.expired",
        rejected: "knowledge.catalogRecheckRejected",
        "rate-limited": "uploads.rateLimited",
        "reauth-required": "knowledge.catalogRecheckReauth",
      }[cause?.refusalCode === "step-up-required" ? "reauth-required" : cause?.code];
      setStaleFileId(fileId);
      throw keyedFailure(t, key ?? "knowledge.recheckFailed", cause);
    }
  }

  async function recheckStoredFile(fileId) {
    const done = await run(() => checkLibraryFile(fileId), { reload: false, success: false, fileId });
    if (!done) return;
    setStaleFileId("");
    sayInRow(fileId, { key: "knowledge.catalogRecheckReady" });
  }

  function recheckCatalogFile(fileId) {
    return run(async () => {
      const requestId = workspaceRequestRef.current;
      setCatalogCheckingId(fileId);
      setCatalogFeedback(null);
      try {
        await recheckKnowledgeFile(client, fileId);
        if (requestId !== workspaceRequestRef.current) return;
        const next = await refresh();
        if (next) {
          const current = next.catalog.some((file) => file.id === fileId && !file.needsRecheck);
          if (current) setStaleFileId((staleId) => staleId === fileId ? "" : staleId);
          setCatalogFeedback({
            fileId,
            error: !current,
            text: t(current ? "knowledge.catalogRecheckReady" : "knowledge.catalogDownloadUnavailable"),
          });
        }
      } catch (cause) {
        if (requestId !== workspaceRequestRef.current) return;
        const reauth = cause?.code === "reauth-required";
        if (reauth || cause?.refusalCode === "step-up-required") {
          setCatalogFeedback({ fileId, error: true, verifyIdentity: true, text: t("knowledge.catalogRecheckReauth") });
          if (reauth) await refresh();
          return;
        }
        const rejected = cause?.code === "rejected";
        const fileRefused = cause?.refusalCode === "not-authorized";
        let message = "knowledge.catalogRecheckFailed";
        if (rejected || fileRefused) {
          // An inspection's not-authorized response can come from an expired
          // session. A successful catalog read decides whether to keep the row.
          if (rejected) setCatalogRefusals((ids) => [...ids, fileId]);
          const next = await refresh();
          if (!next) return;
          if (rejected) message = "knowledge.catalogRecheckRejected";
          else if (!next.catalog.some((file) => file.id === fileId)) message = "knowledge.catalogDownloadUnavailable";
        }
        setCatalogFeedback({ fileId, error: true, text: t(message) });
      } finally {
        setCatalogCheckingId("");
      }
    }, { reload: false, success: false });
  }

  // Approve and publish used to be gated client-side on `scanStatus === "clean"`.
  // After the workflow-gate migration nothing writes 'clean' to that column any
  // more — it is a lifecycle marker, not a malware verdict (invariant 7) — so
  // that condition would hide both buttons forever. 20260906022000 dropped the
  // field from the payload entirely so it cannot be reached for again. The
  // lifecycle fields that remain are reviewStatus and indexStatus. The ledger
  // verdict is not
  // carried in this snapshot, so `review_steward_library_file` and
  // `publish_steward_file_to_catalog` are the authority; their refusal is routed
  // to the same one-tap re-check a stale download already offers.
  function isInspectionRefusal(cause) {
    const message = String(cause?.message || "");
    return message.includes("file inspection required")
      || message.includes("only approved clean files can be published");
  }

  function gatedLibraryAction(fileId, action) {
    setStaleFileId("");
    return run(async () => {
      try {
        return await action();
      } catch (cause) {
        if (cause?.cause?.hint === "private-upload-expired") throw new Error(t("privateUpload.expired"), { cause });
        if (isInspectionRefusal(cause)) {
          setStaleFileId(fileId);
          throw new Error(t("knowledge.needsCheck"), { cause });
        }
        throw cause;
      }
    });
  }

  // Approving asks whether Stewards may read the file. A database that
  // does not know the choice yet leaves stewardAudience out; approval is then the
  // single press it was.
  function approveLibraryFile(file, audience = "none") {
    return gatedLibraryAction(file.id, async () => {
      const approved = await reviewStewardLibraryFile(client, file.id, "approved");
      // Somebody else may have approved and shared the file meanwhile. What
      // this person chose counts, also when they chose nobody.
      if (audience === (approved?.stewardAudience ?? "none")) return approved;
      try {
        return await setStewardFileAudience(client, file.id, audience);
      } catch (cause) {
        await refresh();
        throw new Error(t(audience === "none" ? "knowledge.shared.approvedStillShared" : "knowledge.shared.approvedNotShared"), { cause });
      }
    });
  }

  const chapterNameOf = (file) => (snapshot.chapters || []).find((chapter) => chapter.id === file.chapterId)?.name;

  function startApproval(file) {
    if (file.stewardAudience !== undefined) setAccessStep({ file, approving: true });
    else void approveLibraryFile(file);
  }

  async function confirmAccessStep(audience) {
    const { file, approving } = accessStep;
    if (approving) await approveLibraryFile(file, audience);
    else await gatedLibraryAction(file.id, () => setStewardFileAudience(client, file.id, audience));
    setAccessStep(null);
  }

  function publishLibraryFile(file) {
    return gatedLibraryAction(file.id, () => publishStewardLibraryFile(client, file.id, file.category));
  }

  // Archiving a collection, removing a link or adding one back changes the
  // archive; an open archive view reads it again afterwards.
  async function archiveWrite(action) {
    const result = await run(action);
    if (result) setCollectionArchiveRevision((count) => count + 1);
    return result;
  }

  async function createCollection(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const values = Object.fromEntries(new FormData(form));
    const result = await collectionForm.send(() => run(() => saveKnowledgeCollection(client, {
      ...values,
      chapterId: collectionChapterId,
    })), Boolean);
    if (result) form.reset();
  }

  async function addPlacement(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const values = Object.fromEntries(new FormData(form));
    const [itemKind, itemId] = String(values.item || "").split(":");
    if (!itemKind || !itemId) return;
    // Adding a removed article or file again restores its kept link, so an
    // open archive view reads the archive again too.
    const result = await archiveWrite(() => setKnowledgeCollectionItem(client, {
      collectionId: values.collectionId,
      itemKind,
      itemId,
      include: true,
      chapterId: collectionChapterId,
    }));
    if (result) form.reset();
  }

  async function uploadLibrary(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const values = Object.fromEntries(new FormData(form));
    const picker = form.elements.file;
    const file = picker.files?.[0];
    if (!file) return;
    const discardFile = () => {
      // A late practice refusal belongs to the submitted file, even if a
      // visitor has already picked a different one.
      if (picker.files?.[0] !== file) return false;
      picker.value = "";
      return true;
    };
    setUploadPhase("");
    setUploadSizeRefused(false);
    const result = await uploadForm.send(() => run(async () => {
      try {
        return await uploadStewardLibraryFile(client, file, values, { onPhase: setUploadPhase });
      } catch (cause) {
        // The inspection's own refusals get their own sentences: a rejection is
        // permanent and offers no retry, a quota refusal names the ceiling.
        if (cause?.code === "rejected") throw new Error(t("knowledge.rejected"), { cause });
        if (cause?.code === "expired" || cause?.cause?.hint === "private-upload-expired") {
          throw new Error(t("privateUpload.expired"), { cause });
        }
        if (cause?.code === "rate-limited") throw new Error(t("knowledge.rateLimited"), { cause });
        if (cause?.code === "unsupported-format") throw new Error(t("knowledge.unsupportedFormat"), { cause });
        if (cause?.name === "PrivateFileError") throw new Error(t("knowledge.pendingCheck"), { cause });
        throw cause;
      } finally {
        setUploadPhase("");
      }
    }, {
      success: false,
      documentAction: "library",
      onPractice: discardFile,
      onFailure(cause, practiceKey) {
        const sizeRefused = cause?.code === "steward-library-file-size"
          || (cause?.code === "22023" && cause.message === "file size is outside the allowed range");
        if (!form.isConnected) {
          onNotice?.(t(practiceKey || (sizeRefused ? "knowledge.fileSizeRefused" : "knowledge.failed"), sizeValues));
        } else if (practiceKey) {
          if (discardFile()) setPracticeAction("library");
        } else if (sizeRefused) {
          setUploadSizeRefused(true);
        } else {
          setError(cause?.message || t("knowledge.failed"));
        }
      },
    }), Boolean);
    if (result) {
      form.reset();
      setUploadCategory("general");
      if (result.ingestionError) setError(knowledgeFailureText(t, { message: result.ingestionError }));
      else setNotice(t("knowledge.success"));
    }
  }

  async function loadReviewChapter(chapterId) {
    const requestId = reviewRequestRef.current + 1;
    reviewRequestRef.current = requestId;
    if (!chapterId) {
      setReviewLoading(false);
      return;
    }
    setReviewLoading(true);
    setError("");
    setNotice("");
    try {
      const result = await listKnowledgeReviewArticles(client, chapterId);
      if (reviewRequestRef.current === requestId) setReviewArticles(result);
    } catch (cause) {
      if (reviewRequestRef.current === requestId) setError(cause?.message || t("knowledge.failed"));
    } finally {
      if (reviewRequestRef.current === requestId) setReviewLoading(false);
    }
  }

  function resetHistory(articleId = "") {
    historyRequestRef.current += 1;
    setRevisionArticleId(articleId);
    setRevisions([]);
  }

  async function selectReviewChapter(event) {
    const chapterId = event.target.value;
    if (controlledReviewChapterId === null) setLocalReviewChapterId(chapterId);
    onReviewChapterChange?.(chapterId);
    setReviewArticles([]);
    resetHistory();
    await loadReviewChapter(chapterId);
  }

  function reloadReviewChapter() {
    if (!reviewChapterId) return null;
    setReviewArticles([]);
    resetHistory();
    return loadReviewChapter(reviewChapterId);
  }

  async function refreshIngestedKnowledge() {
    const updates = [];
    const reload = reloadReviewChapter();
    if (reload) updates.push(reload);
    if (onKnowledgeChanged) updates.push(onKnowledgeChanged());
    await Promise.all(updates);
  }

  // A retry is two writes, not one. `retry_knowledge_ingest_source` is the
  // audited, idempotent record of the operator's intent, but its body only
  // resets the source to `unset_embedding`, clears `last_error` and marks the
  // file unset; nothing is re-chunked or re-embedded by it. The HTTP ingest
  // route is what actually re-ingests, so the control runs the RPC and then
  // the route, in that order, or "Retry" would only mean "forget the failure".
  async function retrySource(sourceId) {
    const outcome = await run(async () => {
      // The pre-flight read is also the decision: a source the database
      // already calls healthy is left alone rather than knocked back to unset
      // and re-embedded for nothing. `healthy` is the only settled-good value
      // in the column's domain (healthy, partial, failed, unset_embedding).
      const current = await getKnowledgeIngestSource(client, sourceId);
      if (current?.health === "healthy") return { skipped: true, source: current };
      const retried = await retryKnowledgeIngestSource(client, sourceId);
      try {
        await retryKnowledgeSource(client, sourceId);
      } catch (cause) {
        // The reset is already durable even though the re-ingest failed, so
        // the health list has to be reloaded before the refusal is announced;
        // otherwise the row keeps showing the state the RPC just replaced.
        await refresh();
        await refreshIngestedKnowledge();
        throw cause;
      }
      await refreshIngestedKnowledge();
      return { skipped: false, source: retried };
    }, { success: false, documentAction: `ingest:${sourceId}` });
    if (!outcome) return null;
    setNotice(outcome.skipped ? t("knowledge.retrySkipped") : t("knowledge.success"));
    return outcome.source;
  }

  // A decision settles exactly one loaded row and changes nothing else in the
  // workspace snapshot, so it drops that row from the loaded list instead of
  // reloading. A full reload would reset the reader to page one of the
  // needs-review section, which is the position a reviewer three pages deep has
  // just spent the whole session building.
  function settleLoadedConversion(conversionId) {
    setConversions((rows) => rows.filter((row) => row.id !== conversionId));
  }

  async function approveConversion(conversion) {
    const result = await run(
      () => reviewKnowledgeConversion(client, conversion.organizationId, conversion.id),
      { reload: false, success: false },
    );
    if (result) {
      settleLoadedConversion(conversion.id);
      setNotice(t("knowledge.conversionApproved"));
    }
    return result;
  }

  async function loadMoreConversions() {
    if (!client || !organizationId || !conversionNext) return;
    const page = await run(
      () => listKnowledgeConversions(client, organizationId, conversionNext),
      { reload: false, success: false },
    );
    if (!page) return;
    // Merge by id. A row loaded while it was awaiting review can be settled by
    // another reviewer before this reader crosses into the settled section, and
    // appending blindly would then render it twice under a duplicate React key.
    setConversions((rows) => {
      const seen = new Set(rows.map((row) => row.id));
      return [...rows, ...page.conversions.filter((row) => !seen.has(row.id))];
    });
    setConversionNext(nextConversionRequest(page));
  }

  async function rejectConversion(conversion, reason) {
    const result = await run(
      () => rejectKnowledgeConversion(client, conversion.organizationId, conversion.id, reason),
      { reload: false, success: false },
    );
    if (result) {
      settleLoadedConversion(conversion.id);
      setNotice(t("knowledge.conversionDenied"));
    }
    return result || false;
  }

  async function loadRevisions() {
    if (!reviewChapterId || !pickedArticle) return;
    const requestId = historyRequestRef.current + 1;
    historyRequestRef.current = requestId;
    const result = await run(() => listKnowledgeRevisions(client, revisionArticleId, reviewChapterId), { reload: false, success: false });
    if (result && historyRequestRef.current === requestId) setRevisions(result);
  }

  async function restore(revision, publish) {
    if (showArticleArchive && (publish || !visibleRevisions.includes(revision))) return;
    const retirement = revision.importCandidate && revision.status === "retired";
    const confirmation = retirement
      ? (publish ? t("knowledge.retireArticleConfirm") : t("knowledge.keepArticleConfirm"))
      : t("knowledge.restoreConfirm");
    if (!window.confirm(confirmation)) return;
    // A reset while the restore runs (a Library write, another chapter or
    // article) makes this selection stale: its follow-up history read is skipped.
    const historyGeneration = historyRequestRef.current;
    const result = await run(async () => {
      const restored = await restoreKnowledgeRevision(
        client, revisionArticleId, revision.id, publish, reviewChapterId,
      );
      if (showArticleArchive && (restored?.id !== revisionArticleId || restored?.status !== "draft")) {
        throw new Error(t("knowledge.articleRestoreUnconfirmed"));
      }
      // The adjacent editor reads its canonical article from App data, not
      // this workspace snapshot. Refresh that owner before another edit can
      // be based on the pre-restore body, status, or version.
      if (onKnowledgeChanged) await onKnowledgeChanged();
      return restored;
    });
    if (!result) return;
    if (showArticleArchive) {
      resetHistory();
      await loadReviewChapter(reviewChapterId);
      setNotice(t("knowledge.articleRestoredAsDraft"));
    } else if (historyRequestRef.current === historyGeneration) await loadRevisions();
  }

  function driveTarget(key = driveTargetKey) {
    const [kind, ...rest] = String(key || "").split(":");
    const id = rest.join(":");
    if (!driveFiling.enabled || !id) return null;
    const list = kind === "case" ? driveFiling.cases : kind === "meeting" ? driveFiling.meetings : [];
    return list.some((item) => String(item.id) === id) ? { kind, id } : null;
  }

  async function refreshDrive(key = driveTargetKey) {
    const result = await run(() => listConnectedDriveFiles(client, driveTarget(key)), { reload: false, success: false });
    if (result) setDriveFiles(result);
  }

  async function chooseDriveFolder(event) {
    const key = event.target.value;
    setDriveTargetKey(key);
    setDriveFiles([]);
    await refreshDrive(key);
  }

  async function uploadDrive(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const file = form.elements.file.files?.[0];
    if (!file) return;
    const result = await run(() => uploadConnectedDriveFile(client, file, driveTarget()), { reload: false, documentAction: "drive" });
    if (result) { form.reset(); await refreshDrive(); }
  }

  const catalogFiles = snapshot.catalog.filter((file) => !file.needsRecheck || !catalogRefusals.includes(file.id));
  // The officer library's collections
  // grew the page to 17,000-27,000 px, each collection printing every item.
  // Past COLLECTION_FOLD_FROM collections the list gets a search, and each
  // collection's items open from their own toggle.
  const foldCollections = snapshot.collections.length > COLLECTION_FOLD_FROM;
  const collectionNeedle = collectionQuery.trim().toLocaleLowerCase();
  const shownCollections = foldCollections && collectionNeedle
    ? snapshot.collections.filter((collection) => [collection.title, collection.description, ...visibleCollectionItems(collection).map((item) => item.title)]
      .some((text) => String(text || "").toLocaleLowerCase().includes(collectionNeedle)))
    : snapshot.collections;

  // The step stands outside the workspace section, whose own label and field
  // styles would otherwise reach into the dialog.
  return <>
    {accessStep && <StewardFileAccessDialog file={accessStep.file} approving={accessStep.approving} busy={working}
      chapterName={chapterNameOf(accessStep.file)}
      onConfirm={(audience) => { void confirmAccessStep(audience); }} onClose={() => setAccessStep(null)} />}
    <section className="knowledge-workspace" aria-labelledby="knowledge-workspace-title">
    <header className="knowledge-workspace__title">
      <div><h2 id="knowledge-workspace-title">{t("knowledge.title")}</h2><p>{t("knowledge.sub")}</p></div>
      {working && <span role="status">{t("knowledge.working")}</span>}
    </header>
    {notice && <SpokenMessage className="knowledge-workspace__notice">{notice}</SpokenMessage>}
    {error && <p className="knowledge-workspace__error" role="alert">{error}</p>}

    <div className="knowledge-workspace__grid">
      <Card title={t("knowledge.collections")} sub={t("knowledge.collectionsSub")} icon={FolderPlus}>
        {canStaff && <div className="knowledge-workspace__actions">
          <BusyButton type="button" className="hub2-btn hub2-btn--ghost" pending={working} aria-pressed={showCollectionArchive}
            onClick={() => setShowCollectionArchive(!showCollectionArchive)}>
            {t("knowledge.archive.title")}
          </BusyButton>
        </div>}
        {canStaff && showCollectionArchive && <KnowledgeCollectionArchive client={client} chapterId={collectionChapterId}
          revision={collectionArchiveRevision} working={working} run={run} />}
        {shownCollectionsError && <p className="knowledge-workspace__error" role="alert">{t("knowledge.collectionsReloadFailed")} {shownCollectionsError} <button type="button" className="hub2-btn hub2-btn--ghost" onClick={() => { void refreshCollections(); }}>{t("knowledge.retry")}</button></p>}
        {foldCollections && <div className="knowledge-library-search">
          <label htmlFor={collectionSearchId}>{t("knowledge.collectionSearch")}</label>
          <input id={collectionSearchId} type="search" value={collectionQuery} onChange={(event) => { setCollectionAsked(true); setCollectionQuery(event.target.value); }} />
          {/* Speaks while searching: beside "Saved." Orca may say only one of the two. */}
          <p aria-live={collectionAsked ? "polite" : undefined} aria-atomic={collectionAsked ? "true" : undefined}>{t("knowledge.collectionsShowing", { shown: shownCollections.length, total: snapshot.collections.length })}</p>
        </div>}
        {foldCollections && shownCollections.length === 0 && <Empty>{t("knowledge.collectionsNoMatch")}</Empty>}
        {snapshot.collections.length ? <div className="knowledge-workspace__list">{shownCollections.map((collection) => {
          const canManage = canStaff && (collection.chapterId || canHealth);
          const visibilityLabel = collection.visibility === "organization" ? t("knowledge.members")
            : collection.visibility === "staff" ? t("knowledge.staff") : undefined;
          return <section className="knowledge-workspace__collection" key={collection.id}>
          <div className="knowledge-workspace__row"><strong>{collection.title}</strong><div className="knowledge-workspace__actions">{/* An unrecognized stored visibility shows no pill rather than its raw value. */}{visibilityLabel && <Status>{visibilityLabel}</Status>}{canManage && <BusyButton type="button" className="hub2-btn hub2-btn--ghost hub2-btn--destructive" pending={working} onClick={() => window.confirm(t("knowledge.archiveCollectionConfirm")) && archiveWrite(() => deleteKnowledgeCollection(client, collection.id, collectionChapterId))}>{t("knowledge.archiveCollection")}</BusyButton>}</div></div>
          {collection.description && <p>{collection.description}</p>}
          {foldCollections && visibleCollectionItems(collection).length > 0 && <button type="button" className="hub2-btn hub2-btn--ghost knowledge-library-fold" aria-expanded={openCollections.has(collection.id)} aria-controls={`knowledge-collection-items-${collection.id}`}
            aria-label={t(openCollections.has(collection.id) ? "knowledge.collectionHideItemsNamed" : "knowledge.collectionShowItemsNamed", { title: collection.title, count: visibleCollectionItems(collection).length })}
            onClick={() => setOpenCollections((current) => { const next = new Set(current); if (next.has(collection.id)) next.delete(collection.id); else next.add(collection.id); return next; })}>
            {t(openCollections.has(collection.id) ? "knowledge.collectionHideItems" : "knowledge.collectionShowItems", { count: visibleCollectionItems(collection).length })}
          </button>}
          {foldCollections && visibleCollectionItems(collection).length > 0 && !openCollections.has(collection.id) ? null : visibleCollectionItems(collection).length ? <ul id={`knowledge-collection-items-${collection.id}`}>{visibleCollectionItems(collection).map((item) => <li key={item.id}><span>{item.title}</span><small>{collectionItemLabel(t, item)}</small>{canManage && <BusyButton type="button" className="hub2-btn hub2-btn--ghost hub2-btn--destructive" pending={working} onClick={() => archiveWrite(() => setKnowledgeCollectionItem(client, { collectionId: collection.id, itemKind: item.kind, itemId: item.itemId, include: false, chapterId: collectionChapterId }))}>{t("knowledge.remove")}</BusyButton>}</li>)}</ul> : <Empty>{t("knowledge.empty")}</Empty>}
        </section>;
        })}</div> : <Empty>{t("knowledge.empty")}</Empty>}
        {canStaff && <div className="knowledge-workspace__forms">
          <form ref={collectionForm.formRef} onSubmit={createCollection}>
            <h4>{t("knowledge.newCollection")}</h4>
            <label>{t("knowledge.collectionTitle")}<input name="title" maxLength="120" required /></label>
            <label>{t("knowledge.description")}<textarea name="description" maxLength="1000" /></label>
            <div className="knowledge-workspace__fields"><label>{t("knowledge.scope")}<select name="scope"><option value="chapter">{t("knowledge.chapter")}</option>{canHealth && <option value="organization">{t("knowledge.organization")}</option>}</select></label><label>{t("knowledge.visibility")}<select name="visibility"><option value="organization">{t("knowledge.members")}</option><option value="staff">{t("knowledge.staff")}</option></select></label></div>
            <BusyButton className="hub2-btn hub2-btn--primary" pending={working || collectionForm.saving}>{t("knowledge.saveCollection")}</BusyButton>
          </form>
          <form onSubmit={addPlacement}>
            <h4>{t("knowledge.placement")}</h4>
            {snapshot.collections.some((collection) => collection.chapterId || canHealth) ? <><label>{t("knowledge.pickCollection")}<select name="collectionId" required><option value="">{t("knowledge.pickCollection")}</option>{snapshot.collections.filter((collection) => collection.chapterId || canHealth).map((collection) => <option value={collection.id} key={collection.id}>{collection.title}</option>)}</select></label><label>{t("knowledge.pickItem")}<select name="item" required><option value="">{t("knowledge.pickItem")}</option>{placementOptions.map((item) => <option value={`${item.kind}:${item.id}`} key={`${item.kind}:${item.id}`}>{item.label}</option>)}</select></label><BusyButton className="hub2-btn hub2-btn--primary" pending={working}>{t("knowledge.add")}</BusyButton></> : <p>{t("knowledge.noCollections")}</p>}
          </form>
        </div>}
      </Card>

      <Card title={t("knowledge.catalog")} sub={t("knowledge.catalogSub")} icon={Download}>
        {!catalogFiles.some((file) => file.id === catalogFeedback?.fileId) && catalogFeedbackMessage}
        {catalogFiles.length ? <ul className="knowledge-workspace__resource-list">
          {catalogFiles.map((file) => {
            const checking = catalogCheckingId === file.id;
            const action = checking ? "knowledge.rechecking" : "knowledge.recheck";
            return <li key={file.id}>
              <div>
                <strong>{file.title}</strong><small>{fileCategoryLabel(t, file.category)} · {file.fileName}</small><p>{file.summary}</p>
                {file.needsRecheck && <p>{t("knowledge.staleFile")}</p>}
                {checking && <p className="case-files__checking" role="status">{t("knowledge.rechecking")}</p>}
                {catalogFeedback?.fileId === file.id && catalogFeedbackMessage}
              </div>
              {file.needsRecheck
                ? <BusyButton type="button" className="hub2-btn hub2-btn--ghost" pending={working} aria-label={`${t(action)}: ${file.fileName}`} onClick={() => recheckCatalogFile(file.id)}>{t(action)}</BusyButton>
                : <BusyButton type="button" className="hub2-btn hub2-btn--ghost" pending={working} aria-label={`${t("knowledge.download")}: ${file.fileName}`} onClick={() => openStoredFile(file.id, "catalog")}><Download size={15} />{t("knowledge.download")}</BusyButton>}
            </li>;
          })}
        </ul> : <Empty>{t("knowledge.empty")}</Empty>}
      </Card>

      {canReadStewardFiles && !canStaff && <StewardSharedFiles client={client} />}

      {canStaff && <Card title={t("knowledge.steward")} sub={t("knowledge.stewardSub")} icon={FileUp}>
        <form ref={uploadForm.formRef} className="knowledge-workspace__upload" onSubmit={uploadLibrary}>
          <label>{t("knowledge.file")}<input name="file" type="file" required
            aria-describedby={uploadSizeRefused ? `${uploadHintId} ${uploadErrorId}` : uploadHintId}
            aria-invalid={uploadSizeRefused}
            onChange={() => {
              setUploadSizeRefused(false);
              setPracticeAction((current) => current === "library" ? "" : current);
            }}
          /></label>
          <p id={uploadHintId} className="knowledge-workspace__hint">{t("knowledge.fileSizeHint", sizeValues)}</p>
          {uploadSizeRefused && <p id={uploadErrorId} className="knowledge-workspace__error" role="alert">{t("knowledge.fileSizeRefused", sizeValues)}</p>}
          <label>{t("knowledge.titleField")}<input name="title" maxLength="200" /></label>
          <label>{t("knowledge.summary")}<textarea name="summary" maxLength="1000" /></label>
          <label>{t("knowledge.category")}<select name="category" value={uploadCategory} onChange={(event) => setUploadCategory(event.target.value)}>{Array.from(UPLOAD_CATEGORY_KEYS, ([category, key]) => <option key={category} value={category}>{t(key)}</option>)}</select></label>
          <BusyButton className="hub2-btn hub2-btn--primary" pending={working || uploadForm.saving}><FileUp size={15} />{t("knowledge.upload")}</BusyButton>
          {practiceAction === "library" && <SpokenMessage className="knowledge-workspace__notice">{t(UPLOAD_PRACTICE_NOTICE_KEY)}</SpokenMessage>}
          {uploadPhase === "checking" && <p className="case-files__checking" role="status" aria-live="polite">{t("knowledge.checking")}</p>}
        </form>
        {libraryFiles.length > 0 && <p className="knowledge-workspace__hint">{t("knowledge.checkLimitHint", { hour: PRIVATE_FILE_CHECKS_PER_HOUR, day: PRIVATE_FILE_CHECKS_PER_DAY })}</p>}
        {!libraryFiles.some(({ file }) => file.id === libraryFeedback?.fileId) && libraryFeedbackMessage({ named: true })}
        {libraryFiles.length ? (
          <ul className="knowledge-workspace__resource-list">
            {libraryFiles.map(({ file, expiry }) => {
              return (
                <li key={file.id}>
                  <div>
                    <strong>{file.title}</strong>
                    <small>{file.fileName} · {expiry?.expired ? t("privateUpload.expired") : `${knowledgeStatusLabel(t, file.reviewStatus)} · ${fileIndexStatusLabel(t, file.indexStatus)}`}</small>
                    {expiry && !expiry.expired && <small role="status">{t("privateUpload.expires", { time: expiry.deadline })}</small>}
                    {file.stewardAudience && <small>{t("knowledge.shared.with", { who: file.stewardAudience === "organization"
                      ? t("knowledge.shared.audienceUnion")
                      : t("knowledge.shared.audienceChapter", { chapter: chapterNameOf(file) || t("knowledge.shared.itsChapter") }) })}</small>}
                    {libraryFeedback?.fileId === file.id && libraryFeedbackMessage({ offered: !expiry?.expired })}
                  </div>
                  {/* One action column in one
                      order on every row. Publish, the one primary, leads across
                      the column; Download and Approve share the next line and
                      Reject and Quarantine the last, each in its own cell, so a
                      row without Approve leaves its cell empty instead of
                      moving the others. */}
                  <div className="knowledge-workspace__actions knowledge-workspace__actions--file">
                    {!expiry?.expired && file.reviewStatus === "approved" && !file.publishedToCatalog && <BusyButton type="button" className="knowledge-file-action--wide hub2-btn hub2-btn--primary" pending={working} aria-label={`${t("knowledge.publish")}: ${file.fileName}`} onClick={() => publishLibraryFile(file)}>{t("knowledge.publish")}</BusyButton>}
                    {!expiry?.expired && <>
                      <BusyButton type="button" className="knowledge-file-action--first hub2-btn hub2-btn--ghost" pending={working} aria-label={`${t("knowledge.download")}: ${file.fileName}`} onClick={() => openStoredFile(file.id, "steward")}>{t("knowledge.download")}</BusyButton>
                      {file.reviewStatus !== "approved" && <BusyButton type="button" className="knowledge-file-action--second hub2-btn hub2-btn--ghost" pending={working} aria-label={`${t("knowledge.approve")}: ${file.fileName}`} onClick={() => startApproval(file)}>{t("knowledge.approve")}</BusyButton>}
                      {file.reviewStatus === "approved" && !file.publishedToCatalog && file.stewardAudience !== undefined && <BusyButton type="button" className="knowledge-file-action--wide hub2-btn hub2-btn--ghost" pending={working}
                        aria-label={`${t(file.stewardAudience ? "knowledge.shared.stop" : "knowledge.shared.allow")}: ${file.fileName}`}
                        onClick={() => (file.stewardAudience ? run(() => setStewardFileAudience(client, file.id, "none")) : setAccessStep({ file, approving: false }))}>{t(file.stewardAudience ? "knowledge.shared.stop" : "knowledge.shared.allow")}</BusyButton>}
                      {staleFileId === file.id && <BusyButton type="button" className="knowledge-file-action--wide hub2-btn hub2-btn--ghost" pending={working} aria-label={`${working ? t("knowledge.rechecking") : t("knowledge.recheck")}: ${file.fileName}`} onClick={() => recheckStoredFile(file.id)}>{working ? t("knowledge.rechecking") : t("knowledge.recheck")}</BusyButton>}
                    </>}
                    <BusyButton type="button" className="knowledge-file-action--first hub2-btn hub2-btn--ghost" pending={working} aria-label={`${t("knowledge.reject")}: ${file.fileName}`} onClick={() => run(() => reviewStewardLibraryFile(client, file.id, "rejected"))}>{t("knowledge.reject")}</BusyButton>
                    <BusyButton type="button" className="knowledge-file-action--second hub2-btn hub2-btn--ghost" pending={working} aria-label={`${t("knowledge.quarantine")}: ${file.fileName}`} onClick={() => run(() => reviewStewardLibraryFile(client, file.id, "quarantined"))}>{t("knowledge.quarantine")}</BusyButton>
                  </div>
                </li>
              );
            })}
          </ul>
        ) : reviewedExpiredUploads.length === 0 ? <Empty>{t("knowledge.empty")}</Empty> : null}
        {reviewedExpiredUploads.length > 0 && (
          <details>
            <summary>{t("knowledge.reviewedExpiredUploads")}</summary>
            <ul className="knowledge-workspace__resource-list">
              {reviewedExpiredUploads.map((file) => (
                <li key={file.id}>
                  <div>
                    <strong>{file.title}</strong>
                    <small>{file.fileName} · {knowledgeStatusLabel(t, file.reviewStatus)}</small>
                    <small>{t("privateUpload.expired")}</small>
                  </div>
                </li>
              ))}
            </ul>
          </details>
        )}
      </Card>}

      {canStaff && (
        <KnowledgeConversionReviewCard
          conversions={conversions}
          working={working}
          reviewColumnsAvailable={reviewColumnsAvailable}
          hasMore={Boolean(conversionNext)}
          onApprove={approveConversion}
          onReject={rejectConversion}
          onLoadMore={loadMoreConversions}
          fileNames={Object.fromEntries([
            ...snapshot.sources.map((source) => [source.id, source.label]),
            ...(snapshot.files || []).map((file) => [file.id, file.fileName]),
          ])}
        />
      )}

      {canHealth && <Card title={t("knowledge.health")} sub={t("knowledge.healthSub")} icon={ShieldCheck}>
        <div className="knowledge-workspace__row"><strong>{t("knowledge.embedding")}</strong><Status tone={activationTone(snapshot.embedding.status)}>{t(activationStatusKey(snapshot.embedding.status))}</Status></div>
        {snapshot.sourceHealth && <SourceHealthCheck health={snapshot.sourceHealth} t={t} lang={lang} timeZone={organizationTimeZone} />}
        {snapshot.sources.length ? (
          <ul className="knowledge-workspace__resource-list">
            {snapshot.sources.map((source) => (
              <li key={source.id}>
                <div>
                  <strong>{source.label}</strong>
                  <small>
                    {t(source.chunkCount === 1 ? "knowledge.chunks.one" : "knowledge.chunks", { count: source.chunkCount })}
                    {" · "}
                    {t(source.embeddedCount === 1 ? "knowledge.embedded.one" : "knowledge.embedded", { count: source.embeddedCount })}
                  </small>
                  <small>{t("knowledge.sourceHealth", { status: sourceHealthLabel(t, source.health) })}</small>
                  {source.lastIngestAt ? (
                    <small>{t("knowledge.lastIngest", { when: formatGroupMoment(source.lastIngestAt, lang, organizationTimeZone) })}</small>
                  ) : null}
                  {source.lastError && <p className="knowledge-workspace__error">{source.lastError}</p>}
                  {practiceAction === `ingest:${source.id}` && <SpokenMessage className="knowledge-workspace__notice">{t(UPLOAD_PRACTICE_NOTICE_KEY)}</SpokenMessage>}
                </div>
                <div className="knowledge-workspace__actions">
                  <Status tone={SOURCE_HEALTH_TONES.get(source.health) ?? "neutral"}>{sourceHealthLabel(t, source.health)}</Status>
                  <BusyButton type="button" className="hub2-btn hub2-btn--ghost" pending={working} aria-label={`${t("knowledge.retrySource")}: ${source.label}`} onClick={() => retrySource(source.id)}>
                    <RefreshCw size={15} />{t("knowledge.retrySource")}
                  </BusyButton>
                  <BusyButton type="button" className="hub2-btn hub2-btn--ghost hub2-btn--destructive" pending={working} aria-label={`${t("knowledge.clear")}: ${source.label}`} onClick={() => window.confirm(t("knowledge.clearConfirm")) && run(() => clearKnowledgeSource(client, source.id))}>{t("knowledge.clear")}</BusyButton>
                </div>
              </li>
            ))}
          </ul>
        ) : <Empty>{t("knowledge.empty")}</Empty>}
      </Card>}

      {canStaff && <Card title={t("knowledge.revisions")} sub={t("knowledge.revisionsSub")} icon={History}>
        <div className="knowledge-workspace__actions">
          <BusyButton type="button" className="hub2-btn hub2-btn--ghost" pending={working} aria-pressed={showArticleArchive}
            onClick={() => { setShowArticleArchive(!showArticleArchive); resetHistory(); }}>
            {t("knowledge.archivedArticles")}
          </BusyButton>
        </div>
        {showArticleArchive && <p>{t("knowledge.archivedArticlesHelp")}</p>}
        <div className="knowledge-workspace__revision-picker">
          <label>{t("knowledge.reviewChapter")}<BusySelect value={reviewChapterId} pending={busy} onChange={selectReviewChapter}>
            <option value="">{t("knowledge.chooseContractChapter")}</option>
            {(snapshot.chapters || []).map((chapter) => <option key={chapter.id} value={chapter.id}>{chapter.name}</option>)}
          </BusySelect></label>
          <label>{t("knowledge.article")}<BusySelect value={revisionArticleId} disabled={!reviewChapterId} pending={working}
            onChange={(event) => resetHistory(event.target.value)}>
            <option value="">{t("knowledge.chooseArticle")}</option>
            {pickableArticles.map((article) => <option value={article.id} key={article.id}>
              {article.title} · v{article.version} · {knowledgeStatusLabel(t, article.status)}
            </option>)}
          </BusySelect></label>
          <BusyButton type="button" className="hub2-btn hub2-btn--primary" pending={working} disabled={!reviewChapterId || !pickedArticle}
            disabledReason={t("knowledge.chooseArticleForHistory")} onClick={loadRevisions}>{t("knowledge.loadHistory")}</BusyButton>
        </div>
        {visibleRevisions.length ? <ol className="knowledge-workspace__revisions">{visibleRevisions.map((revision) => {
          const retirement = revision.importCandidate && revision.status === "retired";
          return <li key={revision.id}><div><strong>{retirement ? t("knowledge.importedRetirement") : revision.importCandidate ? t("knowledge.importedUpdate") : `v${revision.version}`} · {revision.title}</strong><small>{knowledgeStatusLabel(t, revision.status)} · {historyClockKnown ? formatGroupMoment(revision.changedAt, lang, historyZone) : t("knowledge.historyTimePending")}</small><details className="knowledge-workspace__revision-content"><summary>{t("knowledge.reviewContent")}</summary><strong>{revision.articleRef}</strong><p>{revision.body}</p>{revision.keywords?.length > 0 && <small>{t("knowledge.keywords")}: {revision.keywords.join(", ")}</small>}</details></div><div className="knowledge-workspace__actions">{retirement ? <><BusyButton type="button" className="hub2-btn hub2-btn--ghost" pending={working} onClick={() => restore(revision, false)}>{t("knowledge.keepArticle")}</BusyButton><BusyButton type="button" className="hub2-btn hub2-btn--danger" pending={working} onClick={() => restore(revision, true)}>{t("knowledge.retireArticle")}</BusyButton></> : <><BusyButton type="button" className="hub2-btn hub2-btn--ghost" pending={working} onClick={() => restore(revision, false)}><RotateCcw size={15} />{t("knowledge.restoreDraft")}</BusyButton>{!showArticleArchive && ["draft", "published"].includes(revision.status) && <BusyButton type="button" className="hub2-btn hub2-btn--primary" pending={working} onClick={() => restore(revision, true)}>{t("knowledge.restorePublished")}</BusyButton>}</>}</div></li>;
        })}</ol> : <Empty>{t("knowledge.empty")}</Empty>}
      </Card>}

      {canStaff && <Card title={t("knowledge.drive")} sub={t("knowledge.driveSub")} icon={Cloud}>
        <div className="knowledge-workspace__row"><strong>{snapshot.drive.accountEmail || "Google Drive"}</strong><Status tone={activationTone(snapshot.drive.status)}>{t(activationStatusKey(snapshot.drive.status))}</Status></div>
        {!snapshot.drive.connected ? <>{canAdmin ? <BusyButton type="button" className="hub2-btn hub2-btn--primary" pending={working} onClick={() => run(() => beginGoogleDriveConnection(client), { reload: false, success: false })}>{t("knowledge.connect")}</BusyButton> : <p>{t("knowledge.noAdmin")}</p>}</> : <>
          {(canDriveOperate || canAdmin) && <div className="knowledge-workspace__actions">{canDriveOperate && <BusyButton type="button" className="hub2-btn hub2-btn--ghost" pending={working} onClick={() => refreshDrive()}>{t("knowledge.refreshFiles")}</BusyButton>}{canAdmin && <BusyButton type="button" className="hub2-btn hub2-btn--ghost hub2-btn--destructive" pending={working} onClick={() => window.confirm(t("knowledge.disconnectConfirm")) && run(() => disconnectGoogleDrive(client))}>{t("knowledge.disconnect")}</BusyButton>}</div>}
          {/* authorize_google_drive_operation accepts list/upload/download only
              for an organization_role_grants hat. A chapter-only steward is
              staff here, so the card stays, but offering controls that can only
              answer 42501 is the dishonest half. Say so instead. */}
          {canDriveOperate ? <>
            {driveFiling.enabled && <label className="knowledge-workspace__drive-folder">{t("knowledge.driveFolder")}
              <BusySelect value={driveTargetKey} pending={working} onChange={chooseDriveFolder}>
                <option value="">{t("knowledge.driveFolderResources")}</option>
                {driveFiling.cases.length > 0 && <optgroup label={t("knowledge.driveFolderCases")}>{driveFiling.cases.map((item) => <option key={`case:${item.id}`} value={`case:${item.id}`}>{item.folderName}</option>)}</optgroup>}
                {driveFiling.meetings.length > 0 && <optgroup label={t("knowledge.driveFolderMeetings")}>{driveFiling.meetings.map((item) => <option key={`meeting:${item.id}`} value={`meeting:${item.id}`}>{item.folderName}</option>)}</optgroup>}
              </BusySelect>
              <small>{t("knowledge.driveFolderHint")}</small>
            </label>}
            <form className="knowledge-workspace__drive-upload" onSubmit={uploadDrive}>
              <label>{t("knowledge.file")}<input type="file" name="file" required /></label>
              <BusyButton className="hub2-btn hub2-btn--primary" pending={working}>{t("knowledge.driveUpload")}</BusyButton>
              <small>{t("knowledge.driveLimit")}</small>
              {practiceAction === "drive" && <SpokenMessage className="knowledge-workspace__notice">{t(UPLOAD_PRACTICE_NOTICE_KEY)}</SpokenMessage>}
            </form>
            {driveFiles.length ? <ul className="knowledge-workspace__resource-list">{driveFiles.map((file) => <li key={file.id}><div><strong>{file.name}</strong><small>{file.mimeType} · {file.size || 0} bytes</small></div><BusyButton type="button" className="hub2-btn hub2-btn--ghost" pending={working} aria-label={`${t("knowledge.download")}: ${file.name}`} onClick={() => run(() => downloadConnectedDriveFile(client, file, driveTarget()), { reload: false, success: false })}>{t("knowledge.download")}</BusyButton></li>)}</ul> : <Empty>{t("knowledge.empty")}</Empty>}
          </> : <p>{t("knowledge.noDriveOperate")}</p>}
        </>}
      </Card>}
    </div>
  </section></>;
}
