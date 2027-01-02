import { useCallback, useEffect, useRef, useState } from "react";
import { BusyButton, BusySelect, BusyFieldset } from "./BusyControls.jsx";
import { runBusyWrite } from "../lib/busyWrite.js";
import { useKeptAgain, useKeptForm } from "../lib/keptDrafts.jsx";
import { useLang } from "../lib/LanguageContext.jsx";
import { withLoadDeadline } from "../lib/loadDeadline.js";
import { loadChapterBudgetAccess, loadChapterBudgets, saveChapterBudget, setChapterBudgetOffice } from "../lib/memberApi.js";
import { isConflictRefusalCode } from "../lib/memberApiError.js";
import { rpcRefusalKey } from "../lib/rpcErrorText.js";
import { isOfflineError } from "../lib/outbox.js";
import "../lib/i18n/features/chapterBudgetStrings.js";
import { currencyMinorDigits, formatMoneyAmount } from "../lib/money.js";
import { useOrganizationCurrency } from "../lib/organizationCurrency.js";
import { OrganizationCurrencyRequired } from "./OrganizationCurrencyRequired.jsx";
import SpokenMessage from "./SpokenMessage.jsx";

// save_chapter_budget accepts 1 to 100 line items.
const MAX_BUDGET_LINES = 100;
const blankLine = () => ({ name: "", planned: 0, actual: 0 });
const blankBudget = () => ({ title: "", period_start: "", period_end: "", notes: "", items: [blankLine()] });

const BUDGET_SAVE_REFUSALS = new Map([
  ["42501:budget office required", "budget.officeRefused"],
  ["42501:budget writes belong to an Admin or the Treasurer", "budget.writerRefused"],
  ["22023:invalid budget amount", "budget.amountRefused"],
  ["22023:invalid budget item", "budget.itemRefused"],
]);

function budgetSaveFailureKey(error) {
  if (isConflictRefusalCode(error?.code)) return "budget.conflict";
  const reply = typeof error?.message === "string" ? error.message.replace(/^[^:\r\n]+: /u, "") : "";
  if (error?.code === "42501" && /mfa required/i.test(reply)) return "rpcError.authenticationRequired";
  const fallback = isOfflineError(error, null) ? "offline.unconfirmed" : "budget.saveFailed";
  return BUDGET_SAVE_REFUSALS.get(`${error?.code}:${reply}`) ?? rpcRefusalKey(error, fallback);
}

