import { useRef, useState } from "react";
import { BusyButton } from "../../components/BusyControls.jsx";
import { useOrganizationTranslator } from "../../lib/LanguageContext.jsx";
import { runBusyWrite } from "../../lib/busyWrite.js";
import { qaFailureText } from "./copy.js";

// One author's archive (questions, or replies): a toggle that
// opens a paged list, each row with its own Restore. `load` reads a page,
// `rowsOf` takes the rows out of a page, and `label` names a row for its line
// and its Restore button.
function QaArchiveList({ lang, id: listId, copy, load: readPage, rowsOf, label, onRestore }) {
  const t = useOrganizationTranslator(lang);
  const toggle = useRef(null);
  const locks = useRef(new Set());
  const [open, setOpen] = useState(false);
  const [rows, setRows] = useState([]);
  const [cursor, setCursor] = useState(null);
  const [failedPage, setFailedPage] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);

  function run(action) {
    return runBusyWrite(locks, "archive", async () => {
      setError(null);
      setBusy(true);
      try {
        await action();
      } finally {
        setBusy(false);
      }
    });
  }

  function load(page = null) {
    return run(async () => {
      const result = await readPage(page ?? undefined);
      if (!result.ok) {
        const keepPage = page && !["forbidden", "mfa_required", "membership_revoked"].includes(result.code);
        if (!keepPage) {
          setRows([]);
          setCursor(null);
        }
        setFailedPage({ cursor: keepPage ? page : null });
        setError(qaFailureText(lang, result, t));
        return;
      }
      const found = rowsOf(result.value);
      setRows((current) => page ? [
        ...current, ...found.filter((item) => !current.some((row) => row.id === item.id)),
      ] : found);
      setCursor(result.value.nextCursor);
      setFailedPage(null);
    });
  }

  function restore(rowId, opener) {
    return run(async () => {
      const result = await onRestore(rowId);
      if (!result.ok) {
        if (["forbidden", "mfa_required", "membership_revoked"].includes(result.code)) {
          setRows([]);
          setCursor(null);
          setFailedPage({ cursor: null });
          if (opener === document.activeElement) toggle.current?.focus();
        }
        // A refusal of this one row (the reply's author no longer
        // holds the role or membership it needs) keeps every row and says why.
        setError(result.code === "restore_forbidden" && copy.restoreForbidden
          ? t(copy.restoreForbidden)
          : qaFailureText(lang, result, t, "writeUnconfirmed"));
        return;
      }
      if (opener === document.activeElement) toggle.current?.focus();
      setRows((current) => current.filter((row) => row.id !== rowId));
    });
  }

  return (
    <div>
      <BusyButton
        ref={toggle}
        type="button"
        className="qa-control"
        pending={busy}
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        onClick={() => {
          if (open) {
            setOpen(false);
            return;
          }
          setOpen(true);
          setRows([]);
          setCursor(null);
          setFailedPage(null);
          load();
        }}
      >
        {t(copy.title)}
      </BusyButton>
      {open && (
        <section id={listId} aria-label={t(copy.title)}>
          {error && <p className="bevoice-composer__note" role="alert">{error}</p>}
          {busy && rows.length === 0 && <p className="bevoice-composer__note" role="status">{t("qa.loading")}</p>}
          {!busy && !error && rows.length === 0 && !cursor && <p className="bevoice-composer__note">{t(copy.empty)}</p>}
          <ul className="qa-results">
            {rows.map((row) => (
              <li key={row.id} className="qa-detail__reply">
                {label.line(row, t)}
                <BusyButton
                  type="button"
                  className="qa-control"
                  pending={busy}
                  aria-label={t(copy.restoreNamed, label.name(row))}
                  onClick={(event) => restore(row.id, event.currentTarget)}
                >
                  {t("qaArchive.restore")}
                </BusyButton>
              </li>
            ))}
          </ul>
          {failedPage ? (
            <BusyButton type="button" className="qa-control" pending={busy} onClick={() => load(failedPage.cursor)}>
              {t("qa.retry")}
            </BusyButton>
          ) : cursor && (
            <BusyButton type="button" className="qa-control" pending={busy} onClick={() => load(cursor)}>
              {t(copy.more)}
            </BusyButton>
          )}
        </section>
      )}
    </div>
  );
}

const QUESTION_COPY = Object.freeze({
  title: "qaArchive.title", empty: "qaArchive.empty", restoreNamed: "qaArchive.restoreNamed", more: "qaArchive.more",
});
const QUESTION_LABEL = Object.freeze({
  name: (row) => ({ title: row.title }),
  line: (row) => <span>{row.title}</span>,
});

export function QaQuestionArchive({ api, lang, onRestore }) {
  return <QaArchiveList lang={lang} id="qa-archived-questions" copy={QUESTION_COPY}
    load={(page) => api.listArchivedQuestions(page)} rowsOf={(value) => value.questions}
    label={QUESTION_LABEL} onRestore={onRestore} />;
}

// An author's archived replies. Each row names the
// question it belongs to and shows the start of the reply, since one person
// may archive several replies under one question.
const REPLY_COPY = Object.freeze({
  title: "qaReplyArchive.title", empty: "qaReplyArchive.empty", restoreNamed: "qaReplyArchive.restoreNamed", more: "qaReplyArchive.more",
  restoreForbidden: "qaReplyArchive.restoreForbidden",
});
// Several archived replies can sit under one question, so each Restore names
// the start of its reply as well as the question.
const REPLY_LABEL = Object.freeze({
  name: (row) => ({ title: row.questionTitle, excerpt: [...row.excerpt].slice(0, 60).join("") }),
  line: (row, t) => <span>{t("qaReplyArchive.under", { title: row.questionTitle })} <q>{row.excerpt}</q></span>,
});

export function QaReplyArchive({ api, lang, onRestore }) {
  return <QaArchiveList lang={lang} id="qa-archived-replies" copy={REPLY_COPY}
    load={(page) => api.listArchivedReplies(page)} rowsOf={(value) => value.replies}
    label={REPLY_LABEL} onRestore={onRestore} />;
}
