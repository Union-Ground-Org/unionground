import { useId, useMemo, useRef, useState } from "react";
import { Clock3 } from "lucide-react";
import { WorkspaceSection } from "../../components/WorkspacePages.jsx";
import { BusyButton } from "../../components/BusyControls.jsx";
import { useLang } from "../../lib/LanguageContext.jsx";
import { PLANE_CARD_CLASS } from "../../lib/staffPlaneStyles.js";
import { runBusyWrite } from "../../lib/busyWrite.js";
import { groupTimeZoneFailure, needsZoneConfirmation, suggestedTimeZone, timeZoneChoices, useGroupTimeZones } from "../../lib/groupTimeZones.js";
import "../../lib/i18n/features/groupTimeZonesStrings.js";
import "./groupTimeZones.css";
import { failedSaveKey } from "../../lib/lostReply.js";

// Part 3b: the
// organization's zone, each chapter's and each unit's or worksite's, on the
// admin Organization page. The card draws nothing while the switch
// features.governance.group_time_zones is held (the read answers
// {released: false}) and in the fixture demo (no provider). Every picker
// offers the full world list; a chapter or unit can go back to the zone above
// it. Until an admin confirms the organization's zone the card asks, with
// the browser's zone as the suggestion.

function ZonePicker({ id, value, onChange, inherit, choices, label }) {
  // An engine without the world list takes the name typed; the server checks
  // it against its own list.
  if (!choices.length) {
    return <input id={id} className="xus-input" value={value} aria-label={label} maxLength={64} onChange={(event) => onChange(event.target.value)} />;
  }
  const known = !value || choices.includes(value);
  return <select id={id} className="xus-input" value={value} aria-label={label} onChange={(event) => onChange(event.target.value)}>
    {inherit !== null && <option value="">{inherit}</option>}
    {!known && <option value={value}>{value}</option>}
    {choices.map((zone) => <option key={zone} value={zone}>{zone}</option>)}
  </select>;
}

function ZoneRow({ rowKey, label, saved, inherit, canChange, choices, busyRef, onSave }) {
  const { t } = useLang();
  const id = useId();
  const [draft, setDraft] = useState(saved ?? "");
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState("");
  const [lastSaved, setLastSaved] = useState(saved ?? "");
  if ((saved ?? "") !== lastSaved) {
    setLastSaved(saved ?? "");
    setDraft(saved ?? "");
  }
  const changed = draft !== (saved ?? "") && (inherit !== null || draft.trim() !== "");
  const display = saved || inherit;

  function save(event) {
    event.preventDefault();
    if (!changed || busy) return undefined;
    return runBusyWrite(busyRef, rowKey, async () => {
      setBusy(true); setFailure("");
      try {
        await onSave(draft.trim() || null);
      } catch (error) {
        setFailure(failedSaveKey(error, `groupTimeZones.${groupTimeZoneFailure(error)}`));
      } finally {
        setBusy(false);
      }
    });
  }

  if (!canChange) {
    return <div className="xus-field" data-zone-row={rowKey}><span>{label}</span><span>{display}</span></div>;
  }
  return <form className="xus-field" data-zone-row={rowKey} onSubmit={save}>
    <label htmlFor={id}>{label}</label>
    <ZonePicker id={id} value={draft} onChange={setDraft} inherit={inherit} choices={choices} label={t("groupTimeZones.zoneFor", { group: label })} />
    {changed && <BusyButton type="submit" className="xus-btn xus-btn--go" pending={busy}>{busy ? t("auth.working") : t("groupTimeZones.save")}</BusyButton>}
    {failure && <p className="xus-note xus-note--error" role="alert">{t(failure)}</p>}
  </form>;
}

