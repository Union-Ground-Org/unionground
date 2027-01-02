import { useCallback, useEffect, useId, useRef, useState } from "react";
import { AnnouncementDrafts } from "../../components/AnnouncementDrafts.jsx";
import { preparedAnnouncementUsedText } from "../../components/preparedAnnouncementText.js";
import { formatGroupMoment } from "../../lib/i18n/zonedDates.js";
import { useViewerTimeZone } from "../../lib/groupTimeZones.js";
import { useKeptAgain, useKeptForm } from "../../lib/keptDrafts.jsx";
import { useLang } from "../../lib/LanguageContext.jsx";
import { NOTICE_AUDIENCE_UNAVAILABLE } from "../../lib/noticeAudience.js";
import { preparedAnnouncementUsed, refusedAsUsed } from "../../lib/preparedAnnouncement.js";
import { createNoticeDraft, noticeKeyReused } from "../../lib/noticePublishKey.js";
import { BusyButton } from "../../components/BusyControls.jsx";
import { ConfirmActionDialog } from "../../components/ConfirmActionDialog.jsx";
import { runBusyWrite } from "../../lib/busyWrite.js";
import { sharedDemoPracticeRefusalKey } from "../../lib/rpcErrorText.js";
import { DecisionGuideAttach } from "../decisionGuides/DecisionGuideAttach.jsx";
import SpokenMessage from "../../components/SpokenMessage.jsx";

// REQ-UG-OFFICER-NOTICES-WITH-READ-RECEIPTS-20261030: officers could
// not post a notice that members mark as read. Under the Announcements tab, a
// steward, admin or president posts a notice to their chapter or (with an
// organization role) the whole organization; members read it in the same tab,
// and the poster sees how many read it and who. Event drafts land here too.
// The server decides every permission; this card only offers what it allows.

export { NOTICE_COMPOSER_PATH, NOTICE_HATS } from "./noticeRoutes.js";

function NoticeReceipts({ api, notice, onCounts }) {
  const { t, lang } = useLang();
  const viewerZone = useViewerTimeZone();
  const [state, setState] = useState({ status: "closed", readers: [] });
  // Each opening is one request; closing or reopening makes an answer still
  // in flight stale, so it cannot reopen or overwrite the panel.
  const requestRef = useRef(0);
  async function toggle() {
    const request = requestRef.current + 1;
    requestRef.current = request;
    if (state.status !== "closed") {
      setState({ status: "closed", readers: [] });
      return;
    }
    setState({ status: "loading", readers: [] });
    try {
      const receipts = await api.receipts(notice.id);
      if (requestRef.current !== request) return;
      setState({ status: "ready", readers: receipts.readers });
      // The reader list is the freshest count; keep the line above it in step.
      onCounts(notice.id, receipts);
    } catch {
      if (requestRef.current === request) setState({ status: "failed", readers: [] });
    }
  }
  const listId = `notice-readers-${notice.id}`;
  return <div className="officer-notices__receipts">
    <button type="button" className="cwk-btn cwk-btn--ghost" aria-expanded={state.status !== "closed"} aria-controls={listId} onClick={() => void toggle()}>
      {t(state.status === "closed" ? "notices.showReaders" : "notices.hideReaders")}
    </button>
    {state.status !== "closed" && <div id={listId} role="status">
      {state.status === "loading" && <p className="cwk-empty">{t("notices.readersLoading")}</p>}
      {state.status === "failed" && <p className="cwk-empty">{t("notices.readersUnavailable")}</p>}
      {state.status === "ready" && state.readers.length === 0 && <p className="cwk-empty">{t("notices.readersEmpty")}</p>}
      {state.status === "ready" && state.readers.length > 0 && <ul role="list" className="officer-notices__readers">
        {state.readers.map((reader, index) => <li key={`${reader.readAt}:${index}`}>
          <strong>{reader.name || t("notices.readerUnnamed")}</strong>{" "}
          <span className="cwk-time">{formatGroupMoment(reader.readAt, lang, viewerZone) || t("operations.audit.timeUnavailable")}</span>
        </li>)}
      </ul>}
    </div>}
  </div>;
}

// The same audience as before, as the person would see it: same choice, same
// name and, for a group, the same place, chapter and kind.
function sameAudience(next, prior) {
  return next.value === prior.value && next.kind === prior.kind && next.chapterId === prior.chapterId && (next.name ?? "") === (prior.name ?? "")
    && (next.parentId ?? null) === (prior.parentId ?? null) && (next.groupChapterId ?? null) === (prior.groupChapterId ?? null)
    && (next.groupKind ?? null) === (prior.groupKind ?? null);
}

// The office lookup refused this
// session. 42501 and 403 also cover a missing chapter, a step-up and a PIN
// session, and 401 an expired sign-in, so this is not a confirmed loss: the
// unsent words are kept but hidden, and nothing can be posted until a later
// lookup for this same desk (person, hat and chapter) succeeds. Same refusal
// codes as the phones' isReadRefusal (apps/mobile/src/lib/readRefusal.ts).
const REFUSED_LOOKUP_CODES = new Set(["42501", "PGRST301", "PGRST302", "PGRST303", "not_authorized", "scope_changed", "source_unavailable", "source_removed"]);
function lookupRefusal(error) {
  if (error?.code !== NOTICE_AUDIENCE_UNAVAILABLE || error.officeLookup !== true || error.accessMissing === true) return false;
  const cause = error.cause ?? {};
  return REFUSED_LOOKUP_CODES.has(cause.code) || REFUSED_LOOKUP_CODES.has(cause.sqlState)
    || [401, 403].includes(error.status) || [401, 403].includes(cause.status);
}

