// The calendar widget (REQ-UG-ALT-PORT-SHELL-MOTION-HOME-20261030),
// ported from the prototype's components.js (C.calHtml, C.dayPanelHtml,
// C.monthStatsHtml, C.calBind): a month grid with up to three
// marks a day, arrow-key day moves, month paging, type chips, the selected
// day's records and the month's statistics. It reads the member's record
// index (recordIndex.js); the prototype's "announced two weeks ahead" donut
// needs an announcement date events do not carry, so the donut shows the
// share of the month's held meetings the member checked in to; deadlines and
// date-only entries are calendar records but never count as meetings.
import { useEffect, useRef, useState } from "react";
import { useLang } from "../lib/LanguageContext.jsx";
import { numberFormat, regionalDateTimeFormat, regionalLocaleFor } from "../lib/regionalFormats.js";
import { eventTypeText } from "../lib/i18n/eventTypes.js";
import { formatGroupMoment } from "../lib/i18n/zonedDates.js";
import { groupTimeZone, zoneDay } from "../lib/zoneTime.js";
import { Icon } from "./icons.jsx";
import { RECORD_COLOR, RECORD_TYPES, dayIndex } from "./recordIndex.js";
import { useStickySideLayout } from "../lib/stickySideLayout.js";
import "./fern-calendar.css";

const MARKS_PER_DAY = 3;

// UTC is only a coordinate for civil dates that have already been placed in
// the group's calendar. It makes month paging and day labels device independent.
const civilDate = (year, month, day) => new Date(Date.UTC(year, month, day));
const civilKey = (day) => Date.parse(`${day}T00:00:00Z`);

// A day's mark is a few words wide, and SAMPLE event titles
// begin with their chapter's name, so every mark read "Transportati...". The
// mark leaves out the event's own chapter name and the separator after it;
// the full title stays in its tooltip and on the day's list.
export function calendarMarkTitle(item) {
  const title = typeof item?.title === "string" ? item.title : "";
  const chapter = typeof item?.source?.chapterName === "string" ? item.source.chapterName.trim() : "";
  if (!chapter || !title.toLowerCase().startsWith(chapter.toLowerCase())) return item?.title;
  const after = title.slice(chapter.length);
  // Only a whole name: "Brightwaterfront picnic" keeps its first word.
  if (!/^[\s:·\-–—]/u.test(after)) return item.title;
  const rest = after.replace(/^[\s:·\-–—]+/u, "");
  if (!rest) return item.title;
  return rest.charAt(0).toLocaleUpperCase() + rest.slice(1);
}

function monthLabel(year, month, lang, formats) {
  return regionalDateTimeFormat(lang, { timeZone: "UTC", month: "long", year: "numeric" }, formats).format(civilDate(year, month, 1));
}

function longDay(time, lang, formats) {
  return regionalDateTimeFormat(lang, { timeZone: "UTC", weekday: "long", month: "long", day: "numeric", year: "numeric" }, formats).format(time);
}

