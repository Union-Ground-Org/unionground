import { useEffect } from "react";
import { useLang } from "../../lib/LanguageContext.jsx";
import { StaffDeskFigures } from "./StaffDeskFigures.jsx";
import { figuresFromDeskTrends, useDeskTrends } from "./deskTrends.js";

/**
 * A staff desk's figure tiles and trends from its period read. `loadTrends(unit)` answers the read's payload; `labels` maps each
 * figure key the desk shows to its label, in order; `select(key)` may give a
 * tile { onSelect, active, controls } so it opens the desk's breakdown. While
 * loading, or when the read fails or is malformed, each tile says so and
 * offers Try again, never 0. `onPayload` hears the ready payload (null
 * otherwise), so a breakdown can describe the same period as its tile.
 * `restrictedNote(count)` words the line under the tiles when the read counts
 * restricted open cases (the Advisor desk): they are counted, never
 * opened, so the desk says so. `hiddenRule` is one more sentence, shown only
 * while a current figure is held back for privacy; it never says how
 * small the figure is. `current` supplies independently loaded snapshot
 * tiles. Those counts have no previous period and never enter the chart.
 */
export function DeskTrendsFigures({ loadTrends, labels, select, name, scope, onPayload, restrictedNote, hiddenRule, firstUnit, current }) {
  const { lang } = useLang();
  const { unit, setUnit, retry, status, payload } = useDeskTrends(loadTrends, firstUnit);
  useEffect(() => { onPayload?.(status === "ready" ? payload : null); }, [onPayload, payload, status]);
  const shaped = status === "ready" ? figuresFromDeskTrends(payload, labels, lang) : null;
  const shownStatus = status === "ready" && !shaped ? "error" : status;
  const figures = shaped?.figures ?? Object.entries(labels).map(([key, label]) => ({ key, label, value: null, history: [] }));
  const tiles = Object.entries(labels).flatMap(([key, label]) => {
    const action = select?.(key);
    if (current && Object.hasOwn(current.values, key)) {
      const value = current.values[key];
      const missing = current.status === "ready" && value === undefined;
      return [{ key, label: current.labels?.[key] ?? label, value, snapshot: true, floor: current.floor,
        status: missing ? "error" : current.status, onRetry: missing ? current.retry : undefined, ...action }];
    }
    const figure = figures.find((item) => item.key === key);
    return figure ? [{ ...figure, ...action }] : [];
  });
  const restricted = restrictedNote && shaped?.restrictedOpen > 0 ? restrictedNote(shaped.restrictedOpen) : null;
  const heldBack = hiddenRule && tiles.some((tile) => (tile.status ?? shownStatus) === "ready" && tile.value === null && tile.reason !== "history_unavailable");
  const resolvedScope = typeof scope === "function" ? scope(shaped) : scope;
  return <>
    <StaffDeskFigures status={shownStatus} figures={figures} tiles={tiles} floor={shaped?.floor} zone={shaped?.zone ?? undefined}
      unit={unit} onUnitChange={setUnit} onRetry={retry} name={name} scope={resolvedScope} />
    {restricted ? <p className="ug-desk-trends__note" data-desk-restricted-count={shaped.restrictedOpen}>{restricted}</p> : null}
    {heldBack ? <p className="ug-desk-trends__note" data-desk-hidden-rule>{hiddenRule}</p> : null}
  </>;
}