// The parent keys this panel by identity, organization and chapter. Every RPC
// also binds that scope: old writes cannot land in a newly selected chapter.
function ChapterBudgetPanelBody({ client, scope, canAuthor = true, writerHat = true }) {
  const { t, lang } = useLang();
  // Budget lines are in the organization's currency.
  const organizationCurrency = useOrganizationCurrency();
  const currency = { format: (value) => formatMoneyAmount(value, organizationCurrency, lang) };
  const [access, setAccess] = useState(null);
  const [budgets, setBudgets] = useState([]);
  const [page, setPage] = useState(0);
  const [memberPage, setMemberPage] = useState(0);
  const [editor, setEditor] = useState(null);
  // A budget being written stays over a menu press (keptDrafts.jsx). It keeps
  // the revision it was opened at, so a newer budget is never written over.
  const base = useRef("");
  const outcome = useRef(/** @type {{failure:string|null}} */ ({ failure: null }));
  const openEditor = (budget) => { base.current = JSON.stringify(budget); outcome.current = { failure: null }; setEditor(budget); };
  const kept = useKeptForm(`budget:${scope.chapterId}`, {
    read: () => (editor && JSON.stringify(editor) !== base.current ? { editor, base: base.current, outcome: outcome.current } : null),
    restore: (value) => { base.current = value.base; outcome.current = value.outcome; setEditor(value.editor); if (value.outcome.failure) setEditorError(t(value.outcome.failure)); },
    label: (value) => (value.editor.title.trim() ? t("leave.quoted", { text: value.editor.title.trim() }) : t("leave.budget")),
    reset: () => { setEditor(null); setEditorError(null); },
  });
  const [busy, setBusy] = useState(null);
  // Synchronous write lock (#8435): refuses a second activation before
  // React commits the busy state.
  const busyWriteRef = useRef(new Set());
  const [loading, setLoading] = useState(true);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [editorError, setEditorError] = useState(null);
  const generation = useRef(0);
  const live = useRef(true);
  const scopeOrg = scope.organizationId;
  const scopeChapter = scope.chapterId;
  useEffect(() => { live.current = true; return () => { live.current = false; generation.current += 1; }; }, []);
  const refresh = useCallback(async () => {
    const current = ++generation.current;
    setLoading(true); setError(""); setAccess(null); setBudgets([]);
    try {
      const bound = { organizationId: scopeOrg, chapterId: scopeChapter };
      let next;
      try {
        // Both reads are bounded like the shell, so "Loading budget access…"
        // ends in the error line with Refresh rather than waiting
        // indefinitely (REQ-UG-PAGE-LOADING-STALLS-20261030).
        next = await withLoadDeadline(loadChapterBudgetAccess(client, bound, memberPage));
      } catch (failure) {
        // The web deployment can precede the hosted budget migration.
        if (failure?.code === "PGRST202" || failure?.code === "42883") return;
        throw failure;
      }
      // The server says who can save. Until its answer carries that, the
      // role on screen decides: Admin and Treasurer save, everyone else reads.
      next = { ...next, canWrite: typeof next.canWrite === "boolean" ? next.canWrite : writerHat, canRead: next.canRead && (canAuthor || next.legacyRead === true), canAssign: next.canAssign && canAuthor };
      const rows = next.canRead ? await withLoadDeadline(loadChapterBudgets(client, bound, page)) : [];
      if (current === generation.current && live.current) { setAccess(next); setBudgets(rows); }
    } catch { if (current === generation.current && live.current) setError(t("budget.failed")); }
    finally { if (current === generation.current && live.current) setLoading(false); }
  }, [client, scopeOrg, scopeChapter, page, memberPage, t, canAuthor, writerHat]);
  const drawn = useRef(false);
  useEffect(() => {
    if (!drawn.current) { drawn.current = true; return; } // the first time, kept words may be back already
    setEditor(null); setEditorError(null);
  }, [client, scopeOrg, scopeChapter, canAuthor]);
  useEffect(() => { refresh(); return () => { generation.current += 1; }; }, [refresh]);
  useKeptAgain("budget:", ({ done }) => { if (done) void refresh(); });

  function mutate(action, saved, target = "office") {
    return runBusyWrite(busyWriteRef, "budget", () => mutateNow(action, saved, target));
  }

  async function mutateNow(action, saved, target) {
    if (busy) return;
    setBusy(target); setError(""); setEditorError(null); setMessage("");
    try {
      await action();
      if (!live.current) return;
      saved?.(); setMessage(t("budget.saved")); await refresh();
    } catch (failure) {
      if (target === "editor") outcome.current.failure = budgetSaveFailureKey(failure);
      if (live.current) {
        const reportFailure = target === "editor" ? setEditorError : setError;
        reportFailure(t(budgetSaveFailureKey(failure)));
      }
    } finally { if (live.current) setBusy(null); }
  }

  if (!loading && !error && !access?.canRead && !access?.canAssign) return null;
  const disabled = Boolean(busy) || loading || kept.saving;
  return <section className="chapter-budget" aria-label={t("budget.title")}>
    <h2>{t("budget.title")}</h2>
    {loading && <p role="status">{t("budget.loading")}</p>}
    {error && <p role="alert">{error}</p>}
    {message && <SpokenMessage>{message}</SpokenMessage>}
    {/* Always here, so a screen reader hears it when a refresh takes Save away. */}
    <div role="status">{access?.canRead && !access.canWrite && <p>{t("budget.readOnly")}</p>}</div>
    <BusyButton type="button" className="outline-pill" pending={disabled} onClick={refresh}>{t("budget.refresh")}</BusyButton>
    {access?.canAssign && <details>
      <summary>{t("budget.access")}</summary><p>{t("budget.accessHelp")}</p>
      {(access.members || []).slice(0, 20).map((member) => <OfficeRow key={member.id} member={member} pending={disabled} t={t}
        onSave={(office) => mutate(() => setChapterBudgetOffice(client, scope, member.id, office))} />)}
      <Pager page={memberPage} next={(access.members || []).length > 20} pending={disabled} setPage={setMemberPage} t={t} />
    </details>}
    {access?.canRead && <>
      <p>{t("budget.privacy")}</p>
      {access.canWrite && !editor && <BusyButton type="button" className="outline-pill" pending={disabled} onClick={() => openEditor(blankBudget())}>{t("budget.new")}</BusyButton>}
      {editor && <BudgetEditor key={editor.id || "new"} draft={editor} setDraft={setEditor} pending={disabled} saving={busy === "editor"} canSave={access.canWrite} failure={editorError} t={t}
        onCancel={() => kept.leave(() => { setEditor(null); setEditorError(null); })} onSave={(budget) => mutate(async () => {
          outcome.current.failure = null;
          await kept.save(() => saveChapterBudget(client, scope, budget));
          kept.forget();
        }, () => {
          // A new budget lists first, so return there instead of a later page.
          setEditor(null); if (!budget.id) setPage(0);
        }, "editor")} />}
      {!budgets.length && <p>{t("budget.empty")}</p>}
      {budgets.slice(0, 20).map((budget) => <article key={budget.id}>
        <h3>{budget.title}</h3><p>{budget.period_start} – {budget.period_end}</p>
        <p className="chapter-budget__notes">{budget.notes}</p>
        <ol>{budget.items.map((line, index) => <li key={index}>
          <strong>{line.name}</strong> · {t("budget.planned", { currency: organizationCurrency })}: {currency.format(line.planned)} · {t("budget.actual", { currency: organizationCurrency })}: {currency.format(line.actual)}
        </li>)}</ol>
        {access.canWrite && <BusyButton type="button" className="outline-pill" pending={disabled} disabled={Boolean(editor)} disabledReason={t("budget.editorOpen")} onClick={() => { setError(""); setMessage(""); openEditor({ ...budget, items: budget.items.map((line) => ({ ...line })) }); }}>{t("budget.edit", { title: budget.title })}</BusyButton>}
      </article>)}
      <Pager page={page} next={budgets.length > 20} pending={disabled} disabled={Boolean(editor)} setPage={setPage} t={t} />
    </>}
  </section>;
}