export default function AltCalendar({ items, now = new Date(), onOpenItem = null, idPrefix = "ug-cal",
  fern = false, showStats = true, timeZone, selectedEventId = null }) {
  const { t, lang, regionalFormats } = useLang();
  // The month stays in view beside a
  // long day list.
  const stickySideRef = useStickySideLayout(":first-child");
  const weekStartDay = (regionalFormats?.weekStart ?? 1) % 7;
  const calendarLocale = regionalLocaleFor(lang, regionalFormats);
  const dayNumber = numberFormat(lang, regionalFormats);
  const zone = groupTimeZone(fern ? timeZone : null);
  const today = civilKey(zoneDay(now, zone));
  const recordZone = (item) => fern ? groupTimeZone(item.source?.timeZone ?? zone) : zone;
  const recordDay = (item) => civilKey(item.calendarDate ?? zoneDay(item.at, recordZone(item)));
  const [state, setState] = useState(() => {
    const linked = fern && selectedEventId ? items.find((item) => item.type === "event" && item.source?.id === selectedEventId) : null;
    const sel = linked ? recordDay(linked) : today;
    const date = new Date(sel);
    return { year: date.getUTCFullYear(), month: date.getUTCMonth(), sel, types: new Set(RECORD_TYPES) };
  });
  const focusSel = useRef(false);
  const gridRef = useRef(null);
  const index = dayIndex(items, recordDay);
  const visible = (item) => state.types.has(item.type);

  useEffect(() => {
    if (!focusSel.current) return;
    focusSel.current = false;
    gridRef.current?.querySelector(`[data-day="${state.sel}"]`)?.focus();
  }, [state.sel, state.month, state.year]);

  const select = (time, focus = true) => {
    const date = new Date(time);
    focusSel.current = focus;
    setState((current) => ({ ...current, sel: time, year: date.getUTCFullYear(), month: date.getUTCMonth() }));
  };
  const page = (step) => setState((current) => {
    const first = civilDate(current.year, current.month + step, 1);
    const end = civilDate(first.getUTCFullYear(), first.getUTCMonth() + 1, 1).getTime();
    return { ...current, year: first.getUTCFullYear(), month: first.getUTCMonth(), sel: today >= first.getTime() && today < end ? today : first.getTime() };
  });
  const toggleType = (type) => setState((current) => {
    const types = new Set(current.types);
    if (types.has(type) && types.size > 1) types.delete(type); else types.add(type);
    return { ...current, types };
  });
  const onKeyDown = (event) => {
    const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[event.key];
    if (!step) return;
    event.preventDefault();
    const date = new Date(state.sel);
    select(civilDate(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate() + step).getTime());
  };

  const first = civilDate(state.year, state.month, 1);
  const lead = (first.getUTCDay() - weekStartDay + 7) % 7;
  const daysIn = civilDate(state.year, state.month + 1, 0).getUTCDate();
  const cells = [];
  if (!fern) for (let index_ = 0; index_ < lead; index_ += 1) cells.push(<div key={`blank-${index_}`} className="ug-cal-day ug-blank" aria-hidden="true" />);
  const startDay = fern ? 1 - lead : 1;
  const endDay = fern ? Math.ceil((lead + daysIn) / 7) * 7 - lead : daysIn;
  for (let day = startDay; day <= endDay; day += 1) {
    const date = civilDate(state.year, state.month, day);
    const time = date.getTime();
    const dayItems = (index.get(time) ?? []).filter(visible);
    const selected = time === state.sel;
    const label = `${longDay(time, lang, regionalFormats)}${time === today ? `, ${t("altShell.today")}` : ""}: ${dayItems.length ? t("altShell.calItems", { count: dayItems.length }) : t("altShell.calNothing")}`;
    cells.push(
      <button
        key={time}
        type="button"
        data-day={time}
        className={["ug-cal-day", time < today ? "ug-past" : "", time === today ? "ug-today" : "", selected ? "ug-sel" : ""].filter(Boolean).join(" ")}
        aria-label={fern ? undefined : label}
        aria-current={fern && time === today ? "date" : undefined}
        aria-pressed={selected}
        data-adjacent={fern && date.getUTCMonth() !== state.month ? "" : undefined}
        tabIndex={selected ? 0 : -1}
        onClick={() => select(time)}
      >
        <span className={fern ? "fern-calendar__number" : undefined}>{dayNumber.format(date.getUTCDate())}</span>
        {fern ? (
          <>
            <span className="fern-calendar__marks">
              {dayItems.slice(0, 2).map((item) => <span key={item.id} className="fern-calendar__mark" data-type={item.type} title={typeof item.title === "string" ? item.title : undefined}>{calendarMarkTitle(item)}</span>)}
              {dayItems.length > 2 && <span className="fern-calendar__more">+{dayItems.length - 2}</span>}
            </span>
            <span className="sr-only">{label}</span>
          </>
        ) : (
          <span className="ug-marks" aria-hidden="true">
            {dayItems.slice(0, MARKS_PER_DAY).map((item) => <span key={item.id} className="ug-cal-mark" style={{ background: RECORD_COLOR[item.type] }}>{t(`altShell.typeMark_${item.type}`)}</span>)}
            {dayItems.length > MARKS_PER_DAY ? <span className="ug-cal-mark ug-more">+{dayItems.length - MARKS_PER_DAY}</span> : null}
          </span>
        )}
      </button>,
    );
  }
  const weekdays = Array.from({ length: 7 }, (_, offset) => civilDate(2026, 0, 4 + weekStartDay + offset).toLocaleDateString(calendarLocale, { timeZone: "UTC", weekday: "short" }));

  const selItems = (index.get(state.sel) ?? []).filter(visible);
  const monthStart = first.getTime();
  const monthEnd = civilDate(state.year, state.month + 1, 1).getTime();
  const monthItems = [...index].filter(([day]) => day >= monthStart && day < monthEnd).flatMap(([, records]) => records);
  const inMonth = monthItems.filter(visible);
  const counts = Object.fromEntries(RECORD_TYPES.map((type) => [type, inMonth.filter((item) => item.type === type).length]));
  const heldMeetings = monthItems.filter((item) => item.type === "event" && item.kind === "meeting" && !item.calendarDate && (!fern || !item.source?.cancelledAt) && item.at < now);
  const attended = heldMeetings.filter((item) => item.source?.checkedIn === true).length;
  const pct = heldMeetings.length ? Math.round((attended / heldMeetings.length) * 100) : 0;
  const radius = 34;
  const circumference = 2 * Math.PI * radius;
  const month = monthLabel(state.year, state.month, lang, regionalFormats);

  const legacyDayPanel = !fern && (
    <div className="ug-day-panel" aria-live="polite" id={`${idPrefix}-day`}>
      <h4>{longDay(state.sel, lang, regionalFormats)}{state.sel === today ? ` · ${t("altShell.today")}` : ""}</h4>
      {selItems.length ? selItems.map((item, row) => {
        const desc = `${idPrefix}-record-${row}`;
        const kindOnly = item.type === "event" && (item.kind !== "meeting" || item.calendarDate);
        const stamp = kindOnly ? eventTypeText(lang, item.kind) : formatGroupMoment(item.at, lang, zone, regionalFormats);
        return (
          <button key={item.id} type="button" className="ug-day-ev ug-as-link" aria-label={t("altShell.calOpen", { type: t(`altShell.type_${item.type}`), title: item.title })} aria-describedby={desc} onClick={onOpenItem ? () => onOpenItem(item) : undefined}>
            <span className="ug-av ug-av-sm" aria-hidden="true" style={{ background: RECORD_COLOR[item.type], color: "#fff" }}>{t(`altShell.typeMark_${item.type}`)}</span>
            <span><b>{item.title}</b><span id={desc}>{kindOnly ? stamp : <time dateTime={item.at.toISOString()}>{stamp}</time>}{item.sub && ` · ${item.sub}`}</span></span>
            <span className="ug-tag">{t(`altShell.type_${item.type}`)}</span>
          </button>
        );
      }) : <p className="ug-day-none">{t("altShell.calNothingDay")}</p>}
    </div>
  );
  const agenda = fern && (
    <section className="fern-calendar__agenda" aria-labelledby={`${idPrefix}-day`} aria-live="polite">
      <h2 className="fern-calendar__day-title" id={`${idPrefix}-day`}>{longDay(state.sel, lang, regionalFormats)}{state.sel === today ? ` · ${t("altShell.today")}` : ""}</h2>
      {selItems.length ? selItems.map((item) => {
        const kind = item.type !== "event" ? t(`altShell.type_${item.type}`)
          : item.kind === "meeting" ? t("mevents.meetingKind") : eventTypeText(lang, item.kind);
        const stamp = item.calendarDate ? null : formatGroupMoment(item.at, lang, recordZone(item), regionalFormats);
        const event = item.type === "event" ? item.source : null;
        const status = event?.cancelledAt ? "cancelled" : event?.checkedIn ? "checkedIn" : event?.rsvpStatus === "going" && !event.isPast ? "going" : null;
        return <button key={item.id} type="button" className="fern-calendar__entry" onClick={() => onOpenItem(item)}>
          <span className="fern-calendar__kind" data-type={item.type}>{kind}</span>
          <strong className="fern-calendar__entry-title">{item.title}</strong>
          {stamp && <time className="fern-calendar__entry-time" dateTime={item.at.toISOString()}>{stamp}</time>}
          {item.sub && <span className="fern-calendar__entry-note">{item.sub}</span>}
          {status && <span className="fern-calendar__status" data-status={status}>{t(`mevents.${status}`)}</span>}
        </button>;
      }) : <p className="fern-calendar__empty">{t("altShell.calNothingDay")}</p>}
    </section>
  );
  const monthGrid = (
    <>
      <div className="ug-cal-dow" aria-hidden="true">{weekdays.map((day) => <div className={fern ? "fern-calendar__weekday" : undefined} key={day}>{day}</div>)}</div>
      {/* Arrow keys move between day buttons and can change the month. */}
      <div ref={gridRef} className="ug-cal-days" role="group" aria-label={month} onKeyDown={onKeyDown}>{cells}</div>
    </>
  );
  const stats = showStats && (
    <div className="ug-cal-side">
      <h3>{t("altShell.calStats", { month })}</h3>
      <div className="ug-stat-row">
        <div className="ug-stat">
          <h4>{t("altShell.calRecords")}</h4>
          <div className="ug-n ug-tnum">{inMonth.length}</div>
          <div className="ug-stackbar" aria-hidden="true">{RECORD_TYPES.map((type) => <i key={type} style={{ flex: counts[type] || 0.001, background: RECORD_COLOR[type] }} />)}</div>
          <div className="ug-kv">{RECORD_TYPES.map((type) => <span key={type}>{t(`altShell.typePlural_${type}`)}<span>{counts[type]}</span></span>)}</div>
        </div>
        <div className="ug-stat">
          <h4>{t("altShell.calAttended")}</h4>
          <div className="ug-donut-wrap">
            <svg className="ug-donut" viewBox="0 0 84 84" role="img" aria-label={t("altShell.calAttendedLabel", { pct })}>
              <circle cx="42" cy="42" r={radius} fill="none" stroke="var(--ug-panel)" strokeWidth="12" />
              <circle cx="42" cy="42" r={radius} fill="none" stroke="var(--ug-hero)" strokeWidth="12" strokeDasharray={`${((pct / 100) * circumference).toFixed(1)} ${circumference.toFixed(1)}`} transform="rotate(-90 42 42)" strokeLinecap="round" />
              <text x="42" y="47" textAnchor="middle" style={{ font: "600 16px var(--ug-display)", fill: "var(--ug-ink)" }}>{pct}%</text>
            </svg>
            <p>{t("altShell.calAttendedBody", { attended, total: heldMeetings.length })}</p>
          </div>
        </div>
      </div>
    </div>
  );
  return (
    <div className={`ug-cal-grid${fern ? " fern-calendar" : ""}`} ref={fern ? stickySideRef : undefined} data-sticky-side-layout={fern ? "" : undefined}>
      <div>
        <div className="ug-cal">
          <div className="ug-cal-top">
            <button className="ug-cal-nav" type="button" aria-label={t("altShell.calPrev")} onClick={() => page(-1)}><Icon name="left" /></button>
            {fern ? <h2 className="fern-calendar__month-title" aria-live="polite">{month.charAt(0).toLocaleUpperCase(calendarLocale) + month.slice(1)}</h2> : <h3 aria-live="polite">{month}</h3>}
            <button className="ug-cal-nav" type="button" aria-label={t("altShell.calNext")} onClick={() => page(1)}><Icon name="right" /></button>
            <button className={`ug-btn ug-btn-soft ug-btn-xs${fern ? " fern-calendar__today" : ""}`} type="button" onClick={() => select(today)}>{t("altShell.today")}</button>
          </div>
          {fern ? <div className="fern-calendar__scroll">
            <p className="fern-calendar__scroll-note">{t("mevents.calendarScroll")}</p>
            {monthGrid}
          </div> : monthGrid}
          {showStats && <div className="ug-cal-legend">
            {RECORD_TYPES.map((type) => (
              <button key={type} type="button" className="ug-chip ug-cal-chip" aria-pressed={state.types.has(type)} onClick={() => toggleType(type)}>
                {fern ? <i className="fern-calendar__legend-dot" data-type={type} aria-hidden="true" /> : <i style={{ background: RECORD_COLOR[type] }} />}{t(`altShell.typePlural_${type}`)}
              </button>
            ))}
          </div>}
          <div className="ug-cal-tz">{t("altShell.calTz")}</div>
        </div>
        {!fern && legacyDayPanel}
      </div>
      {fern ? <div className="fern-calendar__side">{agenda}{stats}</div> : stats}
    </div>
  );
}
