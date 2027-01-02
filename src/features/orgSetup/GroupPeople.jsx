import { useEffect, useId, useRef, useState } from "react";
import { BusyButton, BusyInput, BusySelect } from "../../components/BusyControls.jsx";
import { ConfirmActionDialog } from "../../components/ConfirmActionDialog.jsx";
import { useLang } from "../../lib/LanguageContext.jsx";
import { withLoadDeadline } from "../../lib/loadDeadline.js";
import { GROUP_PEOPLE_PAGE } from "../../lib/groupPlacementsApi.js";
import "./groupManagement.css";
import SpokenMessage from "../../components/SpokenMessage.jsx";

// Who is in a department or another group below a unit or a chapter,
// inside the opened group: add somebody, move them, take them out. The same
// form in an Admin's Organization groups and in an officer's Your groups.
const TYPING_PAUSE = 350;
const MISSING = ["PGRST202", "42883"];
const denied = error => error?.name === "WriterSessionChanged" || error?.code === "42501" || error?.status === 401 || error?.status === 403;

export function GroupPeople({ api, group }) {
  const { t, lang } = useLang();
  const id = useId();
  const heading = useRef(null);
  const [offset, setOffset] = useState(0), [revision, setRevision] = useState(0);
  const [result, setResult] = useState(null), [hidden, setHidden] = useState(false), [failed, setFailed] = useState(false);
  const [find, setFind] = useState(""), [found, setFound] = useState(null);
  const [busy, setBusy] = useState(false), [message, setMessage] = useState(null), [moving, setMoving] = useState(null);
  const query = find.trim();

  useEffect(() => {
    let active = true;
    withLoadDeadline(() => api.read(group.id, { offset })).then(
      value => {
        if (!active) return;
        // The last person of a page was taken out: go back one page.
        if (value && offset > 0 && value.people.length === 0) { setOffset(offset - GROUP_PEOPLE_PAGE); return; }
        setHidden(!value); setResult(value && { ...value, page: offset / GROUP_PEOPLE_PAGE + 1 }); setFailed(false);
      },
      error => {
        if (!active) return;
        // Not this person's to change, or a server that does not know it yet: nothing is shown.
        if (denied(error) || MISSING.includes(error?.code)) setHidden(true);
        else setFailed(true);
      },
    );
    return () => { active = false; };
  }, [api, group.id, offset, revision]);

  useEffect(() => {
    if (!query) return undefined;
    let active = true;
    const timer = setTimeout(() => {
      withLoadDeadline(() => api.read(group.id, { find: query })).then(
        value => { if (active) setFound({ query, page: value }); },
        () => { if (active) setFound({ query, failed: true }); },
      );
    }, TYPING_PAUSE);
    return () => { active = false; clearTimeout(timer); };
  }, [api, group.id, query, revision]);

  const outcome = message && <SpokenMessage urgent={message.error} className={message.error ? "xus-note xus-note--error" : "xus-note"}>{message.text}</SpokenMessage>;
  // A press that was refused still gets its answer when the reach has gone with it.
  if (hidden) return outcome;
  const shown = person => person.name || t("groups.move.noName");
  async function save(person, change, done) {
    if (busy) return;
    setBusy(true); setMessage(null);
    try {
      await withLoadDeadline(() => api.set({ userId: person.userId, ...change }));
      setMessage({ text: done });
      if (!change.from) setFind("");
    } catch (error) {
      // A refusal is an answer: the person, the group or the caller's own reach changed since the list was read.
      const refused = denied(error) || error?.code === "22023" || error?.code === "PT409";
      setMessage({ error: true, text: t(refused ? "groups.people.refused" : "groups.people.unconfirmed") });
    } finally {
      setBusy(false); setMoving(null);
      setRevision(value => value + 1);
      if (change.from) heading.current?.focus();
    }
  }
  const row = (person, controls) => <div className="xus-row" key={person.userId}>
    <div className="xus-rowmain"><strong>{shown(person)}</strong>
      {person.also.length > 0 && <span className="xus-meta">{t("groups.people.also", { groups: new Intl.ListFormat(lang, { type: "conjunction" }).format(person.also) })}</span>}
      {person.sameName && <span className="xus-meta">{t("groups.people.sameName")}</span>}
    </div>{controls}
  </div>;
  const title = <h3 className="xus-etitle" id={`${id}-title`} ref={heading} tabIndex={-1}>{t("groups.people.title")}</h3>;
  if (failed) return <section className="group-officers" aria-labelledby={`${id}-title`}>
    {title}
    <p role="alert" className="xus-note xus-note--error">{t("groups.people.error")}</p>
    <button type="button" className="xus-btn" onClick={() => { setFailed(false); setRevision(value => value + 1); }}>{t("groups.retry")}</button>
  </section>;
  const matches = found?.query === query ? found : null;
  const unit = result?.within.unit;
  return <section className="group-officers" aria-labelledby={`${id}-title`}>
    {title}
    {!result && <p role="status" className="xus-note">{t("groups.people.loading")}</p>}
    {result && <>
      {result.total === 0 && <p className="xus-note">{t("groups.people.none")}</p>}
      {result.people.map(person => row(person, <div className="xus-btnrow">
        {result.moveTo.length > 0 && <BusyButton type="button" className="xus-btn" pending={busy} aria-label={t("groups.people.moveOne", { name: shown(person) })}
          onClick={() => { setMessage(null); setMoving({ person, to: "" }); }}>{t("groups.move")}</BusyButton>}
        <BusyButton type="button" className="xus-btn xus-btn--destructive" pending={busy} aria-label={t("groups.people.takeOutOne", { name: shown(person), group: group.name })}
          onClick={() => save(person, { from: group.id }, t("groups.people.takenOut", { name: shown(person), group: group.name }))}>{t("groups.people.takeOut")}</BusyButton>
      </div>))}
      {(result.page > 1 || result.hasMore) && <nav className="xus-btnrow" aria-label={t("groups.people.pages")}>
        {result.page > 1 && <BusyButton type="button" className="xus-btn" pending={busy} onClick={() => setOffset((result.page - 2) * GROUP_PEOPLE_PAGE)}>{t("groups.previous")}</BusyButton>}
        <SpokenMessage as="span">{t("groups.page", { page: result.page })}</SpokenMessage>
        {result.hasMore && <BusyButton type="button" className="xus-btn" pending={busy} onClick={() => setOffset(result.page * GROUP_PEOPLE_PAGE)}>{t("groups.next")}</BusyButton>}
      </nav>}
      <label className="xus-field" htmlFor={`${id}-find`}><span>{t("groups.officers.add")}</span>
        <BusyInput id={`${id}-find`} type="search" className="xus-input" autoComplete="off" maxLength={120} value={find} pending={busy} placeholder={t("groups.officers.search")} aria-describedby={`${id}-note`}
          onChange={event => { setFind(event.target.value); setMessage(null); }} />
      </label>
      <p className="xus-note" id={`${id}-note`}>{t(unit ? "groups.people.noteUnit" : "groups.people.noteChapter", { name: result.within.name })}</p>
      {query && <div role="group" aria-label={t("groups.officers.matches")}>
        {!matches && <p role="status" className="xus-note">{t("groups.people.searching")}</p>}
        {matches?.failed && <p role="alert" className="xus-note xus-note--error">{t("groups.people.searchError")}</p>}
        {matches?.page?.people.length === 0 && <SpokenMessage className="xus-note">{t(unit ? "groups.people.noMatchUnit" : "groups.people.noMatchChapter", { name: result.within.name, place: t("access.title") })}</SpokenMessage>}
        {matches?.page?.people.map(person => row(person, person.here ? <span className="xus-meta">{t("groups.people.here")}</span>
          : <BusyButton type="button" className="xus-btn" pending={busy} aria-label={t("groups.people.addOne", { name: shown(person), group: group.name })}
            onClick={() => save(person, { to: group.id }, t("groups.people.added", { name: shown(person), group: group.name }))}>{t("groups.people.add")}</BusyButton>))}
        {matches?.page?.hasMore && <p className="xus-note">{t("groups.officers.moreMatches", { count: GROUP_PEOPLE_PAGE })}</p>}
      </div>}
    </>}
    {outcome}
    {moving && <ConfirmActionDialog title={t("groups.people.moveOne", { name: shown(moving.person) })} confirmLabel={t("groups.move")} busy={busy} closePending={busy}
      confirmDisabled={!moving.to} confirmHint={t("groups.people.choose")} onClose={() => setMoving(null)}
      onConfirm={() => save(moving.person, { from: group.id, to: moving.to }, t("groups.people.moved", { name: shown(moving.person), group: result.moveTo.find(place => place.id === moving.to)?.path }))}>
      <p className="confirm-action__fact">{t("groups.move.from", { group: group.name })}</p>
      <label className="xus-field" htmlFor={`${id}-to`}><span>{t("groups.move.to")}</span>
        <BusySelect id={`${id}-to`} className="xus-input" value={moving.to} pending={busy} onChange={event => setMoving({ ...moving, to: event.target.value })}>
          <option value="" disabled>{t("groups.move.pick")}</option>
          {result?.moveTo.map(place => <option key={place.id} value={place.id}>{place.path}</option>)}
        </BusySelect>
      </label>
    </ConfirmActionDialog>}
  </section>;
}
