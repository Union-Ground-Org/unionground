// The website Work page's "Also needs you" block (area 5). Under the
// My work filter only, one block above whichever view the person uses holds
// the rest of their work: open cases, forms to finish, open reminders, votes
// not yet cast and coming appointments, sorted by when each is due. It folds,
// and it is not drawn when there is nothing in it. Each row opens its own page.
// With two kinds or more its header carries kind chips.
import { useEffect, useMemo, useRef, useState } from "react";
import { ChevronDown, ChevronRight } from "lucide-react";
import { templateByKey } from "../lib/formTemplates.js";
import { builtInNameTemplate, pinnedFormTemplate } from "../lib/formTemplateScope.js";
import { useGroupTimeZone } from "../lib/groupTimeZones.js";
import { myWorkOtherChipKinds, myWorkOtherRows } from "../lib/myWorkOtherWork.js";
import { dateTimeFormat } from "../lib/i18n.js";
import { zoneLabel } from "../lib/zoneTime.js";
import { SnapshotReadError, UlpReadError } from "./SnapshotReadError.jsx";
import SpokenMessage from "./SpokenMessage.jsx";

const KIND_KEYS = Object.freeze({
  case: "tasks.myWork.kind.case",
  form: "tasks.myWork.kind.form",
  reminder: "tasks.myWork.kind.reminder",
  vote: "tasks.myWork.kind.vote",
  appointment: "tasks.myWork.kind.appointment",
});
const CHIP_KEYS = Object.freeze({
  case: "tasks.myWork.chip.case",
  form: "tasks.myWork.chip.form",
  reminder: "tasks.myWork.chip.reminder",
  vote: "tasks.myWork.chip.vote",
  appointment: "tasks.myWork.chip.appointment",
});

function lookup(t, key, fallback) {
  const value = t(key);
  return value === key ? t(fallback) : value;
}

