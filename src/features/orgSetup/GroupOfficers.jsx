import { useEffect, useId, useState } from "react";
import { BusyButton, BusyInput } from "../../components/BusyControls.jsx";
import { useLang } from "../../lib/LanguageContext.jsx";
import { withLoadDeadline } from "../../lib/loadDeadline.js";
import SpokenMessage from "../../components/SpokenMessage.jsx";

// The Coordinators and Presidents who cover a
// region, inside the region. The server lets only an organization Admin assign
// one, and never themselves.
const SHOWN = 10;
const denied = error => error?.name === "WriterSessionChanged" || error?.code === "42501" || error?.status === 401 || error?.status === 403;
const fold = value => String(value ?? "").normalize("NFD").replace(/[̀-ͯ]/gu, "").toLocaleLowerCase().trim();
const keyOf = person => `${person.userId}:${person.role}`;

export function GroupOfficers({ api, group, above, onDenied }) {
  const { t, lang } = useLang();
  const id = useId();
  const [officers, setOfficers] = useState(null), [failed, setFailed] = useState(false), [revision, setRevision] = useState(0);
  const [name, setName] = useState(""), [busy, setBusy] = useState(null), [message, setMessage] = useState(null);

  useEffect(() => {
    let active = true;
    withLoadDeadline(() => api.arrangement()).then(
      value => { if (active) { setOfficers(value.officers); setFailed(false); } },
      error => { if (!active) return; if (denied(error)) onDenied(); else { setOfficers(null); setFailed(true); } },
    );
    return () => { active = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api, revision]);

  const describe = person => {
    const role = t(`pulse.hats.${person.role}`);
    const chapters = person.chapters.length ? new Intl.ListFormat(lang, { type: "conjunction" }).format(person.chapters) : null;
    return chapters ? t("groups.officers.of", { role, chapters }) : role;
  };
  const shown = person => person.name || t("groups.move.noName");
  async function save(person, enabled) {
    if (busy) return;
    setBusy(keyOf(person)); setMessage(null);
    try {
      await withLoadDeadline(() => api.setOfficer({ userId: person.userId, role: person.role, groupId: group.id, enabled }));
      setMessage({ text: t(enabled ? "groups.officers.assigned" : "groups.officers.removed", { name: shown(person), group: group.path }) });
      if (enabled) setName("");
    } catch (error) {
      // A refusal is an answer: the person's role or the region changed since the list was read.
      const refused = error?.code === "42501" || error?.code === "22023";
      setMessage({ error: true, text: t(refused ? "groups.officers.refused" : "groups.officers.unconfirmed") });
    } finally {
      setBusy(null);
      setRevision(value => value + 1);
    }
  }

  if (failed) return <section className="group-officers" aria-labelledby={`${id}-title`}>
    <h3 className="xus-etitle" id={`${id}-title`}>{t("groups.officers.title")}</h3>
    <p role="alert" className="xus-note xus-note--error">{t("groups.officers.error")}</p>
    <button type="button" className="xus-btn" onClick={() => { setFailed(false); setRevision(value => value + 1); }}>{t("groups.retry")}</button>
  </section>;
  const direct = officers?.filter(person => person.groups.includes(group.id)) ?? [];
  const through = above.flatMap(parent => (officers ?? []).filter(person => person.groups.includes(parent.id) && !person.groups.includes(group.id)).map(person => ({ person, parent })));
  const query = fold(name);
  const matches = query && officers ? officers.filter(person => !person.groups.includes(group.id) && fold(person.name).includes(query)) : [];
  // Someone assigned a moment ago, whose answer was lost, still stands in the search: say so instead of "no one".
  const already = query && matches.length === 0 ? direct.filter(person => fold(person.name).includes(query)) : [];
  // Two people whose name, role and chapters read the same cannot be told apart here.
  const same = person => officers.filter(other => fold(other.name) === fold(person.name) && describe(other) === describe(person)).length > 1;
  const action = (person, enabled) => {
    if (person.userId === api.selfId) return <span className="xus-meta">{t("groups.officers.self")}</span>;
    if (same(person)) return <span className="xus-meta">{t("groups.officers.same")}</span>;
    return <BusyButton type="button" className={enabled ? "xus-btn" : "xus-btn xus-btn--destructive"} pending={busy !== null}
      aria-label={t(enabled ? "groups.officers.assignOne" : "groups.officers.removeOne", { name: shown(person), group: group.path })}
      onClick={() => save(person, enabled)}>{t(enabled ? "groups.officers.assign" : "groups.officers.remove")}</BusyButton>;
  };
  const row = (person, control, key = keyOf(person)) => <div className="xus-row" key={key}>
    <div className="xus-rowmain"><strong>{shown(person)}</strong><span className="xus-meta">{describe(person)}</span></div>{control}
  </div>;
  return <section className="group-officers" aria-labelledby={`${id}-title`}>
    <h3 className="xus-etitle" id={`${id}-title`}>{t("groups.officers.title")}</h3>
    {!officers && <p role="status" className="xus-note">{t("groups.officers.loading")}</p>}
    {officers && <>
      {direct.length + through.length === 0 && <p className="xus-note">{t("groups.officers.none")}</p>}
      {direct.map(person => row(person, action(person, false)))}
      {through.map(({ person, parent }) => row(person, <span className="xus-meta">{t("groups.officers.through", { group: parent.path })}</span>, `${keyOf(person)}:${parent.id}`))}
      <label className="xus-field" htmlFor={`${id}-name`}><span>{t("groups.officers.add")}</span>
        <BusyInput id={`${id}-name`} type="search" className="xus-input" autoComplete="off" value={name} pending={busy !== null} placeholder={t("groups.officers.search")} aria-describedby={`${id}-note`} onChange={event => { setName(event.target.value); setMessage(null); }} />
      </label>
      <p className="xus-note" id={`${id}-note`}>{t("groups.officers.note")}</p>
      {query && <div role="group" aria-label={t("groups.officers.matches")}>
        {already.slice(0, SHOWN).map(person => <SpokenMessage className="xus-note" key={keyOf(person)}>{t("groups.officers.already", { name: shown(person), group: group.path })}</SpokenMessage>)}
        {matches.length + already.length === 0 && <SpokenMessage className="xus-note">{t("groups.officers.noMatch")}</SpokenMessage>}
        {matches.slice(0, SHOWN).map(person => row(person, action(person, true)))}
        {matches.length > SHOWN && <p className="xus-note">{t("groups.officers.moreMatches", { count: SHOWN })}</p>}
      </div>}
    </>}
    {message && <SpokenMessage urgent={message.error} className={message.error ? "xus-note xus-note--error" : "xus-note"}>{message.text}</SpokenMessage>}
  </section>;
}
