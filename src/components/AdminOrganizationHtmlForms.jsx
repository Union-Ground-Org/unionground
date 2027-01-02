import { useCallback, useEffect, useId, useRef, useState } from "react";
import { BusyButton, BusyInput } from "./BusyControls.jsx";
import { prepareBusyWrite, runBusyWrite } from "../lib/busyWrite.js";
import { FileText } from "lucide-react";
import { useLang } from "../lib/LanguageContext.jsx";
import { formatDateTimeWithZone } from "../lib/i18n/zonedDates.js";
import { useEvidenceUploadPractice } from "../lib/evidenceUploadPractice.js";
import { uploadPracticeErrorKey, UPLOAD_PRACTICE_NOTICE_KEY } from "../lib/attachmentPracticeHint.js";
import {
  ORG_FORM_MAX_BYTES,
  OrganizationFormError,
  prepareBlankOrganizationForm,
  sha256Hex,
} from "../lib/organizationHtmlForms.js";
import { OrganizationFormViewer } from "./OrganizationFormViewer.jsx";
import { TemplateKeyDetails } from "./AdminFormTemplateEditor.jsx";
import "../lib/i18n/features/organizationHtmlFormsStrings.js";
import { failedSaveKey } from "../lib/lostReply.js";

// REQ-UG-ORG-RESOURCE-HTML-FORMS-20261030: the organization
// administrator's review and import of the organization's own fillable HTML
// forms. The browser blanks the chosen file first (entered values, choices,
// reset defaults and signatures removed; wording, layout, scripts and the
// organization's own PDF builder kept), shows what was removed by field name
// only, lets the administrator try the blank form, and stores it for this
// organization only after their attestation. Nothing here reaches another
// organization or any shared catalog.
//
// "Stop
// offering" archives the form. Archived forms are listed here for the
// administrator, a page at a time, and a restore offers the same version again
// (no new version, nothing sent). A refused restore says why; a list that
// could not load says so instead of looking empty.

const KEY_PATTERN = /^[a-z][a-z0-9_]{2,49}$/u;

function titleFromFile(name) {
  return String(name || "").replace(/\.html?$/iu, "").replace(/[-_]+/gu, " ").trim();
}