function ConfirmZone({ zones, choices, busyRef, onSave }) {
  const { t } = useLang();
  const id = useId();
  const suggestion = useMemo(() => suggestedTimeZone(choices), [choices]);
  const [draft, setDraft] = useState(suggestion ?? zones.organization.timeZone);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState("");

  function confirm(event) {
    event.preventDefault();
    if (busy || !draft.trim()) return undefined;
    return runBusyWrite(busyRef, "confirm", async () => {
      setBusy(true); setFailure("");
      try {
        await onSave(draft.trim());
      } catch (error) {
        setFailure(failedSaveKey(error, `groupTimeZones.${groupTimeZoneFailure(error)}`));
      } finally {
        setBusy(false);
      }
    });
  }

  return <form className="xus-callout" data-zone-confirm onSubmit={confirm}>
    <h3 className="xus-etitle">{t("groupTimeZones.confirmTitle")}</h3>
    <p className="xus-note">{suggestion ? t("groupTimeZones.confirmBody", { zone: suggestion }) : t("groupTimeZones.confirmBodyNoSuggestion")}</p>
    <label htmlFor={id}>{t("groupTimeZones.organization")}</label>
    <ZonePicker id={id} value={draft} onChange={setDraft} inherit={null} choices={choices} label={t("groupTimeZones.zoneFor", { group: t("groupTimeZones.organization") })} />
    {!choices.length && <p className="xus-note">{t("groupTimeZones.typeHint")}</p>}
    <BusyButton type="submit" className="xus-btn xus-btn--go" pending={busy}>{busy ? t("auth.working") : t("groupTimeZones.confirm")}</BusyButton>
    {failure && <p className="xus-note xus-note--error" role="alert">{t(failure)}</p>}
  </form>;
}

export function GroupTimeZonesCard({ onNotice = () => {} }) {
  const { t } = useLang();
  const groupZones = useGroupTimeZones();
  const busyRef = useRef(new Set());
  const choices = useMemo(timeZoneChoices, []);
  const zones = groupZones?.zones;
  if (!zones?.released || typeof groupZones.update !== "function") return null;

  const save = (target) => async (timeZone) => {
    await groupZones.update({ ...target, timeZone });
    onNotice(t("groupTimeZones.saved"));
  };
  const organizationZone = zones.organization.timeZone;
  const unitsByChapter = (chapterId) => zones.units.filter((unit) => unit.chapterId === chapterId);

  return <WorkspaceSection name="admin-organization"><article id="admin-time-zones" className={`${PLANE_CARD_CLASS} xus-card role-section-target group-time-zones`} tabIndex="-1">
    <header className="xus-cardhead">
      <span className="xus-glyph" aria-hidden="true"><Clock3 size={18} /></span>
      <div className="xus-cardhead__copy"><h2 className="xus-cardttl">{t("groupTimeZones.title")}</h2><p className="xus-cardsub">{t("groupTimeZones.sub")}</p></div>
    </header>
    <div className="xus-cardbody xus-form">
      {needsZoneConfirmation(zones) && <ConfirmZone zones={zones} choices={choices} busyRef={busyRef} onSave={save({})} />}
      {!needsZoneConfirmation(zones) && <ZoneRow rowKey="organization" label={t("groupTimeZones.organization")} saved={organizationZone}
        inherit={null} canChange={zones.organization.canChange} choices={choices} busyRef={busyRef} onSave={save({})} />}
      {!zones.organization.confirmed && !zones.organization.canChange && <p className="xus-note">{t("groupTimeZones.notConfirmed")}</p>}
      {zones.chapters.length > 0 && <section aria-label={t("groupTimeZones.chapters")}>
        <h3 className="xus-etitle">{t("groupTimeZones.chapters")}</h3>
        {zones.chapters.map((chapter) => <div key={chapter.chapterId}>
          <ZoneRow rowKey={`chapter:${chapter.chapterId}`} label={chapter.name} saved={chapter.ownTimeZone}
            inherit={t("groupTimeZones.sameAsOrganization", { zone: organizationZone })} canChange={chapter.canChange}
            choices={choices} busyRef={busyRef} onSave={save({ chapterId: chapter.chapterId })} />
          {unitsByChapter(chapter.chapterId).length > 0 && <ul className="xus-list" aria-label={t("groupTimeZones.units")}>
            {unitsByChapter(chapter.chapterId).map((unit) => <li key={unit.unitId}>
              <ZoneRow rowKey={`unit:${unit.unitId}`} label={unit.name} saved={unit.ownTimeZone}
                inherit={t("groupTimeZones.sameAsChapter", { zone: chapter.timeZone ?? organizationZone })} canChange={chapter.canChange}
                choices={choices} busyRef={busyRef} onSave={save({ chapterId: chapter.chapterId, unitId: unit.unitId })} />
            </li>)}
          </ul>}
        </div>)}
      </section>}
      {zones.chapters.some((chapter) => !chapter.canChange) && <p className="xus-note">{t("groupTimeZones.viewOnly")}</p>}
      <p className="xus-note">{t("groupTimeZones.changeNote")}</p>
    </div>
  </article></WorkspaceSection>;
}