// A server error code or 4xx HTTP status means the server answered and refused
// THIS try; with none, the notice may have been published before the reply was
// lost (matching apps/mobile/src/services/stewardDeskSections.ts).
function publishServerAnswered(error) {
  if (!error || typeof error !== "object") return false;
  if (error.serverAnswered === true) return true;
  const code = error.code ?? error.cause?.code;
  const status = error.status ?? error.cause?.status;
  return (typeof code === "string" && code !== "") || (typeof status === "number" && status >= 400 && status < 500);
}

const emptyAudiences = (status, generation) => ({ status, options: [], preselect: null, note: null, ambiguousGroups: 0, ambiguousNames: [], generation });

export function OfficerNoticeDesk({ api, draftName = "notice.desk", canPostOrganization = false, canPostGroups = canPostOrganization, chapterAudienceLabel = null, onNotice = () => {} }) {
  const { t, lang } = useLang();
  const viewerZone = useViewerTimeZone();
  // Only a Regional rep posts to groups and not to the whole organization. The
  // database calls such a notice "organization" and gives this role no reads.
  const regional = canPostGroups && !canPostOrganization;
  const deskRef = useRef(null);
  const composerRef = useRef(null);
  const pendingBodyId = useId();
  const [running, setBusy] = useState(false);
  const [publishFeedback, setPublishFeedback] = useState(null);
  // The reviewed decision guide sent with the next Post. Only an
  // api that sends guides (api.supportsGuides) offers it.
  const [guide, setGuide] = useState(null);
  const guideRef = useRef(null);
  guideRef.current = guide;
  // Bumped wherever the composition ends (posted, a saved draft loaded,
  // posting access ended): the attach panel remounts on it, so unattached
  // guide work kept for this composition never reaches the next.
  const [guideEpoch, setGuideEpoch] = useState(0);
  // Record 8435: a synchronous write lock, refused before React commits busy.
  const busyWriteRef = useRef(new Set());
  const [activeDraftId, setActiveDraftId] = useState(null);
  const [draftsRevision, setDraftsRevision] = useState(0);
  // The notice being written has one operation key from its first Post until
  // it is confirmed posted (#9220): a Post pressed again after a lost reply is
  // the same operation. Leaving the desk, another account, hat or chapter (a
  // new api) and loading an event draft each start a new notice.
  const noticeDraft = useRef(null);
  noticeDraft.current ??= createNoticeDraft();
  // A post whose answer was lost may have gone out: until it is confirmed or
  // explicitly discarded, a separate card replaces the editor and holds the
  // original title, message, recipient and retry key (D2 = 1A). A rebuilt api keeps it only for the same
  // signed-in person (api.actorId); anyone else starts a new notice.
  const pendingRef = useRef(null);
  // Edits typed while a delayed Post is in flight stay separate from the
  // original attempt so Retry original still sends only A, and B returns when
  // the confirmation card closes.
  const laterDraftRef = useRef(null);
  const [pending, setPending] = useState(null);
  const [showPendingBody, setShowPendingBody] = useState(false);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [pendingFeedback, setPendingFeedback] = useState(null);
  const [checkingSent, setCheckingSent] = useState(false);
  // A post whose answer was lost, shared with the words kept for this desk: it
  // may be found out only after the person went to another page.
  const attemptRef = useRef({ lost: null });
  const actorRef = useRef(api?.actorId);
  const broughtBack = useRef(false);
  useEffect(() => {
    // The words that just came back keep their key: their Post may be out.
    if (broughtBack.current) { broughtBack.current = false; actorRef.current = api?.actorId; return; }
    const sameSession = Boolean(pendingRef.current) && typeof api?.actorId === "string" && api.actorId === actorRef.current;
    actorRef.current = api?.actorId;
    if (sameSession) return;
    noticeDraft.current.cancel();
    pendingRef.current = null;
    laterDraftRef.current = null;
    setPending(null);
    setShowPendingBody(false);
    setConfirmDiscard(false);
    setPendingFeedback(null);
  }, [api]);
  useEffect(() => {
    if (pending || !laterDraftRef.current || !composerRef.current) return;
    const saved = laterDraftRef.current;
    laterDraftRef.current = null;
    composerRef.current.elements.title.value = saved.title;
    composerRef.current.elements.body.value = saved.body;
    composerRef.current.elements.locale.value = saved.locale;
  }, [pending]);
  const [audiences, setAudiences] = useState(() => emptyAudiences("loading", 0));
  const audienceGeneration = useRef(0);
  // The audience ticked for this draft, by the person or as the first load's
  // default. A later load (Reload, or a new permission or session read) ticks
  // it again only while it is offered exactly as before; otherwise nothing is
  // ticked and the person chooses again, so kept text never moves to another
  // audience by itself. choiceLostRef says why a choice is still owed.
  const selectionRef = useRef(null);
  const choiceLostRef = useRef(null);
  const [audienceChosen, setAudienceChosen] = useState(false);
  const [lookupRefused, setLookupRefused] = useState(false);
  // Posting access definitively ended (the office lookup confirms it): the
  // unsent notice is cleared. A failed or refused read never clears it, and a
  // post awaiting confirmation keeps its card, text, recipient and key (2A).
  const tellHiddenRef = useRef(null);
  tellHiddenRef.current = (key) => onNotice(t(key));
  const clearUnsent = useCallback(() => {
    laterDraftRef.current = null;
    if (pendingRef.current) return;
    selectionRef.current = null;
    choiceLostRef.current = null;
    const form = composerRef.current;
    const hadText = Boolean(form && (form.elements.title.value || form.elements.body.value));
    form?.reset();
    noticeDraft.current.cancel();
    setActiveDraftId(null);
    setGuide(null);
    setGuideEpoch((value) => value + 1);
    if (!hadText) return;
    if (form.closest("[hidden]")) tellHiddenRef.current("notices.postingAccessEnded");
    else setPublishFeedback("notices.postingAccessEnded");
  }, []);
  // A menu press keeps the notice, or the post waiting for confirmation with
  // its key, and brings it back (src/lib/keptDrafts.jsx). `base` is an event
  // draft's own text: nobody typed it.
  const base = useRef("");
  const { forget, leave, save, saving } = useKeptForm(draftName, {
    read: () => {
      const fields = composerRef.current?.elements;
      const text = fields ? { title: fields.title.value, body: fields.body.value, locale: fields.locale.value } : laterDraftRef.current;
      const typed = text && (text.title.trim() || text.body.trim()) && JSON.stringify([text.title, text.body]) !== base.current;
      return pendingRef.current || typed ? {
        pending: pendingRef.current, text: typed ? text : null, base: base.current, attempt: attemptRef.current, draft: noticeDraft.current,
        activeDraftId, guide, selection: selectionRef.current, choiceLost: choiceLostRef.current,
      } : null;
    },
    restore: (kept) => {
      broughtBack.current = true;
      noticeDraft.current = kept.draft;
      attemptRef.current = kept.attempt;
      base.current = kept.base;
      selectionRef.current = kept.selection;
      choiceLostRef.current = kept.choiceLost;
      setActiveDraftId(kept.activeDraftId);
      setGuide(kept.guide);
      const held = kept.pending ?? kept.attempt.lost;
      const same = held && kept.text && kept.text.title.trim() === held.title && kept.text.body.trim() === held.body && kept.text.locale === held.locale;
      pendingRef.current = held;
      setPending(held);
      const form = composerRef.current;
      if (held) laterDraftRef.current = same ? null : kept.text;
      else if (form && kept.text) for (const field of ["title", "body", "locale"]) form.elements[field].value = kept.text[field];
    },
    label: (kept) => {
      const title = (kept.pending ?? kept.text).title.trim();
      return title ? t("leave.quoted", { text: title }) : t("leave.notice");
    },
    reset: () => {
      composerRef.current?.reset();
      laterDraftRef.current = null;
      base.current = "";
      noticeDraft.current.cancel();
      clearPendingCard();
      setActiveDraftId(null);
      setGuide(null);
      setGuideEpoch((value) => value + 1);
    },
  });
  const busy = running || saving;
  const loadAudiences = useCallback(async () => {
    const generation = ++audienceGeneration.current;
    setAudienceChosen(false);
    setAudiences(emptyAudiences("loading", generation));
    try {
      const loaded = await api.loadAudiences();
      if (generation !== audienceGeneration.current) return;
      // This desk's lookup succeeded again: the kept words may show.
      setLookupRefused(false);
      // The office says this hat cannot post notices. An empty list without
      // this mark keeps the words.
      if (loaded.postingAccess === false) {
        clearUnsent();
        setAudiences(emptyAudiences("ready", generation));
        return;
      }
      const options = loaded.filter((option) => option.kind === "group" ? canPostGroups : option.kind !== "organization" || canPostOrganization);
      const prior = selectionRef.current;
      let preselect = null;
      if (!choiceLostRef.current && prior) {
        preselect = options.find((option) => sameAudience(option, prior)) ?? null;
        if (!preselect) choiceLostRef.current = "notices.audienceChoiceChanged";
      } else if (!choiceLostRef.current) preselect = options[0] ?? null;
      if (preselect) selectionRef.current = preselect;
      setAudiences({
        status: "ready", options, preselect: preselect?.value ?? null, note: preselect ? null : choiceLostRef.current, generation,
        ambiguousGroups: canPostGroups ? loaded.ambiguousGroups ?? 0 : 0,
        ambiguousNames: canPostGroups && Array.isArray(loaded.ambiguousGroupNames) ? loaded.ambiguousGroupNames : [],
      });
    } catch (error) {
      if (generation !== audienceGeneration.current) return;
      // Only a confirmed loss clears: the server answered with no office. A
      // refused lookup (42501 also covers a missing chapter, a step-up and a
      // PIN session), an expired sign-in or a failed read keeps the words.
      if (error?.code === NOTICE_AUDIENCE_UNAVAILABLE && error.accessMissing === true) {
        clearUnsent();
        setAudiences(emptyAudiences("ready", generation));
      } else {
        if (lookupRefusal(error)) {
          setLookupRefused(true);
          setShowPendingBody(false);
        }
        setAudiences(emptyAudiences("failed", generation));
      }
    }
  }, [api, canPostOrganization, canPostGroups, clearUnsent]);
  useEffect(() => {
    void loadAudiences();
    return () => { audienceGeneration.current += 1; };
  }, [loadAudiences]);
  const [mine, setMine] = useState({ status: "loading", notices: [], hasMore: false, olderBusy: false, olderFailed: false });
  const [archived, setArchived] = useState(false);
  const [confirmArchive, setConfirmArchive] = useState(null);
  const [noticeAction, setNoticeAction] = useState(null);
  const [noticeFeedback, setNoticeFeedback] = useState(null);

  // A reload starts a new list; an older page asked for under the previous
  // list must not be appended to the new one.
  const listGenerationRef = useRef(0);
  const reload = useCallback(async () => {
    const generation = listGenerationRef.current + 1;
    listGenerationRef.current = generation;
    try {
      const page = await (archived ? api.listMine(null, true) : api.listMine(null));
      if (listGenerationRef.current !== generation) return;
      setMine({ status: "ready", notices: page.notices, hasMore: page.hasMore, olderBusy: false, olderFailed: false });
    } catch {
      if (listGenerationRef.current === generation) setMine({ status: "failed", notices: [], hasMore: false, olderBusy: false, olderFailed: false });
    }
  }, [api, archived]);
  const latestReload = useRef(reload);
  latestReload.current = reload;

  async function loadOlder() {
    const last = mine.notices.at(-1);
    if (!last || mine.olderBusy) return;
    const generation = listGenerationRef.current;
    setMine((current) => ({ ...current, olderBusy: true, olderFailed: false }));
    try {
      const cursor = { publishedAt: last.publishedAt, id: last.id };
      const page = await (archived ? api.listMine(cursor, true) : api.listMine(cursor));
      if (listGenerationRef.current !== generation) return;
      setMine((current) => {
        const known = new Set(current.notices.map((notice) => notice.id));
        return { ...current, notices: [...current.notices, ...page.notices.filter((notice) => !known.has(notice.id))], hasMore: page.hasMore, olderBusy: false };
      });
    } catch {
      if (listGenerationRef.current === generation) setMine((current) => ({ ...current, olderBusy: false, olderFailed: true }));
    }
  }
  useEffect(() => { void reload(); }, [reload]);
  useKeptAgain(draftName, () => reload());
  function selectArchive(show) {
    if (archived === show) return;
    listGenerationRef.current += 1;
    setMine({ status: "loading", notices: [], hasMore: false, olderBusy: false, olderFailed: false });
    setArchived(show);
  }

  function changeArchive(notice, restore) {
    return runBusyWrite(busyWriteRef, "archive-notice", async () => {
      setNoticeAction(notice.id);
      setNoticeFeedback(null);
      try {
        await (restore ? api.restore(notice.id) : api.archive(notice.id));
        setConfirmArchive(null);
        setNoticeFeedback(restore ? "notices.restored" : "notices.archivedSuccess");
        await latestReload.current();
      } catch (error) {
        setConfirmArchive(null);
        setNoticeFeedback(sharedDemoPracticeRefusalKey(error) ?? (restore ? "notices.restoreUnconfirmed" : "notices.archiveUnconfirmed"));
      } finally {
        setNoticeAction(null);
      }
    });
  }
  const updateCounts = useCallback((id, receipts) => {
    setMine((current) => ({
      ...current,
      notices: current.notices.map((notice) => (notice.id === id ? {
        ...notice,
        readCount: receipts.readCount ?? notice.readCount,
        audienceCount: receipts.audienceCount ?? notice.audienceCount,
      } : notice)),
    }));
  }, []);

  const audienceLabel = (option) => option.kind === "chapter"
    ? chapterAudienceLabel || t("notices.audienceChapter")
    : option.kind === "organization"
      ? t("notices.audienceOrganization")
      : t(option.kind === "group" ? "notices.audienceGroup" : option.kind === "unit" ? "notices.audienceUnit" : "notices.audienceCommittee", { name: option.name });

  const composerHidden = (form = null) => !deskRef.current || !deskRef.current.isConnected
    || Boolean(deskRef.current.closest("[hidden]")) || (form !== null && composerRef.current !== form);

  // A line beside the form: a key, or what became of a prepared announcement.
  const say = (line) => (typeof line === "string" ? t(line) : preparedAnnouncementUsedText(t, lang, line, viewerZone));

  // Without an atomic receipt, including a reused key proving the first post,
  // mark it separately. A draft already marked (22023) needs no further work.
  async function resolvePublishedDraft(draftId, sent) {
    if (!draftId) return;
    if (!sent?.draft && api.resolveDraft) await Promise.resolve(api.resolveDraft(draftId, "published")).catch(() => null);
    setActiveDraftId(null);
    setDraftsRevision((value) => value + 1);
  }

  // Nothing is sent when the prepared announcement was published or dismissed
  // meanwhile, or that cannot be checked; the text stays.
  async function draftProblem(draftId) {
    let used;
    try { used = await preparedAnnouncementUsed(api, draftId); } catch { return "steward.draftUnchecked"; } // swallow-ok: said beside the form, and nothing is published
    return used ? leaveUsedDraft(used) : null;
  }

  function leaveUsedDraft(used) {
    setActiveDraftId(null);
    setDraftsRevision((value) => value + 1);
    return used;
  }

  const publishThrough = (title, body, locale, chosen, operationKey, sentGuide, draftId) => save(() => (
    draftId ? api.publish(title, body, locale, chosen, operationKey, sentGuide ?? null, draftId)
      : sentGuide ? api.publish(title, body, locale, chosen, operationKey, sentGuide) : api.publish(title, body, locale, chosen, operationKey)));

  function clearPendingCard() {
    pendingRef.current = null;
    attemptRef.current.lost = null;
    setPending(null);
    setShowPendingBody(false);
    setConfirmDiscard(false);
    setPendingFeedback(null);
  }

  function publish(event) {
    return runBusyWrite(busyWriteRef, "publish", () => publishNow(event), event);
  }

  function retry(event) {
    return runBusyWrite(busyWriteRef, "publish", () => retryPending(), event);
  }

  async function publishNow(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const formData = new FormData(form);
    const title = String(formData.get("title") || "").trim();
    const body = String(formData.get("body") || "").trim();
    const locale = formData.get("locale") === "es" ? "es" : "en";
    const audience = String(formData.get("audience") || "");
    const chosen = audiences.options.find((option) => option.value === audience);
    if (!title || !body || busy || lookupRefused || pendingRef.current || audiences.status !== "ready") return;
    if (!chosen) {
      if (audiences.options.length > 0) setPublishFeedback(audiences.note ?? "notices.audienceChoiceChanged");
      return;
    }
    const report = (line) => {
      if (composerHidden(form)) onNotice(say(line));
      else setPublishFeedback(line);
    };
    const operationKey = noticeDraft.current.start();
    const draftId = activeDraftId;
    const sentGuide = api.supportsGuides ? guideRef.current : null;
    setPublishFeedback(null);
    setBusy(true);
    try {
      const problem = await draftProblem(draftId);
      if (problem) { report(problem); return; }
      // Pass the full explicit audience choice so Post always rechecks its
      // exact identity (including names) and never falls back to another scope.
      // A guide is a sixth argument only when one is attached.
      const sent = await publishThrough(title, body, locale, chosen, operationKey, sentGuide, draftId);
      const used = refusedAsUsed(sent);
      if (used) { report(leaveUsedDraft(used)); return; }
      noticeDraft.current.confirm();
      // Posted after the person left for another page: nothing to bring back.
      forget((kept) => !kept.pending && kept.text.title.trim() === title && kept.text.body.trim() === body && kept.text.locale === locale);
      await resolvePublishedDraft(draftId, sent);
      const currentTitle = String(form.elements.title?.value ?? "");
      const currentBody = String(form.elements.body?.value ?? "");
      const currentLocale = form.elements.locale?.value === "es" ? "es" : "en";
      if (currentTitle.trim() === title && currentBody.trim() === body && currentLocale === locale) {
        form.reset();
        if (guideRef.current === sentGuide) setGuide(null);
        setGuideEpoch((value) => value + 1);
      }
      report("notices.published");
      // The next notice starts from the usual first choice.
      selectionRef.current = null;
      choiceLostRef.current = null;
      if (audiences.preselect !== audiences.options[0]?.value) void loadAudiences();
      else selectionRef.current = audiences.options[0] ?? null;
      await reload();
    } catch (error) {
      const practice = sharedDemoPracticeRefusalKey(error);
      if (practice) {
        report(practice);
      } else if (error?.code === "decision_guide_invalid") {
        report("decisionGuide.invalidSend");
      } else if (noticeKeyReused(error)) {
        // The server holds this draft's first version, already posted, and
        // refused the edited one: mark that draft published, then clear the
        // link so Post sends the edit as a new notice.
        noticeDraft.current.cancel();
        await resolvePublishedDraft(draftId);
        report("notices.firstVersionPosted");
        void reload();
      } else if (error?.code === NOTICE_AUDIENCE_UNAVAILABLE) {
        choiceLostRef.current = "notices.audienceChooseAgain";
        const generation = ++audienceGeneration.current;
        setAudiences(emptyAudiences("ready", generation));
        if (error.accessMissing === true) clearUnsent();
        else {
          if (lookupRefusal(error)) setLookupRefused(true);
          // The visible audience field already explains why Post is unavailable.
          if (composerHidden(form)) onNotice(t("notices.audienceUnavailable"));
        }
      } else if (publishServerAnswered(error)) {
        report("notices.publishFailed");
      } else {
        // Uncertain outcome: replace the editor with the separate confirmation
        // card holding the original words, recipient and retry key (D2 = 1A).
        // Keep any edits typed during the delayed Post separately so they
        // return once the card closes without altering the retry payload.
        const currentTitle = String(form.elements.title?.value ?? "");
        const currentBody = String(form.elements.body?.value ?? "");
        const currentLocale = form.elements.locale?.value === "es" ? "es" : "en";
        laterDraftRef.current = currentTitle.trim() !== title || currentBody.trim() !== body || currentLocale !== locale
          ? { title: currentTitle, body: currentBody, locale: currentLocale } : null;
        const attempt = { title, body, locale, audience: chosen, operationKey, activeDraftId: draftId, guide: sentGuide };
        pendingRef.current = attempt;
        attemptRef.current.lost = attempt;
        setPending(attempt);
        setShowPendingBody(false);
        setConfirmDiscard(false);
        setPendingFeedback(null);
        if (composerHidden(form)) onNotice(t("notices.pendingHeading"));
      }
    } finally {
      setBusy(false);
    }
  }

  async function retryPending() {
    const attempt = pendingRef.current;
    if (!attempt || busy || lookupRefused || audiences.status !== "ready") return;
    const offered = audiences.options.find((option) => sameAudience(option, attempt.audience));
    if (!offered) return;
    setPendingFeedback(null);
    setBusy(true);
    try {
      const problem = await draftProblem(attempt.activeDraftId);
      if (problem) {
        if (typeof problem !== "string") attempt.activeDraftId = null;
        if (composerHidden()) onNotice(say(problem)); else setPendingFeedback(problem);
        return;
      }
      const sent = await publishThrough(attempt.title, attempt.body, attempt.locale, offered, attempt.operationKey, attempt.guide, attempt.activeDraftId);
      const used = refusedAsUsed(sent);
      if (used) {
        attempt.activeDraftId = null;
        leaveUsedDraft(used);
        if (composerHidden()) onNotice(say(used)); else setPendingFeedback(used);
        return;
      }
      noticeDraft.current.confirm();
      forget((kept) => kept.pending?.operationKey === attempt.operationKey && !kept.text);
      clearPendingCard();
      // The posted attempt's guide went out with it.
      setGuide((current) => (current === attempt.guide ? null : current));
      await resolvePublishedDraft(attempt.activeDraftId, sent);
      if (composerHidden()) onNotice(t("notices.published"));
      else setPublishFeedback("notices.published");
      selectionRef.current = null;
      choiceLostRef.current = null;
      if (audiences.preselect !== audiences.options[0]?.value) void loadAudiences();
      else selectionRef.current = audiences.options[0] ?? null;
      await reload();
    } catch (error) {
      if (noticeKeyReused(error)) {
        noticeDraft.current.cancel();
        await resolvePublishedDraft(attempt.activeDraftId);
        if (pendingRef.current !== attempt) return;
        // The card replaced the form. Restore the refused edit unless the
        // person typed something newer while the original post was in flight.
        laterDraftRef.current ??= { title: attempt.title, body: attempt.body, locale: attempt.locale };
        clearPendingCard();
        if (composerHidden()) onNotice(t("notices.firstVersionPosted"));
        else setPublishFeedback("notices.firstVersionPosted");
        void reload();
      } else if (error?.code === NOTICE_AUDIENCE_UNAVAILABLE) {
        // Keep the pending card held: an earlier uncertain try may already be out.
        const generation = ++audienceGeneration.current;
        setAudiences(emptyAudiences("ready", generation));
        if (lookupRefusal(error)) {
          setLookupRefused(true);
          setShowPendingBody(false);
          setPendingFeedback("notices.audienceLoadFailed");
        } else setPendingFeedback("notices.pendingAudienceUnavailable");
        if (composerHidden()) onNotice(t("notices.pendingAudienceUnavailable"));
      } else {
        // A refusal on retry proves only THIS try did not publish, never the earlier one.
        if (composerHidden()) onNotice(t("notices.publishFailed"));
        else setPendingFeedback("notices.publishFailed");
      }
    } finally {
      setBusy(false);
    }
  }

  function discardPending() {
    const attempt = pendingRef.current;
    noticeDraft.current.cancel();
    clearPendingCard();
    // The discarded attempt's guide is discarded with it.
    setGuide((current) => (attempt && current === attempt.guide ? null : current));
    setActiveDraftId(null);
    setPublishFeedback(null);
    selectionRef.current = null;
    choiceLostRef.current = null;
    void loadAudiences();
  }

  async function checkSent() {
    if (archived) {
      selectArchive(false);
      return;
    }
    setCheckingSent(true);
    try {
      await reload();
    } finally {
      setCheckingSent(false);
    }
  }

  const pendingAudienceOffered = Boolean(pending && !lookupRefused && audiences.status === "ready"
    && audiences.options.some((option) => sameAudience(option, pending.audience)));
  const pendingRetryReasonKey = lookupRefused || audiences.status === "failed"
    ? "notices.audienceLoadFailed"
    : audiences.status === "loading"
      ? "notices.audienceLoading"
      : "notices.pendingAudienceUnavailable";
  const pendingRetryReason = t(pendingRetryReasonKey);

  return <section className="cwk-card officer-notices" ref={deskRef} aria-labelledby="officer-notices-title">
    <h2 id="officer-notices-title" className="cwk-card__title">{t("notices.title")}</h2>
    <p className="cwk-card__note">{t(regional ? "notices.subRegion" : "notices.sub")}</p>
    {pending ? <div className="cwk-alert officer-notices__pending" role="region" aria-labelledby="officer-notice-pending-heading">
      <span className="cwk-chip" id="officer-notice-pending-heading">{t("notices.pendingHeading")}</span>
      <h3 className="cwk-card__title">{pending.title}</h3>
      <p className="cwk-card__note">{t("notices.pendingTo", { audience: audienceLabel(pending.audience) })}</p>
      <p>{t("notices.pendingGuidance")}</p>
      {!lookupRefused && <>
        <button type="button" className="cwk-btn cwk-btn--ghost" aria-expanded={showPendingBody} aria-controls={pendingBodyId} onClick={() => setShowPendingBody((open) => !open)}>
          {t(showPendingBody ? "notices.pendingHideMessage" : "notices.pendingShowMessage")}
        </button>
        {showPendingBody && <p id={pendingBodyId} className="cwk-card__note">{pending.body}</p>}
      </>}
      {pendingFeedback && (pendingAudienceOffered || pendingFeedback !== pendingRetryReasonKey) && <p role="alert">{say(pendingFeedback)}</p>}
      <div className="cwk-actions" style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
        <BusyButton type="button" className="cwk-btn cwk-btn--ghost" pending={checkingSent} onClick={() => void checkSent()}>{t("notices.pendingCheckSent")}</BusyButton>
        <BusyButton type="button" className="cwk-btn cwk-btn--green" pending={busy} disabled={!pendingAudienceOffered} disabledReason={pendingRetryReason} onClick={retry}>{busy ? t("notices.publishing") : t("notices.pendingRetry")}</BusyButton>
        {(audiences.status === "failed" || (audiences.status === "ready" && !pendingAudienceOffered)) && <BusyButton type="button" className="cwk-btn cwk-btn--ghost" pending={busy} onClick={() => void loadAudiences()}>{t("notices.reloadAudiences")}</BusyButton>}
        <BusyButton type="button" className="cwk-btn cwk-btn--ghost cwk-btn--destructive" pending={busy} onClick={() => setConfirmDiscard(true)}>{t("notices.pendingDiscard")}</BusyButton>
      </div>
    </div> : <>
      <AnnouncementDrafts api={api} busy={busy} refreshKey={draftsRevision} inUse={activeDraftId} onGone={(used) => { setActiveDraftId(null); setPublishFeedback(used); }} onUse={(draft) => leave(() => {
        const form = composerRef.current;
        if (!form) return;
        form.elements.title.value = draft.title;
        form.elements.body.value = draft.body;
        base.current = JSON.stringify([form.elements.title.value, form.elements.body.value]);
        noticeDraft.current.cancel();
        // A guide built for the abandoned composition does not travel with
        // the saved draft, nor does unattached work.
        setGuide(null);
        setGuideEpoch((value) => value + 1);
        setPublishFeedback(null);
        setActiveDraftId(draft.id);
        form.elements.title.focus();
      })} />
      <form className="cwk-form" onSubmit={publish} onChange={() => setPublishFeedback(null)} ref={composerRef} aria-label={t("notices.title")}>
        {/* Plain wrapper with explicit display:none while the lookup is refused:
            classic styles.css gives .cwk-form__label display:flex, which beats
            the browser's [hidden] rule unless the wrapper itself is hidden. */}
        <div hidden={lookupRefused} style={lookupRefused ? { display: "none" } : { display: "flex", flexDirection: "column", gap: 9 }}>
          <label className="cwk-form__label" hidden={lookupRefused}>{t("notices.titleLabel")}<input name="title" maxLength="120" required disabled={lookupRefused} /></label>
          <label className="cwk-form__label" hidden={lookupRefused}>{t("notices.bodyLabel")}<textarea name="body" maxLength="4000" required disabled={lookupRefused} /></label>
          <label className="cwk-form__label" hidden={lookupRefused}>{t("notices.localeLabel")}
            <select name="locale" defaultValue={lang === "es" ? "es" : "en"} disabled={lookupRefused}>
              <option value="en">English</option>
              <option value="es">Español</option>
            </select>
          </label>
        </div>
        <fieldset className="cwk-form__label" onChange={(event) => {
          const picked = audiences.options.find((option) => option.value === event.target.value);
          if (event.target.name !== "audience" || !picked) return;
          selectionRef.current = picked;
          choiceLostRef.current = null;
          setAudienceChosen(true);
        }}>
          <legend>{t("notices.audienceLabel")}</legend>
          {audiences.status === "loading" && <p role="status">{t("notices.audienceLoading")}</p>}
          {audiences.status === "failed" && <p role="alert">{t("notices.audienceLoadFailed")}</p>}
          {audiences.status === "ready" && audiences.options.length === 0 && <SpokenMessage>{t("notices.audienceUnavailable")}</SpokenMessage>}
          {audiences.status === "ready" && audiences.note && audiences.options.length > 0 && !audienceChosen && <SpokenMessage>{t(audiences.note)}</SpokenMessage>}
          {audiences.ambiguousGroups > 0 && <div className="cwk-card__note">
            <p>{t("notices.audienceGroupsShareName")}</p>
            {/* Each name kept apart, so a direction mark in one cannot reorder the others. */}
            {audiences.ambiguousNames.length > 0 && <ul>{audiences.ambiguousNames.map((name, index) => <li key={`${index}:${name}`}><bdi>{name}</bdi></li>)}</ul>}
          </div>}
          {audiences.options.map((option) => <label key={`${audiences.generation}:${option.value}`}><input type="radio" name="audience" value={option.value} defaultChecked={option.value === audiences.preselect} /> {audienceLabel(option)}</label>)}
          {(audiences.status === "failed" || (audiences.status === "ready" && audiences.options.length === 0)) && <BusyButton type="button" className="cwk-btn cwk-btn--ghost" pending={busy} onClick={() => void loadAudiences()}>{t("notices.reloadAudiences")}</BusyButton>}
        </fieldset>
        {api.supportsGuides && <DecisionGuideAttach key={guideEpoch} guide={guide} disabled={lookupRefused} onChange={(next) => {
          setGuide(next);
          setPublishFeedback(null);
        }} />}
        <p className="cwk-card__note">{t("notices.limit")}</p>
        <div>
          {/* blocked-control: the audience fieldset shows audienceLoading, audienceLoadFailed or audienceUnavailable. */}
          <BusyButton className="cwk-btn cwk-btn--green cwk-btn--wide" pending={busy} disabled={audiences.status !== "ready" || audiences.options.length === 0}>{busy ? t("notices.publishing") : t("notices.publish")}</BusyButton>
          <SpokenMessage as="div" className="cwk-note">{publishFeedback && say(publishFeedback)}</SpokenMessage>
        </div>
      </form>
    </>}
    {confirmDiscard && pending && <ConfirmActionDialog
      eyebrow={t("notices.pendingHeading")}
      title={t("notices.pendingDiscardTitle")}
      effects={[t("notices.pendingDiscardEffect"), t("notices.pendingDiscardBlank")]}
      confirmLabel={t("notices.pendingDiscardConfirm")}
      destructive
      busy={busy}
      onClose={() => setConfirmDiscard(false)}
      onConfirm={discardPending}
    />}
    <div className="officer-notices__mine-head">
      <h3 className="cwk-card__title">{t(archived ? "notices.archived" : "notices.mineTitle")}</h3>
      <button type="button" className="cwk-btn cwk-btn--ghost" onClick={() => void reload()}>{t("notices.refresh")}</button>
    </div>
    {api.restore && <div className="officer-notices__archive-filter">
      <button type="button" className={`cwk-btn ${!archived ? "cwk-btn--green" : "cwk-btn--ghost"}`} aria-pressed={!archived} onClick={() => selectArchive(false)}>{t("notices.active")}</button>
      <button type="button" className={`cwk-btn ${archived ? "cwk-btn--green" : "cwk-btn--ghost"}`} aria-pressed={archived} onClick={() => selectArchive(true)}>{t("notices.archived")}</button>
    </div>}
    {noticeFeedback && <SpokenMessage className="cwk-note">{t(noticeFeedback)}</SpokenMessage>}
    {confirmArchive && <ConfirmActionDialog
      eyebrow={t("steward.retractEyebrow")}
      title={t("steward.retractConfirmTitle", { title: confirmArchive.title })}
      effects={[t("steward.retractEffectHidden"), t("steward.retractEffectRead")]}
      undo={t("steward.retractUndo")}
      confirmLabel={t("steward.retractConfirm")}
      busy={noticeAction === confirmArchive.id}
      onClose={() => setConfirmArchive(null)}
      onConfirm={() => changeArchive(confirmArchive, false)}
    />}
    {mine.status === "failed" && <SpokenMessage className="cwk-empty">{t("notices.mineUnavailable")}</SpokenMessage>}
    {mine.status === "ready" && mine.notices.length === 0 && <p className="cwk-empty">{t(archived ? "notices.archivedEmpty" : "notices.mineEmpty")}</p>}
    {mine.status === "ready" && mine.notices.length > 0 && <ul role="list" className="officer-notices__mine">
      {mine.notices.map((notice) => <li key={notice.id} className="cwk-row">
        <div className="cwk-row__main">
          <div className="cwk-row__top">
            <span className="cwk-name">{notice.title}</span>
            <span className="cwk-chip">{t(`notices.audienceChip.${regional && notice.audience === "organization" ? "region" : notice.audience}`)}</span>
          </div>
          {/* The group a notice went to, once the database sends it. */}
          {notice.audienceName && <p className="cwk-sub">{t("regional.demoNoticeAudience", { region: notice.audienceName })}</p>}
          {archived && <p className="cwk-sub">{notice.body}</p>}
          {!archived && notice.readCount != null && <p className="cwk-note">{notice.audienceCount != null
            ? t("notices.readOf", { read: notice.readCount, total: notice.audienceCount })
            : t("notices.readCount", { read: notice.readCount })}</p>}
          {!archived && notice.countsFailed && <p className="cwk-note">{t("notices.countsUnavailable")}</p>}
          {!archived && notice.readCount != null && notice.readersAvailable !== false && <NoticeReceipts api={api} notice={notice} onCounts={updateCounts} />}
        </div>
        {archived && api.restore && <BusyButton type="button" className="cwk-btn cwk-btn--ghost" pending={noticeAction === notice.id} aria-label={t("notices.restoreNamed", { title: notice.title })} onClick={() => changeArchive(notice, true)}>{t("notices.restore")}</BusyButton>}
        {!archived && api.archive && <BusyButton type="button" className="cwk-btn cwk-btn--ghost" pending={noticeAction === notice.id} aria-label={t("steward.retractNamed", { title: notice.title })} onClick={() => setConfirmArchive(notice)}>{t("steward.retract")}</BusyButton>}
      </li>)}
    </ul>}
    {mine.status === "ready" && mine.olderFailed && <SpokenMessage className="cwk-empty">{t("notices.olderUnavailable")}</SpokenMessage>}
    {mine.status === "ready" && mine.hasMore && <BusyButton type="button" className="cwk-btn cwk-btn--ghost" pending={mine.olderBusy} onClick={() => void loadOlder()}>
      {t(mine.olderBusy ? "notices.olderLoading" : "notices.older")}
    </BusyButton>}
  </section>;
}

// A member acting as Member who holds a role that may post notices: say so
// and offer to act in that role here, as the other authoring pages do.
export function OfficerNoticeHint({ hats, onWear }) {
  const { t } = useLang();
  const labels = { steward: "demo.hatSteward", admin: "demo.hatAdmin", vp: "demo.hatVp" };
  const offered = hats.filter((hat) => labels[hat]);
  if (!offered.length || typeof onWear !== "function") return null;
  return <div className="staff-authoring-hint" role="note">
    <p>{t("notices.wearToPost")}</p>
    <div className="staff-authoring-hint__actions" style={{ display: "flex", flexWrap: "wrap", gap: 8, marginTop: 8 }}>
      {offered.map((hat) => <button key={hat} type="button" onClick={() => onWear(hat)}>
        {t("staffAuthoring.wearHat", { hat: t(labels[hat]) })}
      </button>)}
    </div>
  </div>;
}
