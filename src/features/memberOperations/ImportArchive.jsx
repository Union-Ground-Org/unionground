import { useEffect, useId, useRef, useState } from "react";
import { BusyButton } from "../../components/BusyControls.jsx";
import { withLoadDeadline } from "../../lib/loadDeadline.js";
import { rpcRefusalKey } from "../../lib/rpcErrorText.js";

export function ImportArchive({ actor, adapter, busy, commit, isCurrent, onNotice, onRestored, practice, reload, t }) {
  const heading = useRef(null);
  const titleId = useId();
  const helpId = useId();
  const mounted = useRef(false);
  const [request, setRequest] = useState({ cursor: null });
  const [result, setResult] = useState(null);
  const current = result?.request === request && result?.adapter === adapter ? result : null;
  const tr = (key) => t(`memberOperations.imports.${key}`);

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  useEffect(() => {
    let active = true;
    withLoadDeadline(() => adapter.listArchivedImports(actor, request.cursor)).then(
      (page) => {
        if (!active || !isCurrent()) return;
        setResult(Array.isArray(page?.items) ? { request, adapter, page } : { request, adapter });
      },
      () => { if (active && isCurrent()) setResult({ request, adapter }); },
    );
    return () => { active = false; };
  }, [actor, adapter, isCurrent, request]);

  function showPage(cursor) {
    heading.current?.focus();
    setRequest({ cursor });
  }

  function restore(batch) {
    if (!isCurrent()) return;
    if (practice) {
      onNotice(tr("restorePractice"));
      return;
    }
    return commit(() => adapter.restoreImport(actor, batch), tr("restored"), async (receipt) => {
      if (receipt?.id !== batch.id || receipt?.state !== "uploaded") throw new Error("Import restore not confirmed");
      await reload();
      if (mounted.current && isCurrent()) onRestored();
    }, (_message, error) => {
      // An unconfirmed restore may still have run (its answer
      // can be lost), so the Imports list is read again either way (load
      // reports its own failure as the page state).
      void reload();
      if (error?.code === "55000") {
        if (mounted.current) showPage(null);
        onNotice(tr("restoreChanged"));
      } else {
        onNotice(t(rpcRefusalKey(error, "memberOperations.imports.restoreUnconfirmed")));
      }
    });
  }

  return <section className="member-operations-section" aria-labelledby={titleId}>
    <h4 id={titleId} ref={heading} tabIndex={-1}>{tr("archiveHeading")}</h4>
    <p id={helpId} className="member-operations-note">{tr("archiveHelp")}</p>
    {!current ? <p role="status">{tr("archiveLoading")}</p> : !current.page ? <>
      <p className="member-operations-error" role="alert">{tr("archiveLoadFailed")}</p>
      <button type="button" className="member-operations-secondary" onClick={() => showPage(request.cursor)}>
        {t("memberOperations.state.tryAgain")}
      </button>
    </> : <>
      {current.page.items.length === 0 && <p className="member-operations-empty">{tr("archiveEmpty")}</p>}
      {current.page.items.map((batch) => <article className="member-operations-card" key={batch.id}>
        <div className="member-operations-heading">
          <div><h4>{batch.filename}</h4><p>{tr(`kind.${batch.kind}`)}</p></div>
          <BusyButton type="button" className="member-operations-secondary" pending={busy} aria-describedby={helpId}
            onClick={() => restore(batch)}>{tr("restore")}</BusyButton>
        </div>
      </article>)}
      {(request.cursor || current.page.nextCursor) && <div className="member-operations-actions">
        {request.cursor && <BusyButton type="button" pending={busy} onClick={() => showPage(null)}>{tr("newestArchived")}</BusyButton>}
        {current.page.nextCursor && <BusyButton type="button" pending={busy}
          onClick={() => showPage(current.page.nextCursor)}>{tr("loadOlder")}</BusyButton>}
      </div>}
    </>}
  </section>;
}
