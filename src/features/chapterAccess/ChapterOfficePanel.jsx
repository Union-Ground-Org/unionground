import { prepareBusyWrite } from "../../lib/busyWrite.js";
import { BusyButton } from "../../components/BusyControls.jsx";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { useLang } from "../../lib/LanguageContext.jsx";
import { rpcErrorTextAtRender } from "../../lib/rpcErrorText.js";
import { NOTICE_PRACTICE_WRITES, withPracticeWrites } from "../../lib/sharedDemoPractice.js";
import { withLoadDeadline } from "../../lib/loadDeadline.js";
import { createChapterAccessApi } from "../../lib/chapterAccessApi.js";
import { listMyMemberNotices, getMemberNoticeReceipts, listAnnouncementDrafts, resolveAnnouncementDraft, retractMemberBroadcast, restoreMemberBroadcast } from "../../lib/memberApi.js";
import { loadPreparedAnnouncement } from "../../lib/preparedAnnouncement.js";
import { OfficerNoticeDesk } from "../notices/OfficerNoticeDesk.jsx";
import { SharedEditClashes, ignoreHeldKey, ignoreSecondClick, sharedEditDescription, useStopHold } from "../../components/SharedEditClashes.jsx";
import { SharedEditStop, sharedEditKeptText, sharedEditStopText, useSharedFormEdit } from "../../lib/useSharedFormEdit.js";
import { checkDocument, documentValues, readDocumentNow } from "../../lib/chapterDocumentEdit.js";
import { sharedEditText } from "../../lib/i18n/sharedFormEdit.js";
import { useFormSends } from "../../lib/keptDrafts.jsx";
import { isUnansweredWrite } from "../../lib/outbox.js";
import { failSend, formWords } from "../messaging/draftSends.js";
import { operationIntent } from "../../lib/operationKey.js";
import "./chapterAccess.css";
import "../institutionalRecords/chapterOfficeButtons.css";

const tag = (scope) => scope?.unitId ? `unit:${scope.unitId}` : scope?.committeeId ? `committee:${scope.committeeId}` : "";

const DOCUMENT_LABELS = { title: "access.documentTitle", summary: "access.documentSummary", body: "access.documentBody" };

