import { useEffect, useState } from "react";
import { useLang } from "../../lib/LanguageContext.jsx";
import { withLoadDeadline } from "../../lib/loadDeadline.js";
import { loadMemberInvitations } from "../../lib/memberApi.js";
import { ChapterAccessPanel } from "../chapterAccess/ChapterAccessPanel.jsx";
import { FormsWithoutSteward, useFormsWithoutSteward } from "../chapterAccess/FormsWithoutSteward.jsx";
import { PLANE_CARD_CLASS } from "../../lib/staffPlaneStyles.js";
import { PlaneHeader } from "../../components/PlaneHeader.jsx";
import { advisorRoleChapters } from "./advisorChapters.js";

// Three parts. 1A "Roles in the local": the Chapter access panel in its advisor mode, for
// each chapter the Advisor reaches (an organization-wide Advisor every
// chapter of the local, a chapter Advisor their own chapter).
// 3A "Your local": AdvisorLocalCard.jsx.
// 2A "Invite people": the Admin invitation form, offering the starting
// roles the invitation read names for each chapter (grantableRoles).

export { AdvisorLocalCard } from "./AdvisorLocalCard.jsx";
export { advisorInvitations, advisorRoleChapters } from "./advisorChapters.js";

export function AdvisorRoles({ client, selfId, lang, scope, initialChapter = null, chapterName = null }) {
  const { t } = useLang();
  const [revision, setRevision] = useState(0);
  const [state, setState] = useState({ phase: "loading", chapters: [] });
  const [picked, setPicked] = useState(initialChapter ?? "");
  const [saved, setSaved] = useState(0);
  const [steward, setSteward] = useState(null);
  // Only chapters this desk lists, so its button always leads somewhere.
  const waiting = useFormsWithoutSteward(client, saved);
  useEffect(() => {
    let current = true;
    if (!client) return undefined;
    setState({ phase: "loading", chapters: [] });
    withLoadDeadline(() => loadMemberInvitations(client, lang)).then((invitations) => {
      if (current) setState({ phase: "ready", chapters: advisorRoleChapters(invitations, scope) });
    }).catch(() => { if (current) setState({ phase: "error", chapters: [] }); });
    return () => { current = false; };
  }, [client, lang, revision, scope]);
  // The demo and shared-persona sessions pass no client (no live writes there);
  // the page still names itself and says why nothing can change.
  if (!client) return <><PlaneHeader chapterName={chapterName} title={t("advisor.rolesTitle")} />
    <section id="advisor-roles" className="message-section" aria-label={t("advisor.rolesTitle")}><p className="xus-note">{t("advisor.rolesUnavailable")}</p></section></>;
  const chapters = state.chapters;
  const gaps = { ...waiting, rows: waiting.rows.filter((row) => chapters.some((chapter) => chapter.id === row.chapterId)) };
  const chapterId = chapters.some((chapter) => chapter.id === picked) ? picked : chapters[0]?.id ?? "";
  return <><PlaneHeader chapterName={chapterName} title={t("advisor.rolesTitle")} />
  <section id="advisor-roles" className="advisor-roles-page" aria-label={t("advisor.rolesTitle")} aria-busy={state.phase === "loading"}>
    <div className="message-section">
    {state.phase === "loading" && <p className="xus-note" role="status">{t("advisor.rolesLoading")}</p>}
    {state.phase === "error" && <div role="alert"><p className="xus-note xus-note--error">{t("advisor.rolesError")}</p>
      <button type="button" className="xus-btn" onClick={() => setRevision((value) => value + 1)}>{t("advisor.rolesRetry")}</button></div>}
    {state.phase === "ready" && !chapters.length && <p className="xus-note">{t("advisor.rolesNone")}</p>}
    {chapters.length > 1 && <label className={`${PLANE_CARD_CLASS} xus-field advisor-roles-chapter`}>{t("advisor.rolesChapter")}
      <select className="xus-input" value={chapterId} onChange={(event) => { setPicked(event.target.value); setSteward(null); }}>
        {chapters.map((chapter) => <option key={chapter.id} value={chapter.id}>{chapter.name}</option>)}
      </select></label>}
    {chapters.length === 1 && <p className="xus-note">{t("advisor.rolesChapter")}: {chapters[0].name}</p>}
    </div>
    {chapterId && <ChapterAccessPanel key={chapterId} client={client} chapterId={chapterId} chapterName={chapters.find((chapter) => chapter.id === chapterId)?.name} mode="advisor" selfId={selfId}
      onSaved={() => setSaved((value) => value + 1)} startSteward={steward}
      lead={(busy) => <FormsWithoutSteward advisor busy={busy} gaps={gaps} onChoose={(row) => { setPicked(row.chapterId); setSteward({}); }} />} />}
  </section></>;
}
