import { useId } from "react";
import { useLang } from "../../lib/LanguageContext.jsx";
import { zonePlaceLabel } from "../../lib/groupTimeZoneModel.js";
import { countKey } from "../../lib/i18n.js";
import { NameText, setupRowDomId, typeLabel } from "./SetupRowEditor.jsx";

// What an Admin reads after Check and before Create. Four parts, in the
// order they matter: what cannot be added, what moves, what is added, what
// stays. Each line gives its place and its reason in words.
const PARTS = Object.freeze(["refused", "move", "create", "keep"]);
const REFUSED = Object.freeze({
  parent_refused: "group_parent_refused", is_chapter: "group_is_chapter", is_group: "group_is_group", same_as_unit: "group_same_as_unit",
  listed_twice: "group_listed_twice", name_taken: "group_name_taken", place_taken: "group_place_taken", not_ready: "group_not_ready",
  box_elsewhere: "group_box_elsewhere", box_kind: "group_box_kind", box_unassigned: "group_box_unassigned",
});
// A longer part starts closed under its count, as the existing chapters above it do.
const OPEN_LINES = 6;

function linesFor(line, t, lang) {
  const place = (path) => path || t("unions.setup.plan.top");
  const people = (list, total) => {
    const named = list.map((row) => `${row.name || t("unions.setup.plan.noName")}, ${t(`pulse.hats.${row.role}`)}`).join(" · ");
    return total > list.length ? t("unions.setup.plan.more", { people: named, count: total - list.length }) : named;
  };
  const counted = (key, count, values) => t(countKey(`unions.setup.plan.${key}`, count), { count, ...values });
  const out = [];
  if (line.action === "refused") return [t(`unions.setup.error.${REFUSED[line.reason] ?? "generic"}`)];
  if (line.chartOnly) return [t(line.box ? "unions.setup.plan.chartOnly" : "unions.setup.plan.chartHas")];
  if (line.action === "move") {
    out.push(t("unions.setup.plan.moves", { from: place(line.from), to: place(line.place) }));
    const { effects } = line;
    if (effects) {
      if (effects.gainsCount) out.push(counted("gains", effects.gainsCount, { people: people(effects.gains, effects.gainsCount) }));
      if (effects.losesCount) out.push(counted("loses", effects.losesCount, { people: people(effects.loses, effects.losesCount) }));
      if (!effects.gainsCount && !effects.losesCount) out.push(t("unions.setup.plan.sameReach"));
      if (effects.settings.length) out.push(t("unions.setup.plan.settings", { settings: effects.settings.map((key) => t(`unions.setup.plan.setting.${key}`)).join(" · ") }));
      if (effects.timeZone && effects.timeZoneAfter && effects.timeZone !== effects.timeZoneAfter) {
        out.push(t("unions.setup.plan.zone", { from: zonePlaceLabel(effects.timeZone, lang), to: zonePlaceLabel(effects.timeZoneAfter, lang) }));
      }
      if (effects.noticesGained) out.push(counted("noticesGained", effects.noticesGained));
      if (effects.noticesLost) out.push(counted("noticesLost", effects.noticesLost));
    }
  } else if (line.action === "create") {
    out.push(place(line.place));
    if (line.elsewhere) out.push(t("unions.setup.plan.elsewhere", { place: line.elsewhere }));
  } else {
    if (line.yours.place === null) out.push(t("unions.setup.plan.here"));
    else out.push(t(line.reason === "placed_by_admin" ? "unions.setup.plan.placedByAdmin" : "unions.setup.plan.yoursIn", { yours: place(line.yours.place), place: place(line.place) }));
    if (line.yours.name) out.push(t("unions.setup.plan.yoursNamed", { name: line.yours.name }));
  }
  if (line.relinked) out.push(t(line.type === "chapter" ? "unions.setup.plan.relinked" : "unions.setup.plan.relinkedGroup"));
  // A chapter the organization already has may not be drawn in its chart yet.
  if (line.box && line.action !== "create") out.push(t("unions.setup.plan.boxAdded"));
  return out;
}

// Stands beside Create and is never closed: an old council or office box
// becomes a chapter's, and that changes who sees it.
export function LinkedBoxes({ plan, id }) {
  const { t } = useLang();
  const boxes = plan.lines.filter((line) => line.linkedBox);
  if (plan.unchanged || boxes.length === 0) return null;
  return <section className="xus-form setup-plan" aria-labelledby={`${id}-title`}>
    <h3 className="xus-etitle" id={`${id}-title`}>{t(countKey("unions.setup.plan.boxes", boxes.length), { count: boxes.length })}</h3>
    <p className="xus-note" id={id}>{t("unions.setup.plan.boxesSeen")}</p>
    <ul className="setup-plan__lines">{boxes.map((line) => <li key={line.id}>
      <span className="setup-plan__name">{line.linkedBox}</span>{" "}
      <span className="xus-meta"><NameText template="unions.setup.plan.boxChapter" row={line.yours?.name ? { ...line, name: line.yours.name, origin: "own" } : line} /></span>
    </li>)}</ul>
  </section>;
}

export function ImportPlan({ plan, headingRef }) {
  const { t, lang } = useLang();
  const id = useId();
  const links = plan.lines.filter((line) => line.link).length;
  return <section className="xus-form setup-plan" aria-labelledby={`${id}-title`}>
    <h3 className="xus-etitle" id={`${id}-title`} tabIndex="-1" ref={headingRef}>{t("unions.setup.plan.title")}</h3>
    <p className="xus-note">{t(plan.unchanged ? "unions.setup.plan.nothing" : "unions.setup.plan.note")}</p>
    {PARTS.map((part) => {
      const lines = plan.lines.filter((line) => line.action === part);
      if (lines.length === 0) return null;
      return <details key={part} open={part === "refused" || part === "move" || lines.length <= OPEN_LINES}>
        <summary>{t(`unions.setup.plan.${part}`, { count: lines.length })}</summary>
        <ul className="setup-plan__lines">{lines.map((line) => {
          const [first, ...more] = linesFor(line, t, lang);
          return <li key={line.id}>
            {/* The name of a refused row leads to its field, where it can be changed or removed. */}
            <span className="setup-plan__name">{part === "refused"
              ? <a href={`#${setupRowDomId(line.id)}`} onClick={(event) => { event.preventDefault(); document.getElementById(setupRowDomId(line.id))?.focus(); }}><NameText row={line} /></a>
              : <NameText row={line} />}</span>{" "}
            <span className="xus-meta">{`${typeLabel(t, line.type)} · ${first}`}</span>
            {more.map((text) => <span className="xus-meta" key={text}>{text}</span>)}
          </li>;
        })}</ul>
      </details>;
    })}
    {links > 0 && <p className="xus-note">{t(countKey("unions.setup.plan.links", links), { count: links })}</p>}
    {plan.seats > 0 && <p className="xus-note">{t("unions.setup.plan.seats", { count: plan.seats })}</p>}
    {!plan.unchanged && <p className="xus-note">{t("unions.setup.plan.kept")}</p>}
  </section>;
}