export function AdminOrganizationHtmlForms({ api, demo = false }) {
  const { t, lang } = useLang();
  const practice = useEvidenceUploadPractice();
  const fileLimitId = useId();
  const filePicker = useRef(null);
  const acceptButton = useRef(null);
  const available = Boolean(api?.listOrganizationFormDocuments) && !demo;
  const [state, setState] = useState({ status: available ? "loading" : "idle", documents: [] });
  const [candidate, setCandidate] = useState(null);
  const [preview, setPreview] = useState(false);
  const [busy, setBusy] = useState("");
  // Synchronous write lock (#8435): refuses a second activation before
  // React commits the busy state.
  const busyWriteRef = useRef(new Set());
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [confirmId, setConfirmId] = useState("");
  const [archived, setArchived] = useState({ open: false, status: "idle", items: [], nextCursor: null });
  // Only the newest archive load may apply its
  // answer, so a late "Show more" never lands on a fresh list, and hiding the
  // panel while a load runs keeps it hidden.
  const archivedLoad = useRef(0);
  // Whether the panel is open now, not when a write began. A
  // save, retire or restore re-reads the list only if it is still open, so
  // hiding it while one runs keeps it hidden.
  const archivedOpen = useRef(false);
  const refreshArchivedIfOpen = () => (archivedOpen.current ? loadArchived() : undefined);

  const loadArchived = useCallback(async (cursor = null) => {
    if (!available || !api?.listArchivedOrganizationFormDocuments) return;
    const generation = ++archivedLoad.current;
    archivedOpen.current = true;
    setArchived((current) => ({ ...current, open: true, status: cursor ? "more" : "loading", items: cursor ? current.items : [], ...(cursor ? {} : { nextCursor: null }) }));
    try {
      const page = await api.listArchivedOrganizationFormDocuments(cursor);
      if (generation !== archivedLoad.current) return;
      const items = Array.isArray(page?.items) ? page.items : [];
      setArchived((current) => ({ ...current, status: "ready", items: cursor ? [...current.items, ...items] : items, nextCursor: page?.nextCursor ?? null }));
    } catch (caught) {
      if (generation !== archivedLoad.current) return;
      setArchived((current) => ({ ...current, status: caught?.code === "42501" ? "denied" : "unavailable" }));
    }
  }, [api, available]);

  const load = useCallback(async () => {
    if (!available) return;
    setState((current) => ({ ...current, status: "loading" }));
    try {
      const documents = await api.listOrganizationFormDocuments();
      setState({ status: "ready", documents: Array.isArray(documents) ? documents : [] });
    } catch {
      setState({ status: "unavailable", documents: [] });
    }
  }, [api, available]);

  useEffect(() => { void load(); }, [load]);

  async function chooseFile(event) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    setNotice("");
    setError("");
    setPreview(false);
    if (file.size > ORG_FORM_MAX_BYTES) { setError(t("orgForms.error.too_large")); return; }
    try {
      const source = await file.text();
      const blank = prepareBlankOrganizationForm(source);
      setCandidate({
        fileName: file.name,
        sourceSha256: await sha256Hex(source),
        blank,
        title: (blank.title || titleFromFile(file.name)).slice(0, 160),
        formKey: "",
        attested: false,
        attestationRefused: false,
      });
    } catch (caught) {
      setCandidate(null);
      setError(t(`orgForms.error.${caught instanceof OrganizationFormError ? caught.code : "not_html"}`));
    }
  }

  function accept(event) {
    event.preventDefault();
    return prepareBusyWrite(busyWriteRef, "html", () => {
      if (!candidate) return;
      const title = candidate.title.trim();
      const formKey = candidate.formKey.trim();
      if (!title) { setError(t("orgForms.admin.titleRequired")); return; }
      if (formKey && !KEY_PATTERN.test(formKey)) { setError(t("orgForms.admin.keyInvalid")); return; }
      if (!candidate.attested) {
        setError("");
        acceptButton.current?.click();
        return;
      }
      return () => acceptNow(title, formKey);
    }, event);
  }

  function finishPractice(key) {
    // Only move focus when it is inside the review about to disappear.
    if (acceptButton.current?.form?.contains(document.activeElement)) filePicker.current?.focus();
    setCandidate(null);
    setPreview(false);
    setNotice(key);
  }

  async function acceptNow(title, formKey) {
    setError("");
    if (practice) {
      finishPractice(UPLOAD_PRACTICE_NOTICE_KEY);
      return;
    }
    setBusy("accept");
    try {
      const result = await api.acceptOrganizationFormDocument({
        title,
        formKey: formKey || null,
        html: candidate.blank.html,
        sourceSha256: candidate.sourceSha256,
        clearedFieldCount: candidate.blank.clearedFieldIds.length,
        attested: true,
      });
      setCandidate(null);
      setPreview(false);
      setNotice(t("orgForms.admin.accepted", { title, version: result?.version ?? 1 }));
      await load();
      await refreshArchivedIfOpen();
    } catch (error) {
      const practiceKey = uploadPracticeErrorKey(error);
      if (practiceKey) finishPractice(practiceKey);
      else setError(t(failedSaveKey(error, "orgForms.admin.acceptFailed")));
    } finally {
      setBusy("");
    }
  }

  function retire(entry) {
    return runBusyWrite(busyWriteRef, "html", () => retireNow(entry));
  }

  async function retireNow(entry) {
    setBusy(`retire:${entry.id}`);
    setError("");
    try {
      await api.retireOrganizationFormDocument(entry.id);
      setConfirmId("");
      setNotice(t("orgForms.admin.retired", { title: entry.title }));
      await load();
      await refreshArchivedIfOpen();
    } catch (error) {
      setError(t(failedSaveKey(error, "orgForms.admin.retireFailed")));
    } finally {
      setBusy("");
    }
  }

  function restore(entry) {
    return runBusyWrite(busyWriteRef, "html", () => restoreNow(entry));
  }

  async function restoreNow(entry) {
    setBusy(`restore:${entry.id}`);
    setError("");
    setNotice("");
    try {
      await api.restoreOrganizationFormDocument(entry.id);
      setNotice(t("orgForms.admin.restored", { title: entry.title, version: entry.version }));
      await load();
      await refreshArchivedIfOpen();
    } catch (caught) {
      const reason = caught?.code === "23505" ? "titleInUse"
        : caught?.code === "42501" ? "denied"
          : caught?.code === "P0002" ? "missing" : "failed";
      setError(t(failedSaveKey(caught, `orgForms.admin.restore.${reason}`), { title: entry.title }));
      if (reason === "missing" || reason === "titleInUse") await refreshArchivedIfOpen();
    } finally {
      setBusy("");
    }
  }

  const update = (field, value) => setCandidate((current) => ({ ...current, [field]: value }));

  return (
    <section id="admin-organization-html-forms" className="ftm-section ohf-section" aria-labelledby="admin-organization-html-forms-title">
      <header className="ftm-section__head">
        <div>
          <p className="ftm-kicker">{t("orgForms.admin.kicker")}</p>
          <h2 id="admin-organization-html-forms-title">{t("orgForms.admin.title")}</h2>
          <p>{t("orgForms.admin.sub")}</p>
        </div>
      </header>
      {!available && <p className="ftm-demo-note">{t("orgForms.admin.demo")}</p>}
      <p className={notice ? "ftm-feedback ftm-feedback--success" : "sr-only"} role={notice ? "status" : undefined} aria-live="polite">
        {notice === UPLOAD_PRACTICE_NOTICE_KEY ? t(notice) : notice}
      </p>
      {error && <p className="ftm-feedback ftm-feedback--error" role="alert">{error}</p>}

      {available && <>
        <p className="ftm-help" id={fileLimitId}>{t("orgForms.admin.fileLimit", { max: ORG_FORM_MAX_BYTES / (1024 * 1024) })}</p>
        <label className="ftm-btn ohf-btn ohf-file">
          <span>{t("orgForms.admin.choose")}</span>
          <BusyInput ref={filePicker} type="file" accept=".html,.htm,text/html" aria-describedby={fileLimitId} onChange={chooseFile} pending={Boolean(busy)} />
        </label>
      </>}

      {candidate && (
        <form className="ftm-editor ohf-review" onSubmit={accept} aria-busy={busy === "accept"}>
          <h3 className="ftm-editor__title">{t("orgForms.admin.reviewTitle", { name: candidate.fileName })}</h3>
          <p className="ftm-help">{t("orgForms.admin.reviewFields", { fields: candidate.blank.fieldCount })}</p>
          <p className="ftm-help">{candidate.blank.clearedFieldIds.length === 0
            ? t("orgForms.admin.reviewNothingCleared")
            : t("orgForms.admin.reviewCleared", { count: candidate.blank.clearedFieldIds.length, fields: candidate.blank.clearedFieldIds.join(", ") })}</p>
          {(candidate.blank.removedSignatureImages > 0 || candidate.blank.removedExportControls > 0) && (
            <p className="ftm-help">{t("orgForms.admin.reviewRemoved", { signatures: candidate.blank.removedSignatureImages, controls: candidate.blank.removedExportControls })}</p>
          )}
          <label className="ftm-field">
            <span>{t("orgForms.admin.formTitle")}</span>
            <input value={candidate.title} maxLength="160" required onChange={(event) => update("title", event.target.value)} />
          </label>
          <label className="ftm-field">
            <span>{t("orgForms.admin.formKey")}</span>
            <input value={candidate.formKey} maxLength="50" pattern="[a-z][a-z0-9_]{2,49}" onChange={(event) => update("formKey", event.target.value)} />
            <small>{t("orgForms.admin.formKeyHelp")}</small>
          </label>
          <label className="ftm-check">
            <input type="checkbox" checked={candidate.attested} aria-invalid={candidate.attestationRefused || undefined}
              onChange={(event) => {
                const attested = event.target.checked;
                setCandidate((current) => ({ ...current, attested, attestationRefused: false }));
              }} />
            <span>{t("orgForms.admin.attest")}</span>
          </label>
          <div className="ftm-actions">
            <BusyButton ref={acceptButton} type="submit" className="ftm-btn ftm-btn--primary ohf-btn" pending={Boolean(busy)} disabled={!candidate.attested}
              disabledReason={t("orgForms.admin.attestRequired")} onBlockedPress={() => update("attestationRefused", true)}>{t(busy === "accept" ? "orgForms.admin.accepting" : "orgForms.admin.accept")}</BusyButton>
            <button type="button" className="ftm-btn ohf-btn" onClick={() => setPreview((value) => !value)} aria-expanded={preview}>{t(preview ? "orgForms.admin.hidePreview" : "orgForms.admin.preview")}</button>
            <BusyButton type="button" className="ftm-btn ftm-btn--quiet ohf-btn" onClick={() => { setCandidate(null); setPreview(false); }} pending={Boolean(busy)}>{t("admin.cancel")}</BusyButton>
          </div>
          {preview && <OrganizationFormViewer html={candidate.blank.html} title={candidate.title || candidate.fileName} onClose={() => setPreview(false)} />}
        </form>
      )}

      {state.status === "loading" && <div className="ftm-state" aria-live="polite"><span className="ftm-spinner" aria-hidden="true" />{t("orgForms.loading")}</div>}
      {state.status === "unavailable" && (
        <div className="ftm-state ftm-state--error" role="alert">
          <p>{t("orgForms.unavailable")}</p>
          <button type="button" className="ftm-btn ohf-btn" onClick={() => load()}>{t("app.tryAgain")}</button>
        </div>
      )}
      {state.status === "ready" && state.documents.length === 0 && <p className="ftm-state">{t("orgForms.admin.empty")}</p>}
      {state.status === "ready" && state.documents.length > 0 && (
        <div className="ftm-list" role="list" aria-label={t("orgForms.listLabel")}>
          {state.documents.map((entry) => (
            <div className="ftm-card" role="listitem" key={entry.id}>
              <div className="ftm-card__icon" aria-hidden="true"><FileText size={20} /></div>
              <div className="ftm-card__main">
                <div className="ftm-card__titleline"><h3>{entry.title}</h3></div>
                <p className="ftm-card__meta">{t("orgForms.admin.meta", { version: entry.version, count: entry.clearedFieldCount })}</p>
                {entry.formKey && <TemplateKeyDetails summary={t("admin.templates.technicalDetails")} name={t("admin.templates.technicalDetailsAria", { title: entry.title })} label={t("orgForms.admin.formKeyValue", { key: entry.formKey })} />}
              </div>
              <div className="ftm-card__actions">
                <BusyButton type="button" className="ftm-btn ftm-btn--danger-quiet ohf-btn" pending={Boolean(busy)} aria-label={t("orgForms.admin.retireAria", { title: entry.title })} onClick={() => setConfirmId(entry.id)}>{t("orgForms.admin.retire")}</BusyButton>
              </div>
              {confirmId === entry.id && (
                <div className="ftm-confirm" role="group" aria-label={t("orgForms.admin.retireAria", { title: entry.title })}>
                  <p>{t("orgForms.admin.retireConfirm", { title: entry.title })}</p>
                  <div>
                    <BusyButton type="button" className="ftm-btn ftm-btn--danger ohf-btn" pending={Boolean(busy)} onClick={() => retire(entry)}>{t(busy === `retire:${entry.id}` ? "orgForms.admin.retiring" : "orgForms.admin.confirmRetire")}</BusyButton>
                    <BusyButton type="button" className="ftm-btn ohf-btn" pending={Boolean(busy)} onClick={() => setConfirmId("")}>{t("admin.cancel")}</BusyButton>
                  </div>
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      {available && api?.listArchivedOrganizationFormDocuments && (
        <div className="ohf-archived">
          <button type="button" className="ftm-btn ftm-btn--quiet ohf-btn" aria-expanded={archived.open} aria-controls="admin-organization-html-forms-archived"
            onClick={() => {
              if (!archived.open) { void loadArchived(); return; }
              archivedLoad.current += 1;
              archivedOpen.current = false;
              setArchived((current) => ({ ...current, open: false, status: current.status === "loading" || current.status === "more" ? "idle" : current.status }));
            }}>
            {t(archived.open ? "orgForms.admin.archived.hide" : "orgForms.admin.archived.show")}
          </button>
          {archived.open && (
            <div id="admin-organization-html-forms-archived" aria-busy={archived.status === "loading" || archived.status === "more"}>
              <h3>{t("orgForms.admin.archived.title")}</h3>
              <p className="ftm-help">{t("orgForms.admin.archived.sub")}</p>
              {archived.status === "loading" && <div className="ftm-state" aria-live="polite"><span className="ftm-spinner" aria-hidden="true" />{t("orgForms.admin.archived.loading")}</div>}
              {(archived.status === "unavailable" || archived.status === "denied") && (
                <div className="ftm-state ftm-state--error" role="alert">
                  <p>{t(archived.status === "denied" ? "orgForms.admin.archived.denied" : "orgForms.admin.archived.unavailable")}</p>
                  {archived.status === "unavailable" && <button type="button" className="ftm-btn ohf-btn" onClick={() => loadArchived()}>{t("app.tryAgain")}</button>}
                </div>
              )}
              {(archived.status === "ready" || archived.status === "more") && archived.items.length === 0 && <p className="ftm-state">{t("orgForms.admin.archived.empty")}</p>}
              {archived.items.length > 0 && archived.status !== "loading" && (
                <div className="ftm-list" role="list" aria-label={t("orgForms.admin.archived.title")}>
                  {archived.items.map((entry) => (
                    <div className="ftm-card" role="listitem" key={entry.id}>
                      <div className="ftm-card__icon" aria-hidden="true"><FileText size={20} /></div>
                      <div className="ftm-card__main">
                        <div className="ftm-card__titleline"><h4>{entry.title}</h4></div>
                        <p className="ftm-card__meta">{t("orgForms.admin.archived.meta", { version: entry.version, when: formatDateTimeWithZone(entry.archivedAt, lang) })}</p>
                        {entry.titleInUse && <p className="ftm-help">{t("orgForms.admin.archived.titleInUse", { title: entry.title })}</p>}
                      </div>
                      <div className="ftm-card__actions">
                        <BusyButton type="button" className="ftm-btn ohf-btn" pending={Boolean(busy)} disabled={entry.titleInUse}
                          disabledReason={t("orgForms.admin.archived.titleInUse", { title: entry.title })}
                          aria-label={t("orgForms.admin.restoreAria", { title: entry.title, version: entry.version })} onClick={() => restore(entry)}>
                          {t(busy === `restore:${entry.id}` ? "orgForms.admin.restoring" : "orgForms.admin.restore")}
                        </BusyButton>
                      </div>
                    </div>
                  ))}
                </div>
              )}
              {archived.nextCursor && archived.status !== "loading" && (
                <BusyButton type="button" className="ftm-btn ftm-btn--quiet ohf-btn" pending={archived.status === "more"} onClick={() => loadArchived(archived.nextCursor)}>{t("orgForms.admin.archived.more")}</BusyButton>
              )}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
