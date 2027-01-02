import { useEffect, useId, useRef, useState } from "react";
import { BusyButton, BusyFieldset } from "../../components/BusyControls.jsx";
import { textInLanguage } from "../../lib/bilingualContent.js";
import { templateByKey } from "../../lib/formTemplates.js";
import { useLang } from "../../lib/LanguageContext.jsx";
import { withLoadDeadline } from "../../lib/loadDeadline.js";
import "../../components/field.css";
import { CATEGORY_NAME_LIMIT, categoryNameProblem } from "../chapterAccess/workloadCategoryName.js";

// S5: the settings the chapters of a region or district start from,
// inside the opened group, for an organization Admin. A chapter's own setting
// still comes first. Held with per-unit settings: until then the server
// answers nothing and this shows nothing.
const KEYS = ["forms", "templates", "workload"];
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

export function GroupSettings({ api, group }) {
  const { t, lang } = useLang();
  const id = useId();
  const heading = useRef(null);
  const [value, setValue] = useState(null), [failed, setFailed] = useState(false), [revision, setRevision] = useState(0);
  const [editing, setEditing] = useState(null), [chosen, setDraft] = useState([]), [problems, setProblems] = useState(false);
  const [busy, setBusy] = useState(false), [message, setMessage] = useState(null);

  useEffect(() => {
    let active = true;
    withLoadDeadline(() => api.settings(group.id)).then(
      next => { if (active) { setValue(next); setFailed(false); } },
      error => {
        if (!active) return;
        // The card's own reads say when the sign-in is no longer an Admin's; a server that does not know this yet shows nothing.
        const silent = error?.code === "42501" || error?.status === 401 || error?.status === 403 || ["PGRST202", "42883"].includes(error?.code);
        setValue(null); setFailed(!silent);
      },
    );
    return () => { active = false; };
  }, [api, group.id, revision]);

  const title = <h3 className="xus-etitle" id={`${id}-title`} ref={heading} tabIndex={-1}>{t("groups.settings.title")}</h3>;
  if (failed) return <section className="group-officers" aria-labelledby={`${id}-title`}>
    {title}
    <p role="alert" className="xus-note xus-note--error">{t("groups.settings.error")}</p>
    <button type="button" className="xus-btn" onClick={() => { setFailed(false); setRevision(count => count + 1); }}>{t("groups.retry")}</button>
  </section>;
  if (!value) return null;

  const own = key => Object.hasOwn(value.defaults, key);
  const choices = { forms: value.formChoices, templates: value.templateChoices };
  // Only what the organization has now: a form it retired cannot be saved again, and a category it added belongs in the list.
  const offered = (key, list) => {
    const now = value.organization[key];
    return key === "workload" ? [...list.filter(row => now.some(item => item.key === row.key)), ...now.filter(item => !list.some(row => row.key === item.key))]
      : list.filter(item => now.includes(item));
  };
  // The server checks every setting of the group at once, so the ones that stay are brought up to date too.
  const kept = except => Object.fromEntries(Object.entries(value.defaults).filter(([key]) => key !== except).map(([key, list]) => [key, offered(key, list)]));
  // The open choices too: after a refused save the read brings the organization's newest list.
  const draft = editing ? offered(editing, chosen) : chosen;
  const source = key => own(key) ? t("groups.settings.here")
    : value.inheritedFrom[key] ? t("groups.settings.from", { group: value.inheritedFrom[key] }) : t("groups.settings.fromOrganization");
  const choiceLabel = (key, item) => {
    const choice = choices[key].find(row => row.key === item);
    return textInLanguage(lang, choice?.labelEn, { es: choice?.labelEs }) || (key === "forms" && templateByKey(item) ? t(templateByKey(item).titleKey) : item);
  };
  const categoryName = category => category.label.startsWith("workload.") ? t(category.label) : category.label;
  const hiddenAll = editing === "workload" && !draft.some(category => category.visible);
  function open(key) {
    setMessage(null); setProblems(false);
    setEditing(key); setDraft(value.defaults[key] ?? value.inherited[key]);
  }
  function close() { setEditing(null); setProblems(false); heading.current?.focus(); }
  async function save(defaults, done, saved) {
    if (busy) return;
    setBusy(true); setMessage(null);
    try {
      await withLoadDeadline(() => api.saveSettings({ groupId: group.id, defaults, previous: value.defaults }));
      setMessage({ text: done });
      saved();
    } catch (error) {
      // The choices stay on the screen; the read below brings what is stored now.
      setMessage({ error: true, text: t(error?.code === "PT409" ? "groups.settings.changed" : error?.code === "42501" || error?.code === "22023" ? "groups.settings.refused" : "groups.settings.unconfirmed") });
    } finally {
      setBusy(false);
      setRevision(count => count + 1);
    }
  }
  function submit(event) {
    event.preventDefault();
    if (hiddenAll || (editing === "workload" && draft.some(category => categoryNameProblem(category.label)))) { setProblems(true); return; }
    const setting = t(`groups.move.setting.${editing}`);
    save({ ...kept(editing), [editing]: draft }, t("groups.settings.saved", { setting, group: group.path }), close);
  }
  function inherit(key) {
    // Another setting that is open keeps its choices; the pressed button is gone, so the heading takes the focus.
    save(kept(key), t("groups.settings.cleared", { setting: t(`groups.move.setting.${key}`), group: group.path }), () => heading.current?.focus());
  }
  const editor = key => <form className="xus-form" onSubmit={submit} aria-label={t("groups.settings.change", { setting: t(`groups.move.setting.${key}`) })}>
    <BusyFieldset pending={busy} className="group-settings__choices">
      <legend className="xus-meta">{t("groups.settings.choose")}</legend>
      {key !== "workload" && value.organization[key].map(item => <label className="group-settings__check" key={item}>
        <input type="checkbox" className="sg-check" checked={draft.includes(item)} onChange={event => setDraft(event.target.checked ? value.organization[key].filter(row => row === item || draft.includes(row)) : draft.filter(row => row !== item))} />
        <span>{choiceLabel(key, item)}</span>
      </label>)}
      {key === "workload" && draft.map((category, index) => {
        const problem = problems ? categoryNameProblem(category.label) : null;
        const change = part => setDraft(draft.map(row => row.key === category.key ? { ...row, ...part } : row));
        return <div className="group-settings__category" key={category.key}>
          <label className="xus-field"><span>{t("unitSettings.category")}</span>
            <input className="xus-input" value={categoryName(category)} maxLength={CATEGORY_NAME_LIMIT} aria-invalid={problem ? true : undefined} aria-describedby={problem ? `${id}-${index}` : undefined} onChange={event => change({ label: event.target.value })} />
          </label>
          {problem && <p id={`${id}-${index}`} role="alert" className="xus-note xus-note--error">{t(problem, { limit: CATEGORY_NAME_LIMIT })}</p>}
          <label className="group-settings__check"><input type="checkbox" className="sg-check" checked={category.visible} onChange={event => change({ visible: event.target.checked })} /><span>{t("unitSettings.shown")}</span></label>
          {index > 0 && <BusyButton type="button" className="xus-btn" pending={busy} aria-label={t("unitSettings.moveUp", { name: categoryName(category) })}
            onClick={() => { const next = [...draft]; [next[index - 1], next[index]] = [next[index], next[index - 1]]; setDraft(next); }}>{t("unitSettings.up")}</BusyButton>}
        </div>;
      })}
    </BusyFieldset>
    {problems && hiddenAll && <p role="alert" className="xus-note xus-note--error">{t("unitSettings.categoryVisibleRequired")}</p>}
    <div className="xus-btnrow">
      <BusyButton type="submit" className="xus-btn xus-btn--go" pending={busy} disabled={own(key) && same(draft, value.defaults[key])} disabledReason={t("groups.settings.unchanged")}>{t("groups.settings.save")}</BusyButton>
      <BusyButton type="button" className="xus-btn" pending={busy} onClick={close}>{t("confirmAction.cancel")}</BusyButton>
    </div>
  </form>;
  return <section className="group-officers" aria-labelledby={`${id}-title`}>
    {title}
    <p className="xus-note">{t("groups.settings.note")}</p>
    {KEYS.map(key => {
      const setting = t(`groups.move.setting.${key}`);
      return <div key={key}>
        <div className="xus-row">
          <div className="xus-rowmain"><strong>{setting}</strong><span className="xus-meta">{source(key)}</span></div>
          {editing !== key && <div className="xus-btnrow">
            {own(key) && <BusyButton type="button" className="xus-btn" pending={busy} aria-label={t("groups.settings.inheritOne", { setting })} onClick={() => inherit(key)}>{t("groups.settings.inherit")}</BusyButton>}
            <BusyButton type="button" className="xus-btn" pending={busy} aria-label={t("groups.settings.change", { setting })} onClick={() => open(key)}>{t("groups.settings.changeShort")}</BusyButton>
          </div>}
        </div>
        {editing === key && editor(key)}
      </div>;
    })}
    {message && <p role={message.error ? "alert" : "status"} className={message.error ? "xus-note xus-note--error" : "xus-note"}>{message.text}</p>}
  </section>;
}