function Pager({ page, next, pending, disabled = false, setPage, t }) {
  if (page === 0 && !next) return null;
  return <div className="chapter-budget__actions">
    <span className="chapter-budget__action"><BusyButton type="button" className="outline-pill" pending={pending} disabled={disabled || page === 0} disabledReason={t(disabled ? "budget.editorOpen" : "budget.firstPage")} onClick={() => setPage(page - 1)}>{t("budget.previous")}</BusyButton></span>
    <span className="chapter-budget__action"><BusyButton type="button" className="outline-pill" pending={pending} disabled={disabled || !next} disabledReason={t(disabled ? "budget.editorOpen" : "budget.lastPage")} onClick={() => setPage(page + 1)}>{t("budget.next")}</BusyButton></span>
  </div>;
}
function OfficeRow({ member, pending, t, onSave }) {
  const [office, setOffice] = useState(member.office || "");
  useEffect(() => { setOffice(member.office || ""); }, [member.office]);
  return <div className="chapter-budget__office">
    <label>{t("budget.officeFor", { name: member.name })}
      <BusySelect pending={pending} value={office} onChange={(event) => setOffice(event.target.value)}>
        {["", "treasurer", "secretary_treasurer", "secretary"].map((key) => <option key={key} value={key}>{t(`budget.office.${key || "none"}`)}</option>)}
      </BusySelect>
    </label>
    <BusyButton type="button" className="outline-pill" pending={pending} disabled={office === (member.office || "")} disabledReason={t("budget.assignNoChange")} onClick={() => onSave(office)}>{t("budget.assign", { name: member.name })}</BusyButton>
  </div>;
}
function BudgetEditor({ draft, setDraft, pending, saving, canSave, failure, t, onCancel, onSave }) {
  const organizationCurrency = useOrganizationCurrency();
  // follow-up: a budget line takes the currency's own
  // smallest unit (whole yen, cents of a dollar), so what is saved is what the
  // list shows. The server check comes, which makes the budget save
  // name its currency.
  const digits = currencyMinorDigits(organizationCurrency);
  const step = digits === 0 ? "1" : "0.01";
  const bound = digits === 0 ? "9999999999" : "9999999999.99";
  const toUnit = (value) => Number(Number(value).toFixed(digits));
  function field(key, value) { setDraft((current) => ({ ...current, [key]: value })); }
  function lineField(index, key, value) {
    setDraft((current) => ({ ...current, items: current.items.map((line, i) => i === index ? { ...line, [key]: value } : line) }));
  }
  function submit(event) {
    event.preventDefault();
    if (!pending && canSave) onSave({ ...draft, currency: organizationCurrency, items: draft.items.map((line) => ({ ...line, name: line.name.trim(), planned: toUnit(line.planned), actual: toUnit(line.actual) })) });
  }
  return <form onSubmit={submit} aria-label={t("budget.editor")}>
    <BusyFieldset pending={pending}>
      <legend>{t("budget.editor")}</legend>
      <label>{t("budget.name")}<input required maxLength={160} value={draft.title} onChange={(event) => field("title", event.target.value)} /></label>
      <label>{t("budget.start")}<input required type="date" value={draft.period_start} onChange={(event) => field("period_start", event.target.value)} /></label>
      <label>{t("budget.end")}<input required type="date" min={draft.period_start} value={draft.period_end} onChange={(event) => field("period_end", event.target.value)} /></label>
      <label>{t("budget.notes")}<textarea maxLength={4000} value={draft.notes} onChange={(event) => field("notes", event.target.value)} /></label>
      {draft.items.map((line, index) => <fieldset key={index}>
        <legend>{t("budget.line", { number: index + 1 })}</legend>
        <label>{t("budget.itemName")}<input required maxLength={160} value={line.name} onChange={(event) => lineField(index, "name", event.target.value)} /></label>
        {["planned", "actual"].map((key) => <label key={key}>{t(`budget.${key}`, { currency: organizationCurrency })}<input required type="number" step={step} min={`-${bound}`} max={bound} value={line[key]} onChange={(event) => lineField(index, key, event.target.value)} /></label>)}
        <BusyButton type="button" className="outline-pill outline-pill--destructive" disabled={draft.items.length === 1} disabledReason={t("budget.lastLine")} onClick={() => field("items", draft.items.filter((_, i) => i !== index))}>{t("budget.removeLine", { number: index + 1 })}</BusyButton>
      </fieldset>)}
      <BusyButton type="button" className="outline-pill" disabled={draft.items.length >= MAX_BUDGET_LINES} disabledReason={t("budget.lineLimit", { limit: MAX_BUDGET_LINES })} onClick={() => field("items", [...draft.items, blankLine()])}>{t("budget.addLine")}</BusyButton>
      <div className="chapter-budget__actions">{canSave && <button type="submit" className="outline-pill">{t(saving ? "budget.saving" : "budget.save")}</button>}
        <button type="button" className="outline-pill" onClick={onCancel}>{t("budget.cancel")}</button></div>
    </BusyFieldset>
    {failure && <p role="alert">{failure}</p>}
  </form>;
}

// Shown only once the organization's currency is known.
export function ChapterBudgetPanel(props) {
  return <OrganizationCurrencyRequired><ChapterBudgetPanelBody {...props} /></OrganizationCurrencyRequired>;
}
