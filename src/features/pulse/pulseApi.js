// The website's Pulse reads and writes: the same RPCs the app calls
// (apps/mobile/src/services/savedPulseCharts.ts). Every figure comes from
// preview_pulse_chart or read_pulse_chart, which apply the floor server-side;
// a failed read is an error, never an empty chart.
import { pulseChartFigures, pulseChartOptions, savedPulseChart, savedPulseCharts } from "./pulseCharts.js";
import { weeklyCheckInMissing, weeklyCheckInRead, WEEKLY_CHECK_IN_OFF, weeklySaveArguments, weeklySaveOutcome, weeklySaveRefused } from "./weeklyCheckIn.js";
import { MAX_GOAL, goalValue, isSavedNote, noteTextAllowed, savedNote } from "./pulseTimeline.js";
import { monthsAvailable, websiteNotes } from "./pulseMonths.js";

export class PulseReadError extends Error {
  constructor(message, cause) {
    super(message);
    this.name = "PulseReadError";
    this.cause = cause;
  }
}

// Whether a failed write may still have been made. Validation, authorization
// and missing-RPC refusals did not write. A lost answer, a dropped database
// connection or an unexpected gateway error says nothing about the write.
export function pulseWriteMayHaveCommitted(error) {
  const reply = error instanceof PulseReadError ? error.cause : error;
  return !["22023", "23514", "42501", "40001", "PT409", "55P03", "57014", "42883", "PGRST002", "PGRST202"].includes(reply?.code);
}

// read_pulse_chart sends revisions only to the owner. A message always
// presents the audience view, even when the owner opens it.
function messageNotes(chart, row) {
  if (!monthsAvailable(chart) || chart.scope === "personal" || chart.figures.person || !Array.isArray(row.notes)) return [];
  return row.notes.filter((note) =>
    note?.shared === true && noteTextAllowed(note.text)
    && chart.figures.rows.some(({ label }) => label === note.month)
    && (chart.owned ? isSavedNote(note) : row.owned === false && !Object.hasOwn(note, "revision"))
  ).map(({ month, text }) => ({ month, text, shared: true }));
}

function withTimeline(chart, row, notes = Array.isArray(row?.notes) ? row.notes.filter(isSavedNote).map(savedNote) : []) {
  const goal = Number.isInteger(row?.goal) && row.goal >= 1 && row.goal <= MAX_GOAL ? row.goal : null;
  return { ...chart, notes, ...(goal && monthsAvailable(chart) ? { goal } : {}) };
}

