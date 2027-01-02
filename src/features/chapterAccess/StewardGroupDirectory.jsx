import { lazy, Suspense, useEffect, useId, useMemo, useRef, useState } from "react";
import { useLang } from "../../lib/LanguageContext.jsx";
import { withLoadDeadline } from "../../lib/loadDeadline.js";
import { rpcErrorKeyStrict } from "../../lib/rpcErrorText.js";
import { catalogue } from "../../lib/i18n.js";
import { useWorkspace } from "../../components/WorkspacePages.jsx";
import SpokenMessage from "../../components/SpokenMessage.jsx";

// The people form loads when an officer opens a group, not with the page.
const GroupPeople = lazy(() => import("../orgSetup/GroupPeople.jsx").then((module) => ({ default: module.GroupPeople })));

// Stewards and officers (coordinator, advisor, vice president) can be
// assigned groups; the directory reads every group assigned under a held hat.
const GROUP_DIRECTORY_VIEWS = new Set(["steward", "coordinator", "advisor", "vp"]);

// The fixture demo has no group reader, and a signed-out session has no API,
// so neither shows a directory. A change of member, organization or chapter
// remounts it, as the Steward panel's key does, so no earlier list survives.
export function PlaneGroupDirectory({ api, fixtureDemo = false, member = null }) {
  const workspace = useWorkspace();
  const organizationId = member?.organizationId ?? null, hat = workspace?.view ?? null;
  const people = useMemo(() => api?.groupPeople?.(organizationId, hat) ?? null, [api, organizationId, hat]);
  if (fixtureDemo || !GROUP_DIRECTORY_VIEWS.has(workspace?.view) || workspace.section !== "overview") return null;
  const scope = JSON.stringify([member?.id, member?.organizationId, member?.chapterId]);
  return <StewardGroupDirectory key={scope} loadPage={api?.nestedGroups} people={people} />;
}

export function StewardGroupDirectory({ loadPage, people = null }) {
  const { t } = useLang();
  const id = useId();
  const title = useRef(null);
  const [open, setOpen] = useState(false);
  if (!loadPage) return null;
  return <section className="institutional-section chapter-access plane-group-directory" aria-labelledby={`${id}-title`}>
    <div className="institutional-section__head">
      <strong id={`${id}-title`} ref={title} tabIndex={-1}>{t("groupDirectory.title")}</strong>
      <button type="button" aria-expanded={open} aria-controls={open ? id : undefined}
        onClick={() => setOpen((wasOpen) => !wasOpen)}>{t(open ? "groupDirectory.close" : "groupDirectory.open")}</button>
    </div>
    {/* folded, the section was a heading over nothing; one
        line now says what the list holds before it is opened. */}
    {!open && <p className="plane-group-directory__hint">{t("groupDirectory.hint")}</p>}
    {open && <div id={id}><GroupBrowser loadPage={loadPage} people={people} focusTitle={() => title.current?.focus()} /></div>}
  </section>;
}

// A group's kind is
// text the organization stored (for example `department`, or the demo's
// `Chapter / Capítulo`). Show it as a word in the reader's language, as the phone
// does: a known kind is translated, an English / Spanish pair shows the
// reader's side, and any other kind is shown as the organization wrote it.
const GROUP_KIND_KEYS = {
  union: "union", local: "local", council: "council", region: "region", district: "district",
  chapter: "chapter", unit: "unit", "bargaining unit": "bargainingUnit", worksite: "worksite",
  department: "department", division: "division", office: "office", shift: "shift",
};

// Tooling ledger 1080: a name such as "Maintenance / Operations" is one name,
// not an English / Spanish pair. A kind splits into its two sides only when one
// side is a known kind word in either language (accents and case ignored).
const foldKind = (value) => value.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[\s_-]+/g, " ").trim();
// Read when asked: the Spanish words arrive with the language.
const isKnownKindWord = (word) => Object.hasOwn(GROUP_KIND_KEYS, word) || ["en", "es"].some((language) => Object.values(GROUP_KIND_KEYS)
  .map((key) => catalogue[language]?.[`groupDirectory.kind.${key}`]).filter(Boolean).some((known) => foldKind(known) === word));