// The form shows neither the document's type nor who can read it, and
// the save replaces both. It reads the stored document first and sends those
// back as they are stored, never as they were when the form was opened.
function DocumentEditor({ memory, document, office, chapterId, chapterWrite = (start) => start(), readDocument, save, close, onNotice, t }) {
  const { lang } = useLang();
  const clashId = useId();
  const read = useMemo(() => documentValues(document), [document]);
  const edit = useSharedFormEdit(read, { memory, id: document?.id });
  const label = (name) => (DOCUMENT_LABELS[name] ? t(DOCUMENT_LABELS[name]) : sharedEditText(lang, name === "visibility" ? "documentVisibility" : name));
  const field = (name) => ({ name, value: edit.values[name], onChange: (event) => edit.enter(name, event.target.value), "aria-describedby": sharedEditDescription(edit, clashId, name) });
  const busyWriteRef = useRef(new Set());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [sentAgain, setSentAgain] = useState(null);
  const hold = useStopHold();
  const errorRef = useRef(null);
  const publishRef = useRef(null);
  const wasPublished = useRef(edit.stored.status === "published");
  // If a colleague published the document, Save leaves the form
  // and focus would fall to document.body; move it to the alert or Publish.
  useEffect(() => {
    const nowPublished = edit.stored.status === "published";
    if (!wasPublished.current && nowPublished && (!window.document.activeElement || window.document.activeElement === window.document.body)) {
      (errorRef.current ?? publishRef.current)?.focus();
    }
    wasPublished.current = nowPublished;
  }, [edit.stored.status, error]);
  const scopes = office.scopes.filter((scope) => scope.documents);
  const tag = (scope) => scope.unitId ? `unit:${scope.unitId}` : `committee:${scope.committeeId}`;
  async function submit(event, action) {
    event.preventDefault();
    if (hold.held()) return undefined;
    return prepareBusyWrite(busyWriteRef, "busy", () => {
      const element = event.currentTarget.closest("form");
      if (action !== "archive" && !element.reportValidity()) return;
      const form = new FormData(element), submitted = formWords(element);
      return async (releaseBusyWrite) => {
        setBusy(true); setError(""); setSentAgain(null);
        try {
          try {
            await chapterWrite(async () => {
              const checked = checkDocument(edit, document && readDocument ? await readDocumentNow(readDocument, document.id) : edit.stored, { republish: "published", archive: "archived" }[action]);
              const { values, kept } = checked;
              await save(document?.id, { chapterId, ...values, status: action === "republish" ? "published" : "draft", accessScope: form.get("scope") }, action, sharedEditKeptText(lang, kept, label));
              checked.answered();
            });
          } catch (cause) { edit.tellIfClosed(cause, lang, edit.stored.title, onNotice); }
        } catch (cause) {
          if (cause instanceof SharedEditStop) hold.start();
          // The fields stay open while the save is on its way.
          const again = Boolean(cause?.sendAgain) && formWords(element) === submitted;
          if (cause?.sendAgain) setSentAgain(submitted);
          setError(sharedEditStopText(lang, cause) ?? (again ? "offline.unconfirmedSave" : isUnansweredWrite(cause) ? "offline.unconfirmed" : "access.saveError"));
        }
        finally { setBusy(false);
          releaseBusyWrite();
        }
      };
    }, event);
  }
  return <form className="institutional-form" onKeyDown={ignoreHeldKey} onSubmit={(event) => void submit(event, "save")} onInput={(event) => {
    if (sentAgain) setError(formWords(event.currentTarget) === sentAgain ? "offline.unconfirmedSave" : "offline.unconfirmed");
  }}>
    <h4>{t(document ? "access.editDocument" : "access.newDocument")}</h4>
    <label>{t("access.documentTitle")}<input {...field("title")} required maxLength={200} /></label>
    <label>{t("access.documentSummary")}<input {...field("summary")} maxLength={1000} /></label>
    <label>{t("access.documentBody")}<textarea {...field("body")} required maxLength={100000} /></label>
    {!document && <label>{t("access.scope")}<select name="scope" required={!office.unscopedDocuments}>{office.unscopedDocuments && <option value="">{t("access.chapter")}</option>}{scopes.map((scope) => <option key={`${scope.role}:${tag(scope)}`} value={tag(scope)}>{scope.name}</option>)}</select></label>}
    <SharedEditClashes className="institutional-error" edit={edit} id={clashId} label={label} />
    {error && <p ref={errorRef} tabIndex={-1} role="alert">{rpcErrorTextAtRender(t, error)}</p>}
    <div className="institutional-actions">
      {edit.stored.status !== "published" && <BusyButton pending={busy} onClick={ignoreSecondClick}>{t("access.save")}</BusyButton>}
      <BusyButton ref={publishRef} type="button" pending={busy} onClick={(event) => { if (event.detail < 2) void submit(event, "republish"); }}>{t("access.publish")}</BusyButton>
      {document && <BusyButton type="button" pending={busy} onClick={(event) => { if (event.detail < 2) void submit(event, "archive"); }}>{t("access.archive")}</BusyButton>}
      <BusyButton type="button" pending={busy} onClick={close}>{t("access.cancel")}</BusyButton>
    </div>
  </form>;
}

