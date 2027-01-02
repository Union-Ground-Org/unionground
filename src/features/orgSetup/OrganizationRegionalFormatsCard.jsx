import { useState } from "react";
import { BusyButton } from "../../components/BusyControls.jsx";
import { useLang } from "../../lib/LanguageContext.jsx";
import { failedSaveKey } from "../../lib/lostReply.js";

export function OrganizationRegionalFormatsCard({ formats, save }) {
  const { lang, t } = useLang();
  const [draft, setDraft] = useState(formats);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState(null);
  const weekday = new Intl.DateTimeFormat(lang, { timeZone: "UTC", weekday: "long" });
  const days = Array.from({ length: 7 }, (_, index) => [index + 1, weekday.format(new Date(Date.UTC(2026, 0, 5 + index)))]);
  const update = (key, value) => setDraft((current) => ({ ...current, [key]: value }));

  async function submit(event) {
    event.preventDefault();
    if (saving) return;
    setSaving(true);
    setNotice(null);
    try {
      const result = await save(draft);
      if (result) {
        setDraft(result);
        setNotice(t("regionalFormats.saved"));
      }
    } catch (error) {
      setNotice(t(failedSaveKey(error, "regionalFormats.error"))); // The draft stays available for correction.
    } finally {
      setSaving(false);
    }
  }

  return <article className="xus-card">
    <div className="xus-cardbody">
      <h3>{t("regionalFormats.title")}</h3>
      <form className="xus-form" onSubmit={submit}>
        <label className="xus-field">{t("regionalFormats.country")}<input className="xus-input" required pattern="[A-Z]{2}" maxLength={2} value={draft.country} onChange={(event) => update("country", event.target.value.toUpperCase())} /></label>
        <label className="xus-field">{t("regionalFormats.dates")}<select className="xus-input" value={draft.dateOrder} onChange={(event) => update("dateOrder", event.target.value)}>
          <option value="MDY">MM/DD/YYYY</option><option value="DMY">DD/MM/YYYY</option><option value="YMD">YYYY-MM-DD</option>
        </select></label>
        <label className="xus-field">{t("regionalFormats.clock")}<select className="xus-input" value={draft.clock} onChange={(event) => update("clock", event.target.value)}>
          <option value="h12">5:05 PM</option><option value="h23">17:05</option>
        </select></label>
        <label className="xus-field">{t("regionalFormats.firstDay")}<select className="xus-input" value={draft.weekStart} onChange={(event) => update("weekStart", Number(event.target.value))}>
          {days.map(([day, label]) => <option key={day} value={day}>{label}</option>)}
        </select></label>
        <fieldset><legend>{t("regionalFormats.weekend")}</legend>
          {days.map(([day, label]) => <label key={day}><input type="checkbox" checked={draft.weekendDays.includes(day)}
            onChange={(event) => update("weekendDays", event.target.checked ? [...draft.weekendDays, day] : draft.weekendDays.filter((value) => value !== day))} /> {label}</label>)}
        </fieldset>
        <BusyButton className="dialog-primary" type="submit" pending={saving}>{t("regionalFormats.save")}</BusyButton>
        {notice && <p role="status">{notice}</p>}
      </form>
    </div>
  </article>;
}
