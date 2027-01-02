import { useEffect, useId, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { Network } from "lucide-react";
import { BusyButton, BusyInput } from "../../components/BusyControls.jsx";
import { useLang } from "../../lib/LanguageContext.jsx";
import { withLoadDeadline } from "../../lib/loadDeadline.js";
import { PLANE_CARD_CLASS } from "../../lib/staffPlaneStyles.js";
import { groupKindLabel } from "../chapterAccess/StewardGroupDirectory.jsx";
import { ChapterMoveDialog } from "./ChapterMoveDialog.jsx";
import { GroupOfficers } from "./GroupOfficers.jsx";
import { GroupPeople } from "./GroupPeople.jsx";
import { GroupSettings } from "./GroupSettings.jsx";
import { groupPathCurrent, groupSaveSlot } from "./groupsApi.js";
import "./groupManagement.css";
import SpokenMessage from "../../components/SpokenMessage.jsx";

const GROUP_NAME_MAX = 120;
const GROUP_KIND_MAX = 80;
const clean = value => value.trim();
const size = value => [...clean(value)].length;
const homeOf = trail => Math.max(trail.findIndex(step => step.home), 0);
// Regions and districts first, then the chapters, each by name.
const ordered = (items, lang) => [...items].sort((a, b) => (a.level === "above" ? 0 : 1) - (b.level === "above" ? 0 : 1) || a.name.localeCompare(b.name, lang));
const controlCharacters = value => /\p{Cc}/u.test(value);
function errorKey(error) {
  if (error?.name === "WriterSessionChanged" || error?.code === "42501" || error?.status === 401 || error?.status === 403) return "denied";
  if (["PGRST202", "42883"].includes(error?.code)) return "unavailable";
  if (error?.code === "22023") return "invalid";
  if (error?.code === "23505") return "conflict";
  return "error";
}

// The API changes with the session's expected organization. Remounting clears
// both the old tree and any draft; late replies cannot cross that boundary.
export function GroupManagementCard({ api }) {
  const [scope, setScope] = useState({ api, key: 0 });
  if (api !== scope.api) setScope({ api, key: scope.key + 1 });
  return api ? <GroupManagement key={scope.key} api={api} /> : null;
}

function GroupManagement({ api }) {
  const { t, lang } = useLang();
  const id = useId(), heading = useRef(null), alive = useRef(true);
  const [trail, setTrail] = useState([{ group: null, cursors: [null] }]);
  const [revision, setRevision] = useState(0), [result, setResult] = useState(null);
  const [blocked, setBlocked] = useState(null);
  const [failure, setFailure] = useState(null), [saved, setSaved] = useState(null);
  const [moving, setMoving] = useState(null);
  const { group: parent, cursors } = trail.at(-1);
  const parentId = parent?.id ?? null, afterId = cursors.at(-1);
  const slot = groupSaveSlot(api, parentId);
  const attempt = useSyncExternalStore(slot.subscribe, slot.get);
  const { name = "", kind = "", pending = false, uncertain = false } = attempt ?? {};
  const current = result?.trail === trail && result.revision === revision ? result : null;
  useLayoutEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  function conceal(message) {
    setBlocked(message);
    setTrail([{ group: null, cursors: [null] }]);
    setResult(null); setSaved(null); setFailure(null); setMoving(null);
  }
  useEffect(() => {
    if (blocked) return;
    let active = true;
    const visit = { trail, revision };
    withLoadDeadline(() => api.read(parentId, afterId)).then(
      page => {
        if (!active) return;
        // The organization has one top group, so the card opens on what is inside it.
        if (parentId === null && page.items.length === 1 && page.items[0].level === "top") {
          setTrail([trail[0], { group: page.items[0], cursors: [null], home: true }]);
        } else setResult({ ...visit, page });
      },
      error => {
        if (!active) return;
        const key = errorKey(error);
        if (key === "denied") conceal("groups.read.denied");
        else setResult({ ...visit, failure: key });
      },
    );
    return () => { active = false; };
  }, [api, parentId, afterId, trail, revision, blocked]);
  const page = current?.page;
  const valid = size(name) > 0 && size(name) <= GROUP_NAME_MAX && size(kind) > 0 && size(kind) <= GROUP_KIND_MAX
    && !controlCharacters(name) && !controlCharacters(kind);
  const locked = pending || uncertain;
  const home = homeOf(trail), atHome = trail.length - 1 === home;
  const canSave = Boolean(page?.canAdd || page?.canArrange);
  // Each opened group with its whole path below the organization.
  const opened = trail.slice(home + 1).map(({ group }, index, steps) => ({ ...group, path: steps.slice(0, index + 1).map(step => step.group.name).join(" / ") }));
  const region = page?.canArrange && !atHome ? opened.at(-1) : null;
  const navigation = {
    type: "button", className: "xus-btn", pending,
    "aria-disabled": uncertain, "aria-describedby": uncertain ? `${id}-pending` : undefined,
  };

  function navigate(nextTrail) {
    if (slot.get()?.pending || uncertain) return;
    heading.current?.focus();
    setTrail(nextTrail);
    if (parent !== nextTrail.at(-1).group) {
      setFailure(null); setSaved(null);
    }
  }
  function changePage(nextCursors) {
    navigate([...trail.slice(0, -1), { group: parent, cursors: nextCursors }]);
  }
  async function save(event) {
    event.preventDefault();
    if (slot.get()?.pending || !canSave || !valid) return;
    const draft = attempt.draft ?? { id: globalThis.crypto.randomUUID(), parentId, name: clean(name), kind: clean(kind) };
    setFailure(null); setSaved(null);
    slot.set({ ...attempt, pending: true });
    let dispatched = false;
    let checking = true;
    const active = () => checking && alive.current && slot === groupSaveSlot(api, parentId);
    try {
      const matches = await withLoadDeadline(() => groupPathCurrent(api, trail, active));
      if (!active() || !matches) {
        slot.set(attempt);
        if (active()) conceal("groups.pathChanged");
        return;
      }
      dispatched = true;
      await withLoadDeadline(() => api.create(draft));
      slot.set(null);
      if (alive.current) {
        setSaved(t("groups.saved", { name: draft.name }));
        setRevision(value => value + 1);
      }
    } catch (error) {
      const key = errorKey(error);
      // Only a definitive response from the writer retires a retry key.
      // A failed path check or a refusal to run cannot settle an earlier save.
      const settled = dispatched && (key === "invalid" || key === "conflict");
      const unconfirmed = !settled && (uncertain || (dispatched && key === "error"));
      slot.set({ name, kind, draft: unconfirmed ? draft : null, uncertain: unconfirmed });
      if (!alive.current) return;
      if (key === "denied") conceal("groups.save.denied");
      else if (!dispatched) conceal("groups.read.error");
      else setFailure(key);
    } finally {
      checking = false;
    }
  }

  function moved(message) {
    setMoving(null); setSaved(message);
    setRevision(value => value + 1);
    heading.current?.focus();
  }

  return <article className={`${PLANE_CARD_CLASS} xus-card organization-groups`} aria-labelledby={`${id}-title`}>
    <header className="xus-cardhead">
      <span className="xus-glyph" aria-hidden="true"><Network size={18} /></span>
      <div className="xus-cardhead__copy"><h2 className="xus-cardttl" id={`${id}-title`} ref={heading} tabIndex={-1}>{t("groups.title")}</h2><p className="xus-cardsub">{t(home ? "groups.subHome" : "groups.sub")}</p></div>
    </header>
    <div className="xus-cardbody">
      {page && uncertain && <p className="xus-note" id={`${id}-pending`}>{t("groups.pendingCheck")}</p>}
      {page && !atHome && <nav aria-label={t("groups.path")} className="xus-btnrow">
        <BusyButton {...navigation} onClick={() => navigate(trail.slice(0, home + 1))}>{t("groups.all")}</BusyButton>
        {trail.slice(home + 1, -1).map(({ group }, index) => <BusyButton key={group.id} {...navigation} onClick={() => navigate(trail.slice(0, home + index + 2))}>{group.name}</BusyButton>)}
        <strong aria-current="location">{parent.name}</strong>
      </nav>}
      {blocked && <>
        <p role="alert" className="xus-note xus-note--error">{t(blocked)}</p>
        <button className="xus-btn" type="button" onClick={() => setBlocked(null)}>{t("groups.retry")}</button>
      </>}
      {!blocked && !current && <p role="status" className="xus-note">{t("groups.loading")}</p>}
      {current?.failure && <><p role="alert" className="xus-note xus-note--error">{t(`groups.read.${current.failure}`)}</p><button className="xus-btn" type="button" onClick={() => setRevision(value => value + 1)}>{t("groups.retry")}</button></>}
      {page && <>
        {region && <h3 className="xus-etitle">{t("groups.inside")}</h3>}
        {page.items.length === 0 && <p className="xus-note">{t("groups.empty")}</p>}
        {(page.canArrange ? ordered(page.items, lang) : page.items).map(group => <div className="xus-row" key={group.id}>
          <div className="xus-rowmain"><BusyButton {...navigation} onClick={() => navigate([...trail, { group, cursors: [null] }])}>{group.name}</BusyButton><span className="xus-meta">{groupKindLabel(group.kind, lang, t)}</span></div>
          {page.canArrange && group.chapterId && <BusyButton {...navigation} aria-label={t("groups.move.open", { chapter: group.name })} onClick={() => { if (!slot.get()?.pending && !uncertain) { setSaved(null); setMoving(group); } }}>{t("groups.move")}</BusyButton>}
        </div>)}
        {(page.hasMore || cursors.length > 1) && <nav className="xus-btnrow" aria-label={t("groups.pages")}>
          {cursors.length > 1 && <BusyButton {...navigation} onClick={() => changePage(cursors.slice(0, -1))}>{t("groups.previous")}</BusyButton>}
          <SpokenMessage as="span">{t("groups.page", { page: cursors.length })}</SpokenMessage>
          {page.hasMore && <BusyButton {...navigation} onClick={() => changePage([...cursors, page.items.at(-1).id])}>{t("groups.next")}</BusyButton>}
        </nav>}
        {!page.canAdd && !page.canArrange && <p className="xus-note">{t(parentId === null && page.items.length === 0 ? "groups.needsChapter" : "groups.chooseParent")}</p>}
      </>}
      {region && <GroupOfficers key={region.id} api={api} group={region} above={opened.slice(0, -1)} onDenied={() => conceal("groups.read.denied")} />}
      {region && api.settings && <GroupSettings key={`${region.id}:settings`} api={api} group={region} />}
      {page && parent?.level === "inside" && api.people && <GroupPeople key={parent.id} api={api.people} group={parent} />}
      {canSave && <form className="xus-form" onSubmit={save} aria-label={t(page.canArrange ? "groups.addAbove" : "groups.add")}>
        {(page.canArrange || parent?.level === "inside") && <h3 className="xus-etitle">{t(page.canArrange ? "groups.addAbove" : "groups.add")}</h3>}
        <label className="xus-field"><span>{t("groups.name")}</span><BusyInput className="xus-input" value={name} pending={locked} onChange={event => { slot.set({ name: event.target.value, kind }); setFailure(null); }} aria-describedby={`${id}-limits`} /></label>
        <label className="xus-field"><span>{t("groups.kind")}</span><BusyInput className="xus-input" value={kind} pending={locked} onChange={event => { slot.set({ name, kind: event.target.value }); setFailure(null); }} aria-describedby={`${id}-limits`} /></label>
        <p className="xus-note" id={`${id}-limits`}>{t("groups.limits", { name: GROUP_NAME_MAX, kind: GROUP_KIND_MAX })}</p>
        {failure && <p className="xus-note xus-note--error" role="alert">{t(`groups.save.${failure}`)}</p>}
        <BusyButton type="submit" className="xus-btn xus-btn--go" pending={pending} disabled={!valid} disabledReason={t(!clean(name) || !clean(kind) ? "groups.required" : "groups.invalidFields")}>{t(uncertain ? "groups.retrySave" : "groups.add")}</BusyButton>
      </form>}
      {page && saved && <SpokenMessage className="xus-note">{saved}</SpokenMessage>}
    </div>
    {moving && <ChapterMoveDialog api={api} chapter={moving} from={region} onClose={() => setMoving(null)} onMoved={moved} onDenied={() => conceal("groups.save.denied")} />}
  </article>;
}