export function ChapterOfficePanel({ client, chapterId, role = null, practice = false, chapterWrite = (start) => start(), onNotice = () => {} }) {
  const { t } = useLang();
  const api = useMemo(() => createChapterAccessApi(client), [client]);
  const sendsOf = useFormSends();
  const [state, setState] = useState({ phase: "loading", office: null, documents: [] });
  const [page, setPage] = useState(0);
  const [revision, setRevision] = useState(0);
  // What this page has sent for each item, for the forms opened again on it.
  const [sentHere] = useState(() => new Map());
  const [editor, setEditor] = useState(null);
  const [noticeScope, setNoticeScope] = useState("");
  const generation = useRef(0);
  useEffect(() => {
    const current = ++generation.current;
    setState({ phase: "loading", office: null, documents: [] }); setEditor(null); setNoticeScope("");
    if (!api || !chapterId) return undefined;
  // #9781: a first read that never answers ends in the panel's own
  // could-not-load line with its Try again after the shared deadline,
  // instead of "Loading access…" for as long as the page stays open.
    withLoadDeadline(() => api.office()).then(async (available) => {
      const office = role === "records" ? { ...available, notices: false } : available;
      if (office.chapterId !== chapterId) throw new Error("chapter context changed");
      const documents = office.documents ? await withLoadDeadline(() => api.documents(chapterId, page)) : [];
      if (current === generation.current) setState({ phase: "ready", office, documents });
    }).catch(() => { if (current === generation.current) setState({ phase: "error", office: null, documents: [] }); });
    return () => { generation.current += 1; };
  }, [api, chapterId, role, page, revision]);
  const noticeScopes = state.office?.scopes.filter((scope) => scope.notices) || [];
  const unscopedNotices = state.office?.unscopedNotices !== false;
  const currentNoticeScope = noticeScope || (unscopedNotices ? "" : tag(noticeScopes[0]));
  const notices = useMemo(() => withPracticeWrites({
    loadAudiences: async () => {
      const office = await api.office();
      if (office.chapterId !== chapterId || !office.notices) return [];
      const scope = office.scopes.find((entry) => entry.notices && tag(entry) === currentNoticeScope);
      if (currentNoticeScope ? !scope : office.unscopedNotices !== true) return [];
      return [{ value: "chapter", kind: "chapter", name: scope?.name || "" }];
    },
    listMine: (before, archived) => listMyMemberNotices(client, before, archived),
    archive: (id) => retractMemberBroadcast(client, id),
    restore: (id) => restoreMemberBroadcast(client, id),
    receipts: (id) => getMemberNoticeReceipts(client, id),
    listDrafts: () => unscopedNotices ? listAnnouncementDrafts(client) : Promise.resolve([]),
    loadDraft: (id) => loadPreparedAnnouncement(client, id),
    resolveDraft: (id, value) => resolveAnnouncementDraft(client, id, value),
    // The desk's 4th argument (audience) is the scope above; the 5th is its draft key (#9220).
    publish: (title, body, locale, _audience, operationKey, _guide, ...draftId) => api.publishNotice(chapterId, title, body, locale, currentNoticeScope, operationKey, ...draftId),
  }, practice ? NOTICE_PRACTICE_WRITES : []), [client, chapterId, api, currentNoticeScope, unscopedNotices, practice]);
  async function save(id, fields, action, kept = "") {
    const current = generation.current;
    if (id) await api.saveDocument(id, fields, action);
    else {
      // A new document saved again after a lost answer is the first one.
      const sends = sendsOf("office-document");
      const intent = operationIntent("document", { ...fields, action });
      try { await api.saveDocument(id, fields, action, sends.begin(intent)); }
      catch (error) { throw failSend(sends, intent, error) ? Object.assign(error, { sendAgain: true }) : error; }
      sends.confirm(intent);
    }
    if (kept) onNotice(`${t("access.saved")} ${kept}`, null, { stay: true }); else onNotice(t("access.saved"));
    if (current === generation.current) setRevision((value) => value + 1);
  }
  if (!api || !chapterId) return null;
  return <section className="institutional-section chapter-access" aria-label={t("access.office")}>
    <h3>{t("access.office")}</h3>
    {state.phase === "loading" && <p role="status">{t("access.loading")}</p>}
    {state.phase === "error" && <p role="alert">{t("access.error")} <button type="button" onClick={() => setRevision((value) => value + 1)}>{t("access.retry")}</button></p>}
    {state.office?.documents && <>
      <h4>{t("access.documents")}</h4><button type="button" onClick={() => setEditor({})}>{t("access.newDocument")}</button>
      {state.documents.length === 0 && <p>{t("access.empty")}</p>}
      {state.documents.slice(0, 20).map((document) => <article key={document.id} className="institutional-card"><h4>{document.title}</h4><p>{document.summary}</p><details><summary>{t("access.documents")}</summary><p className="institutional-record-body">{document.body}</p></details><button type="button" onClick={() => setEditor({ document })}>{t("access.editDocument")}</button></article>)}
      {(page > 0 || state.documents.length > 20) && <nav className="institutional-actions" aria-label={t("access.documents")}>
        <span className="institutional-action"><BusyButton type="button" disabled={page === 0} disabledReason={t("access.firstPage")} onClick={() => setPage((value) => value - 1)}>{t("access.previous")}</BusyButton></span>
        <span className="institutional-action"><BusyButton type="button" disabled={state.documents.length <= 20} disabledReason={t("access.lastPage")} onClick={() => setPage((value) => value + 1)}>{t("access.next")}</BusyButton></span>
      </nav>}
      {editor && <DocumentEditor key={editor.document?.id ?? "new"} memory={sentHere} document={editor.document} readDocument={api.readDocument} chapterWrite={chapterWrite} onNotice={onNotice} office={state.office} chapterId={chapterId} t={t} close={() => {
        if (!editor.document) sendsOf("office-document").clear();
        setEditor(null);
      }} save={save} />}
    </>}
    {state.office?.notices && <>
      {noticeScopes.length > 0 && <label>{t("access.scope")}<select aria-label={t("access.noticeScope")} value={currentNoticeScope} onChange={(event) => setNoticeScope(event.target.value)}>{unscopedNotices && <option value="">{t("access.chapter")}</option>}{noticeScopes.map((scope) => <option key={`${scope.role}:${tag(scope)}`} value={tag(scope)}>{scope.name}</option>)}</select></label>}
      <OfficerNoticeDesk key={currentNoticeScope} draftName={`notice.office:${currentNoticeScope}`} api={notices} canPostOrganization={false} chapterAudienceLabel={noticeScopes.find((scope) => tag(scope) === currentNoticeScope)?.name} onNotice={onNotice} />
    </>}
  </section>;
}
