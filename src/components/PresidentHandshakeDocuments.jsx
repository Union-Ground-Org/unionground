import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { HandshakeDocumentsCard } from "./ChapterLifecycleAdmin.jsx";
import { loadChapterLifecycleAdmin } from "../lib/chapterLifecycleApi.js";
import { useViewerTimeZone } from "../lib/groupTimeZones.js";
import { useLang } from "../lib/LanguageContext.jsx";
import { PLANE_CARD_CLASS } from "../lib/staffPlaneStyles.js";
import { WorkspaceStatusState } from "./WorkspaceStatusState.jsx";

// The President's own page for sharing a published chapter document into an
// active handshake with another chapter or office (/m/vp/handshake-documents).
// It reuses the Admin card. The database lets every chapter staff grant,
// the President's included, read the chapter's handshakes and their timeline
// (chapter_handshakes_read_participant and the events and documents policies)
// and share a document (share_chapter_handshake_document). Requesting a union
// binding and setting up connections stay on the Admin page: those RPCs admit
// the admin role only, so this page offers neither.
//
// A chapter switch fences the page (the review): `share` is App's
// write through the chapter write fence, which refuses to start while a
// switch is pending and makes the switch wait for a share already sent. While
// `chapterTransition` is set the form is not shown and any read in flight is
// dropped; the page reads again only once the switch has committed the new
// chapter (App clears the transition after the profile read confirms it).
export function PresidentHandshakeDocuments({ client, share = null, chapterTransition = null, onRetryChapter = null }) {
  const { t } = useLang();
  const [lifecycle, setLifecycle] = useState(null);
  const viewerZone = useViewerTimeZone(lifecycle?.chapterId);
  const [failed, setFailed] = useState(false);
  const [refreshFailed, setRefreshFailed] = useState(false);
  const [notice, setNotice] = useState("");
  const generation = useRef(0);
  const blocked = Boolean(chapterTransition);
  const load = useCallback(async ({ refresh = false } = {}) => {
    if (!client?.rpc) return;
    const mine = ++generation.current;
    if (refresh) setRefreshFailed(false);
    else setFailed(false);
    try {
      const next = await loadChapterLifecycleAdmin(client);
      if (mine !== generation.current) return;
      setLifecycle(next);
    } catch {
      if (mine !== generation.current) return;
      // After a share, a failed read keeps the page and its receipt: the
      // document was shared, only the list is out of date.
      if (refresh) setRefreshFailed(true);
      else setFailed(true);
    }
  }, [client]);
  useEffect(() => {
    if (blocked) {
      generation.current += 1;
      setLifecycle(null);
      setFailed(false);
      setRefreshFailed(false);
      setNotice("");
      return;
    }
    void load();
  }, [blocked, load]);
  const refresh = useCallback(() => load({ refresh: true }), [load]);
  const api = useMemo(() => (client?.rpc && share ? { shareHandshakeDocument: share } : null), [client, share]);

  const card = (body) => <article id="vp-handshake-documents" className={`${PLANE_CARD_CLASS} xus-card role-section-target`} tabIndex="-1">
    <div className="xus-cardbody">{body}</div>
  </article>;

  // Only the in-memory demo has no data client here (App passes none when
  // fixtureDemo): it has no chapter handshakes, so the page says why it cannot
  // open and gives the way back (area 5).
  // The state block is its own card, so it is not wrapped in the page card.
  if (!client?.rpc) return <div id="vp-handshake-documents" className="role-section-target" tabIndex="-1">
    <WorkspaceStatusState headingLevel={2} title={t("vp.handshakeDocumentsUnavailableTitle")}
      body={t("vp.handshakeDocumentsUnavailable")} links={[{ label: t("vp.handshakeDocumentsBackToDesk", { page: t("vp.title") }), path: "/m/vp" }]} />
  </div>;
  // A signed-in session without the fenced share write (App always passes it
  // today) is not the demo: it says sharing is unavailable, not "practice demo".
  if (!api) return card(<p className="xus-note" role="status">{t("vp.handshakeDocumentsNoShare")}</p>);
  if (blocked) {
    return card(chapterTransition === "error" ? <>
      <p className="xus-note xus-note--error" role="alert">{t("vp.handshakeDocumentsChapterUnconfirmed")}</p>
      {onRetryChapter && <div className="xus-btnrow"><button type="button" className="xus-btn" onClick={onRetryChapter}>{t("app.tryAgain")}</button></div>}
    </> : <p className="xus-note" role="status" aria-busy="true">{t("vp.handshakeDocumentsSwitching")}</p>);
  }
  if (failed) {
    return card(<>
      <p className="xus-note xus-note--error" role="alert">{t("vp.handshakeDocumentsLoadFailed")}</p>
      <div className="xus-btnrow"><button type="button" className="xus-btn" onClick={() => void load()}>{t("app.tryAgain")}</button></div>
    </>);
  }
  if (!lifecycle) {
    return <p className="xus-note" role="status" aria-busy="true">{t("vp.handshakeDocumentsLoading")}</p>;
  }
  if (!lifecycle.chapterId) return card(<p className="xus-note">{t("admin.chapterLifecycle.noChapter")}</p>);
  return <>
    {notice && <p className="xus-note" role="status">{notice}</p>}
    {refreshFailed && <div className="xus-note xus-note--error" role="alert">
      <p>{t("vp.handshakeDocumentsRefreshFailed")}</p>
      <div className="xus-btnrow"><button type="button" className="xus-btn" onClick={() => void refresh()}>{t("app.tryAgain")}</button></div>
    </div>}
    <HandshakeDocumentsCard id="vp-handshake-documents" lifecycle={lifecycle} organization={null} timeZone={viewerZone} api={api} reload={refresh} onNotice={setNotice} />
  </>;
}
