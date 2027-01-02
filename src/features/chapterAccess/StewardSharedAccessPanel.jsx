import { useEffect, useRef, useState } from "react";
import { useLang } from "../../lib/LanguageContext.jsx";
import { templateFromDbRow } from "../../lib/formTemplates.js";
import { withLoadDeadline } from "../../lib/loadDeadline.js";
import { READ_STATES, readResult } from "../../lib/readResult.js";
import { FormAnswerReview } from "../../components/FormAnswerReview.jsx";
import { PlaneGroupDirectory } from "./StewardGroupDirectory.jsx";
import "./chapterAccess.css";

export function StewardSharedAccessPanel({ api }) {
  return <>
    <SharedAccessContents api={api} />
    <PlaneGroupDirectory api={api} />
  </>;
}

function SharedAccessContents({ api }) {
  const { t, lang } = useLang();
  const [state, setState] = useState(null);
  const [revision, setRevision] = useState(0);
  const generation = useRef(0);
  useEffect(() => {
    const current = ++generation.current;
    setState(null);
    Promise.all([
      readResult(() => withLoadDeadline(() => api.sharedDrafts())),
      readResult(() => withLoadDeadline(() => api.privateGrievances())),
    ]).then(([drafts, cases]) => {
      if (current === generation.current) setState({ drafts, cases });
    });
    return () => { generation.current += 1; };
  }, [api, revision]);
  // REQ-UG-APPOINTMENTS-EMPTY-STATE-20261102: this section sits above
  // every steward page, so it speaks only when something is shared or the
  // read failed; a loading or empty section no longer leads the page.
  if (!state) return null;
  const { drafts, cases } = state;
  if (drafts.state === READ_STATES.empty && cases.state === READ_STATES.empty) return null;
  const draftsFailed = drafts.state === READ_STATES.failed;
  const casesFailed = cases.state === READ_STATES.failed;
  return <section className="institutional-section chapter-access" aria-label={t("access.sharedDrafts")}>
    <h3>{t("access.sharedDrafts")}</h3>
    {(draftsFailed || casesFailed) && <p role="alert">
      {draftsFailed && <>{t("access.sharedDraftsLoadError")} </>}
      {casesFailed && <>{t("access.privateCasesLoadError")} </>}
      <button type="button" onClick={() => setRevision((value) => value + 1)}>{t("access.retry")}</button>
    </p>}
    {drafts.state === READ_STATES.empty && cases.state === READ_STATES.loaded && <p>{t("access.empty")}</p>}
    {drafts.value?.map((draft) => {
      const template = templateFromDbRow(draft.template, lang);
      return <details key={draft.id} className="institutional-card"><summary>{t(template.titleKey)}</summary><FormAnswerReview template={template} answers={draft.answers} t={t} lead={false} /></details>;
    })}
    {cases.state === READ_STATES.loaded && <><h3>{t("access.privateCases")}</h3><ul>{cases.value.map((item) => <li key={item.id}>{t("access.privateCase")} · {t(item.status === "resolved" ? "cases.statusResolved" : "cases.statusActive")}</li>)}</ul></>}
  </section>;
}
