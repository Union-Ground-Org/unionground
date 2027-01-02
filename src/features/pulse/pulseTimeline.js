import { pulseRowsReleased } from "./pulseCharts.js";
import { consecutiveMonths } from "./pulseInsights.js";

export const NOTE_LIMIT = 100;
export const NOTE_MONTHS = 120;
export const MAX_GOAL = 999;

export function timelineAvailable({ spec, figures }) {
  return spec?.breakdown === "month" && pulseRowsReleased(figures) && consecutiveMonths(figures.rows);
}

export function timelineScope(spec, scope) {
  return JSON.stringify([scope, spec.measure, spec.breakdown, spec.level || "chapter", spec.unitID || "", spec.caseType || ""]);
}

export function goalValue(value) {
  if (value === "" || value == null) return null;
  if (typeof value !== "number" && (typeof value !== "string" || !/^\d+$/.test(value))) throw new Error("Invalid monthly goal.");
  const target = Number(value);
  if (!Number.isInteger(target) || target < 1 || target > MAX_GOAL) throw new Error("Invalid monthly goal.");
  return target;
}

// The server's note rule (save_pulse_chart_note): 1 to 100 characters once
// spaces (only spaces, as btrim does) are trimmed, no control character
// anywhere (line breaks included) and no < or >.
export function noteTextAllowed(text) {
  const body = typeof text === "string" ? text.replace(/^ +| +$/g, "") : "";
  return body.length >= 1 && [...body].length <= NOTE_LIMIT && ![...body].some((character) => {
    const code = character.codePointAt(0);
    return code < 32 || (code >= 127 && code <= 159) || character === "<" || character === ">";
  });
}

function noteAction(action) {
  if (!["save", "publish", "withdraw", "remove"].includes(action)) throw new Error("Unknown note action.");
}

// Live notes: read from the chart the server returned
// and changed through save_pulse_chart_note. The server returns every note to
// the owner and only published notes, while the chart's audience and measure
// are unchanged, to anyone else; a download read carries no notes. A note the
// server confirmed since the list was read is kept here until a newer list
// revision replaces it.
export function liveNotes(write) {
  const confirmed = new Map();

  function current(chart, month) {
    const stored = chart.notes?.find((entry) => entry.month === month);
    const local = confirmed.get(chart.id)?.get(month);
    return local && (!stored || local.revision > stored.revision) ? local : stored;
  }

  function read(hat, chart, month, audience = false) {
    if (!timelineAvailable(chart) || !chart.figures.rows.some((row) => row.label === month)) throw new Error("Note unavailable.");
    const note = current(chart, month);
    if (audience || !chart.owned) return note?.shared && note.text ? { text: note.text, month } : null;
    return note ? { text: note.text, shared: note.shared, revision: note.revision } : { text: "", shared: false, revision: 0 };
  }

  return {
    live: true,
    read,
    // Only months the chart still shows: a note whose month has left the
    // window cannot be opened, so it must not hold the chart's audience.
    hasNotes: (id, chart) => Boolean(chart) && [...(chart.notes ?? []).map((note) => note.month), ...(confirmed.get(chart.id)?.keys() ?? [])]
      .some((month) => chart.figures?.rows?.some((row) => row.label === month) && current(chart, month)?.text),
    async change(hat, chart, month, expected, action, text) {
      noteAction(action);
      const prior = read(hat, chart, month);
      if (!chart.owned || prior.revision !== expected) throw new Error("Note changed.");
      if (action === "save" && !noteTextAllowed(text)) throw new Error("Invalid note.");
      if (action !== "save" && !prior.text) throw new Error("Note unavailable.");
      const note = savedNote(await write(hat, chart.id, month, expected, action, action === "save" || action === "publish" ? text : null));
      if (note.month !== month || note.revision <= expected) throw new Error("Note could not be verified.");
      if (!confirmed.has(chart.id)) confirmed.set(chart.id, new Map());
      confirmed.get(chart.id).set(month, note);
      return { text: note.text, shared: note.shared, revision: note.revision };
    },
  };
}

// One note as the server returns it. Anything else is refused, never shown.
export function isSavedNote(value) {
  return Boolean(value) && typeof value === "object" && /^\d{4}-(0[1-9]|1[0-2])$/.test(value.month ?? "")
    && typeof value.text === "string" && [...value.text].length <= NOTE_LIMIT && typeof value.shared === "boolean"
    && Number.isInteger(value.revision) && value.revision >= 0;
}

export function savedNote(value) {
  if (!isSavedNote(value)) throw new Error("Note could not be verified.");
  return { month: value.month, text: value.text, shared: value.shared, revision: value.revision };
}

// PREVIEW only. A chart read, a download and a note read have separate
// payloads. No browser persistence and no change to the live RPC contract.
export function previewNotes(findChart) {
  const entries = new Map();
  let revision = 0;

  function check(hat, snapshot, month, audience) {
    const current = findChart(hat, snapshot.id);
    if (!current?.owned || !snapshot.owned || !timelineAvailable(current) || !current.figures.rows.some((row) => row.label === month)
      || current.title !== snapshot.title || current.scope !== snapshot.scope
      || JSON.stringify(current.spec) !== JSON.stringify(snapshot.spec)
      || (audience && (current.scope === "personal" || current.figures.person))) {
      throw new Error("Note unavailable.");
    }
  }

  function read(hat, chart, month, audience = false) {
    check(hat, chart, month, audience);
    const note = entries.get(chart.id)?.get(month);
    if (audience) return note?.shared ? { text: note.text, month } : null;
    return note ? { ...note } : { text: "", shared: false, revision: 0 };
  }

  return {
    read,
    hasNotes: (id) => Array.from(entries.get(id)?.values() ?? []).some((note) => note.text),
    change(hat, chart, month, expected, action, text) {
      check(hat, chart, month, action === "publish");
      const prior = read(hat, chart, month);
      if (prior.revision !== expected) throw new Error("Note changed.");
      noteAction(action);
      if (action !== "save" && !prior.text) throw new Error("Note unavailable.");
      const next = action === "save" ? text.trim() : prior.text;
      if (!noteTextAllowed(next)) throw new Error("Invalid note.");
      if (action === "publish" && (prior.shared || text !== prior.text)) throw new Error("Review the saved note.");
      // Editing never republishes. Retain a version even on deletion so a
      // stale review or an unconfirmed request cannot bring the text back.
      const note = { text: action === "remove" ? "" : next, shared: action === "publish", revision: ++revision };
      if (!entries.has(chart.id)) entries.set(chart.id, new Map());
      entries.get(chart.id).set(month, note);
      return { ...note };
    },
  };
}
