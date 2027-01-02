import { useEffect, useRef, useState } from "react";
import { BusyButton } from "../../components/BusyControls.jsx";
import { spaceName } from "../../lib/bilingualContent.js";
import { listArchivedChapterSpaces, SPACE_ARCHIVE_PAGE_SIZE } from "../../lib/chapterSpaceArchive.js";
import { withLoadDeadline } from "../../lib/loadDeadline.js";

export function ArchivedSpacesPanel({ client, chapterId, previewRows, onRestore, t, lang }) {
  const [page, setPage] = useState(1);
  const [revision, setRevision] = useState(0);
  const [loaded, setLoaded] = useState(null);
  const [feedback, setFeedback] = useState(null);
  const [busy, setBusy] = useState(null);
  const restoring = useRef(false);
  const mounted = useRef(false);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);

  useEffect(() => {
    if (!client) return undefined;
    let current = true;
    withLoadDeadline(listArchivedChapterSpaces(client, chapterId, page)).then(
      (value) => { if (current) setLoaded({ client, page, revision, ...value }); },
      () => { if (current) setLoaded({ client, page, revision, error: true }); },
    );
    return () => { current = false; };
  }, [client, chapterId, page, revision]);

  const start = (page - 1) * SPACE_ARCHIVE_PAGE_SIZE;
  const result = client
    ? (loaded?.client === client && loaded.page === page && loaded.revision === revision ? loaded : null)
    : { spaces: previewRows.slice(start, start + SPACE_ARCHIVE_PAGE_SIZE), hasMore: previewRows.length > start + SPACE_ARCHIVE_PAGE_SIZE };
  function retry() { setRevision((current) => current + 1); }

  async function restore(space) {
    if (restoring.current) return;
    restoring.current = true;
    setBusy(space.id);
    setFeedback(null);
    try {
      await onRestore(space);
      if (!mounted.current) return;
      setFeedback({ restored: true });
      if (result.spaces.length === 1 && page > 1) setPage(page - 1);
      retry();
    } catch {
      if (mounted.current) setFeedback({ restored: false });
    } finally {
      restoring.current = false;
      if (mounted.current) setBusy(null);
    }
  }

  return <div className="hub2-card">
    {feedback?.restored && <p role="status">{t("hub.spaceRestored")}</p>}
    {feedback?.restored === false && <p role="alert">{t("hub.spaceRestoreFailed")}</p>}
    {!result ? <p role="status">{t("hub.spaceArchiveLoading")}</p> : result.error ? <>
      <p role="alert">{t("hub.spaceArchiveLoadFailed")}</p>
      <button type="button" className="hub2-btn hub2-btn--ghost" onClick={retry}>{t("app.tryAgain")}</button>
    </> : <>
      {result.spaces.length === 0 && <p>{t("hub.spaceArchiveEmpty")}</p>}
      {result.spaces.map((space) => {
        const name = spaceName(space, lang);
        return <div key={space.id} className="hub2-card__foot">
          <span>{name}</span>
          <BusyButton type="button" className="hub2-btn hub2-btn--ghost" pending={busy === space.id}
            disabled={busy !== null && busy !== space.id} disabledReason={t("hub.spaceRestoreBusy")}
            aria-label={t("hub.restoreSpaceNamed", { name })} onClick={() => restore(space)}>{t("hub.restoreSpace")}</BusyButton>
        </div>;
      })}
    </>}
    {(page > 1 || result?.hasMore) && <nav className="hub2-card__foot" aria-label={t("hub.spaceArchive")}>
      {page > 1 && <button type="button" className="hub2-btn hub2-btn--ghost" onClick={() => setPage(page - 1)}>{t("workspace.previous")}</button>}
      {result?.hasMore && <button type="button" className="hub2-btn hub2-btn--ghost" onClick={() => setPage(page + 1)}>{t("workspace.next")}</button>}
    </nav>}
  </div>;
}