// The person's own web board as get_pulse_board returns it. Only
// offered keys with a boolean pin and a known width are kept; anything else
// fails the read, so nothing is written over a board this page cannot read.
const BOARD_KEY = /^(measure:[a-z_]{1,40}|saved:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/;
const SHARE_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
function boardRows(list, allowed) {
  const seen = new Set();
  return list.flatMap((item) => {
    const { key, pinned, size } = item !== null && typeof item === "object" ? item : {};
    if (typeof key !== "string" || !allowed(key) || seen.has(key) || typeof pinned !== "boolean") return [];
    seen.add(key);
    return [{ key, pinned, ...(size === "half" || size === "wide" ? { size } : {}) }];
  });
}
function pulseBoard(value) {
  const row = value !== null && typeof value === "object" && !Array.isArray(value) ? value : null;
  if (!row || typeof row.customized !== "boolean" || !Array.isArray(row.entries) || !Array.isArray(row.options)) {
    throw new PulseReadError("Pulse board could not be verified.");
  }
  const options = row.options.filter((key) => typeof key === "string" && BOARD_KEY.test(key));
  const entries = boardRows(row.entries, (key) => options.includes(key));
  return { customized: row.customized, shared: row.shared === true, entries, options };
}

// The boards shared in the chapter, as list_shared_pulse_boards
// returns them (already cut to what this person may place). A share with no
// usable card is dropped; anything else malformed fails the read.
export function sharedPulseBoards(value) {
  if (!Array.isArray(value)) throw new PulseReadError("Shared boards could not be verified.");
  return value.flatMap((item) => {
    const row = item !== null && typeof item === "object" && !Array.isArray(item) ? item : null;
    if (!row || typeof row.share !== "string" || !SHARE_ID.test(row.share) || !Array.isArray(row.entries)
      || !(row.name === null || typeof row.name === "string")) {
      throw new PulseReadError("Shared boards could not be verified.");
    }
    const entries = boardRows(row.entries, (key) => BOARD_KEY.test(key));
    const name = typeof row.name === "string" && row.name.trim() ? row.name.trim().slice(0, 120) : null;
    return entries.length ? [{ share: row.share, name, entries }] : [];
  });
}

export function createPulseApi(client) {
  // Each call site names its RPC literally, so the read-RPC drift guard can
  // match every website read against the database.
  async function settle(request) {
    if (!client || typeof client.rpc !== "function") throw new PulseReadError("Pulse is not connected.");
    let result;
    try {
      result = await request();
    } catch (error) {
      throw new PulseReadError("Pulse could not be verified.", error);
    }
    if (result?.error) throw new PulseReadError("Pulse could not be verified.", result.error);
    return result?.data;
  }
  async function note(hat, id, month, revision, action, text) {
    return settle(() => client.rpc("save_pulse_chart_note", {
      p_id: id, p_month: month, p_revision: revision, p_action: action, p_text: text, p_hat: hat,
    }));
  }
  return {
    notes: websiteNotes(note),
    // area 7. A database without it yet answers as one where it is off.
    weeklyCheckIn: {
      async read(hat) {
        try {
          return weeklyCheckInRead(await settle(() => client.rpc("get_weekly_checkin", { p_hat: hat })));
        } catch (error) {
          if (weeklyCheckInMissing(error?.cause)) return WEEKLY_CHECK_IN_OFF;
          throw error;
        }
      },
      // A refusal wrote nothing; any other failure is thrown as unconfirmed.
      async save(change) {
        let reply;
        try {
          reply = await settle(() => client.rpc("save_weekly_checkin", weeklySaveArguments(change)));
        } catch (error) {
          if (weeklySaveRefused(error?.cause)) return "unavailable";
          throw error;
        }
        return weeklySaveOutcome(reply, { scopeID: change.scopeID, periodID: change.periodID }, change.expected);
      },
    },
    board: {
      async read(hat, chapterId) {
        return pulseBoard(await settle(() => client.rpc("get_pulse_board", { p_chapter_id: chapterId, p_hat: hat })));
      },
      // A whole replacement; null goes back to the standard board.
      async save(hat, chapterId, entries) {
        await settle(() => client.rpc("save_pulse_board", { p_chapter_id: chapterId, p_entries: entries, p_hat: hat }));
      },
      // Share this person's board with the chapter, or stop.
      async share(hat, chapterId, shared) {
        const row = await settle(() => client.rpc("share_pulse_board", { p_chapter_id: chapterId, p_shared: shared, p_hat: hat }));
        if (!row || typeof row.shared !== "boolean" || row.shared !== shared) throw new PulseReadError("Board sharing could not be verified.");
        return row.shared;
      },
      async shared(hat, chapterId) {
        return sharedPulseBoards(await settle(() => client.rpc("list_shared_pulse_boards", { p_chapter_id: chapterId, p_surface: "web", p_hat: hat })));
      },
    },
    async options(hat) {
      return pulseChartOptions(await settle(() => client.rpc("pulse_chart_options", { p_hat: hat })));
    },
    async preview(hat, spec) {
      return pulseChartFigures(await settle(() => client.rpc("preview_pulse_chart", { p_spec: spec, p_hat: hat })), spec);
    },
    async history(hat, weeks) {
      return settle(() => client.rpc("get_pulse_history", {
        p_hat: hat,
        ...(weeks > 12 ? { p_week_count: weeks } : {}),
      }));
    },
    async list(hat) {
      const rows = await settle(() => client.rpc("list_pulse_charts", { p_hat: hat }));
      return savedPulseCharts(rows).map((chart) => withTimeline(chart, rows.find((row) => row?.id === chart.id)));
    },
    // A chart somebody shared in a message: read only, also for its owner, with
    // published notes alone, never the owner's private ones.
    async readShared(hat, id) {
      const row = await settle(() => client.rpc("read_pulse_chart", { p_id: id, p_hat: hat }));
      const chart = savedPulseChart(row);
      if (chart.id.toLowerCase() !== id.toLowerCase()) throw new PulseReadError("Another chart was answered.");
      return withTimeline({ ...chart, owned: false }, row, messageNotes(chart, row));
    },
    async readForExport(hat, id) {
      const row = await settle(() => client.rpc("read_pulse_chart", { p_id: id, p_hat: hat, p_export: true }));
      if (row?.figures?.person !== false) throw new PulseReadError("Aggregate chart required.");
      return savedPulseChart(row);
    },
    // The goal is written after the chart, for the chart the server saved.
    // A failed goal write fails the save; a retry replays the same create key.
    async save(hat, chart) {
      const goal = Object.hasOwn(chart, "goal") ? goalValue(chart.goal) : undefined;
      const id = await settle(() => client.rpc("save_pulse_chart", {
        p_id: chart.id ?? null,
        p_title: chart.title,
        p_spec: chart.spec,
        p_scope: chart.scope,
        p_pinned: chart.pinned === true,
        p_home: chart.pinned === true && chart.home === true,
        p_hat: hat,
        ...(chart.createKey && chart.id == null ? { p_create_key: chart.createKey } : {}),
      }));
      if (goal !== undefined) {
        if (typeof id !== "string") throw new PulseReadError("Pulse could not be verified.");
        try {
          await settle(() => client.rpc("set_pulse_chart_goal", { p_id: id, p_goal: goal, p_hat: hat }));
        } catch (error) {
          // The chart is already saved. Report a failure with no refusal code,
          // so the editor keeps the create key and a retry finds the same chart.
          throw new PulseReadError("Pulse goal could not be verified.", { goalFailed: true, cause: error });
        }
      }
      return id;
    },
    async archive(id) {
      await settle(() => client.rpc("archive_pulse_chart", { p_id: id }));
    },
    async listArchived(hat, before = null) {
      const rows = await settle(() => client.rpc("list_archived_pulse_charts", {
        p_hat: hat,
        ...(before ? { p_before: before.archivedAt, p_before_id: before.id } : {}),
      }));
      if (!Array.isArray(rows) || rows.some((row) => !row || typeof row.id !== "string" ||
        typeof row.title !== "string" || typeof row.archivedAt !== "string")) {
        throw new PulseReadError("Pulse archive could not be verified.");
      }
      return rows.map(({ id, title, archivedAt }) => ({ id, title, archivedAt }));
    },
    async restore(id, hat) {
      await settle(() => client.rpc("restore_pulse_chart", { p_id: id, p_hat: hat }));
    },
  };
}