export function MyWorkAlsoNeedsYou({ data, chapterId, lang, t, loadReminders = null, onOpen, retrySnapshot = null }) {
  const zone = useGroupTimeZone({ chapterId });
  const [reminders, setReminders] = useState(loadReminders ? undefined : []);
  const [open, setOpen] = useState(true);
  const [kind, setKind] = useState("all");

  // The loader may be a new function on every render of the shell; read the
  // latest through a ref and read again only when the page's data refreshes.
  const loaderRef = useRef(loadReminders);
  loaderRef.current = loadReminders;
  const hasLoader = Boolean(loadReminders);
  useEffect(() => {
    const load = loaderRef.current;
    if (!load) return undefined;
    let active = true;
    Promise.resolve().then(load).then(
      (items) => { if (active) setReminders(Array.isArray(items) ? items : null); },
      () => { if (active) setReminders(null); },
    );
    return () => { active = false; };
  }, [data, hasLoader]);

  const rows = useMemo(() => {
    const clock = (value) => {
      const at = new Date(value);
      if (Number.isNaN(at.getTime())) return "";
      const time = dateTimeFormat(lang, { timeZone: zone, weekday: "short", hour: "numeric", minute: "2-digit" }).format(at); // zone-labelled
      return `${time} ${zoneLabel(at, zone)}`;
    };
    return myWorkOtherRows({ ...data, reminders: reminders ?? [] }, {
      zone,
      nowMs: Date.now(),
      words: {
        case: (item) => ({ title: item.title, place: item.stepLabel || item.type || "" }),
        form: (item) => ({
          title: t((pinnedFormTemplate(item, data.formTemplateVersions, data.formTemplates, templateByKey)
            || builtInNameTemplate(item, templateByKey))?.titleKey || "forms.nameUnavailable"),
          place: t(item.status === "returned" ? "tasks.myWork.formReturned" : "tasks.myWork.formDraft"),
        }),
        reminder: (item) => ({
          title: item.available === false ? t("tasks.myWork.reminderUnavailable") : (item.title?.trim() || t("tasks.myWork.kind.reminder")),
          place: item.note?.trim() || clock(item.remindAt),
        }),
        vote: (item) => ({ title: item.title, place: t("tasks.myWork.closes", { time: clock(item.closesAt) }) }),
        appointment: (item) => ({ title: lookup(t, `appt.type.${item.type}`, "appt.typeUnavailable"), place: clock(item.startsAt) }),
      },
    });
  }, [data, reminders, zone, lang, t]);

  const chips = myWorkOtherChipKinds(rows);
  const inForce = kind !== "all" && chips.includes(kind) ? kind : "all";
  const shown = inForce === "all" ? rows : rows.filter((row) => row.kind === inForce);
  const remindersFailed = reminders === null;
  // A case row whose filing date is withheld never passes as undated.
  const filingFailed = (data.cases ?? []).some((item) => item.ulpUnavailable && rows.some((row) => row.key === `case:${item.id}`));

  // Nor does its next known date pass as the first one when the steps' own
  // deadlines were not read; Home and My cases say the same.
  const stepsFailed = Boolean(data.stepDeadlinesUnavailable) && rows.some((row) => row.kind === "case");

  if (rows.length === 0 && !remindersFailed) return null;

  const dueWord = (due) => dateTimeFormat(lang, { month: "short", day: "numeric", timeZone: "UTC" })
    .format(new Date(`${due}T12:00:00Z`));

  return (
    <section className="mywork-also" aria-labelledby="mywork-also-title">
      <header className="mywork-also__head">
        <button type="button" className="mywork-also__toggle" aria-expanded={open} onClick={() => setOpen((value) => !value)}>
          {open ? <ChevronDown size={16} aria-hidden="true" /> : <ChevronRight size={16} aria-hidden="true" />}
          <span id="mywork-also-title">{t("tasks.myWork.alsoNeedsYou")}</span>
          <b className="mywork-also__count">{rows.length}</b>
        </button>
        {open && chips.length > 1 && (
          <div className="mywork-also__chips" role="group" aria-label={t("tasks.myWork.kinds")}>
            {["all", ...chips].map((id) => (
              <button key={id} type="button" aria-pressed={inForce === id} onClick={() => setKind(id)}>
                {t(id === "all" ? "tasks.myWork.chip.all" : CHIP_KEYS[id])}
              </button>
            ))}
          </div>
        )}
      </header>
      {open && (
        <>
          {remindersFailed && <SpokenMessage className="mywork-also__note">{t("tasks.myWork.remindersFailed")}</SpokenMessage>}
          {stepsFailed && <div className="mywork-also__note"><SnapshotReadError message="tasks.myWork.stepDeadlinesFailed"
            onRetry={retrySnapshot ? () => retrySnapshot("table:casework_deadlines") : null} /></div>}
          {filingFailed && <div className="mywork-also__note"><UlpReadError retrySnapshot={retrySnapshot} /></div>}
          {shown.length > 0 && (
            <ul className="mywork-also__rows">
              {shown.map((row) => {
                const kindWord = t(KIND_KEYS[row.kind]);
                return (
                  <li key={row.key}>
                    <a
                      className="mywork-also__row"
                      href={row.href}
                      onClick={(event) => { if (onOpen) { event.preventDefault(); onOpen(row.href); } }}
                    >
                      <span className="mywork-also__mark" aria-hidden="true">{kindWord.slice(0, 1).toUpperCase()}</span>
                      <span className="mywork-also__text">
                        <span className="mywork-also__title">{row.title}</span>
                        <span className="mywork-also__meta">{row.place ? `${kindWord} · ${row.place}` : kindWord}</span>
                        {/* Too long to stand beside the title on a phone, so it takes the line below. */}
                        {(row.earliest || row.estimate) && <span className="mywork-also__due">{t(row.earliest ? "caseworkUlp.chipEarliest" : "caseworkUlp.chip", { date: dueWord(row.due) })}</span>}
                        {/* The law's date can be counted from the day the case was opened. */}
                        {row.earliest && <span className="mywork-also__meta">{t("caseworkUlp.earliestIsEstimate")}</span>}
                      </span>
                      {row.due && !row.earliest && !row.estimate && <span className="mywork-also__due">{dueWord(row.due)}</span>}
                    </a>
                  </li>
                );
              })}
            </ul>
          )}
        </>
      )}
    </section>
  );
}