export function groupKindLabel(kind, lang, t) {
  const text = String(kind ?? "").trim();
  const key = GROUP_KIND_KEYS[text.toLowerCase().replace(/[\s_-]+/g, " ")];
  if (key) return t(`groupDirectory.kind.${key}`);
  const pair = text.split(" / ").map((side) => side.trim());
  if (pair.length === 2 && pair[0] && pair[1] && pair.some((side) => isKnownKindWord(foldKind(side)))) return pair[lang === "es" ? 1 : 0];
  return text;
}

function groupReadError(error) {
  if (error?.status === 401 || error?.status === 403 || error?.code === "42501") return "groupDirectory.denied";
  if (globalThis.navigator?.onLine === false) return "groupDirectory.offline";
  return rpcErrorKeyStrict(error, "groupDirectory.error");
}

function GroupBrowser({ loadPage, people, focusTitle }) {
  const { lang, t } = useLang();
  const [trail, setTrail] = useState([{ group: null, cursors: [null] }]);
  const [revision, setRevision] = useState(0);
  const [result, setResult] = useState(null);
  const { group, cursors } = trail.at(-1);
  const parentId = group?.id ?? null;
  const afterId = cursors.at(-1);
  // A request belongs to this exact visit and page. The enclosing Steward
  // panel remounts when the selected member, organization or chapter changes.
  const current = result?.loadPage === loadPage && result.trail === trail && result.revision === revision ? result : null;
  useEffect(() => {
    let active = true;
    const request = { loadPage, trail, revision };
    withLoadDeadline(async () => loadPage(parentId, afterId)).then(
      (page) => { if (active) setResult({ ...request, page }); },
      (error) => { if (active) setResult({ ...request, error: groupReadError(error) }); },
    );
    return () => { active = false; };
  }, [loadPage, trail, revision, parentId, afterId]);

  const navigate = (nextTrail) => {
    focusTitle();
    setTrail(nextTrail);
  };
  const changePage = (nextCursors) => navigate([...trail.slice(0, -1), { group, cursors: nextCursors }]);
  const page = current?.page;
  return <>
    {group && <nav aria-label={t("groupDirectory.path")}>
      <ol className="group-directory-path">
        <li><button type="button" onClick={() => navigate(trail.slice(0, 1))}>{t("groupDirectory.assigned")}</button></li>
        {trail.slice(1, -1).map(({ group: ancestor }, index) => <li key={ancestor.id}>
          <span aria-hidden="true">/</span>
          <button type="button" onClick={() => navigate(trail.slice(0, index + 2))}>{ancestor.name}</button>
        </li>)}
        <li><span aria-hidden="true">/</span><strong aria-current="location">{group.name}</strong></li>
      </ol>
    </nav>}
    {!current && <p role="status">{t("groupDirectory.loading")}</p>}
    {current?.error && <>
      <p role="alert">{t(current.error)}</p>
      <button type="button" onClick={() => { focusTitle(); setRevision((value) => value + 1); }}>{t("access.retry")}</button>
    </>}
    {page?.items.length === 0 && <SpokenMessage>{t(parentId ? "groupDirectory.emptyBranch" : "groupDirectory.unassigned")}</SpokenMessage>}
    {page?.items.length > 0 && <ul>{page.items.map((entry) => <li key={entry.id}>
      <button type="button" onClick={() => navigate([...trail, { group: entry, cursors: [null] }])}>{entry.name}</button>
      <span>{groupKindLabel(entry.kind, lang, t)}</span>
    </li>)}</ul>}
    {(cursors.length > 1 || page?.hasMore) && <nav className="workspace-list-pager" aria-label={t("workspace.resultsPages")}>
      {cursors.length > 1 && <button type="button" onClick={() => changePage(cursors.slice(0, -1))}>{t("workspace.previous")}</button>}
      <SpokenMessage as="span">{t("workspace.pageOrdinal", { page: cursors.length })}</SpokenMessage>
      {page?.hasMore && <button type="button" onClick={() => changePage([...cursors, page.items.at(-1).id])}>{t("workspace.next")}</button>}
    </nav>}
    {/* An opened department or group shows its people to an officer who may change them; the server decides, and shows nothing otherwise. */}
    {people && group && page && <Suspense fallback={null}><GroupPeople key={group.id} api={people} group={group} /></Suspense>}
  </>;
}
