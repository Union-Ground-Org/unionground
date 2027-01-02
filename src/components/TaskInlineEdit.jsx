import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { Check } from "lucide-react";
import { BusyButton } from "./BusyControls.jsx";
import { Dialog } from "./Dialog.jsx";
import { STATUS_IDS, taskStatusLabel } from "../lib/kanban.js";
import { formatCalendarDay } from "../lib/i18n/zonedDates.js";
import { registerEscapeLayer } from "../lib/escapeLayers.js";
import { rpcRefusalKey } from "../lib/rpcErrorText.js";
import { taskPriorityLabel } from "./taskPriority.js";
import "./taskInlineEdit.css";
import SpokenMessage from "./SpokenMessage.jsx";

// status, priority, assignee and due date
// change from a Work list row without opening the task. On the website a small
// menu opens under the field; below 720px (the width where Dialog rises from
// the bottom) the same choices open in a bottom sheet. A change says Saving,
// then Saved with Undo for a few seconds; a refused or failed change puts the
// old value back and says why in the row. The writes are the ones the task
// screen makes (update_chapter_task_fields, set_chapter_task_assignees), so
// the change is audited as it is there. Cases and grievances are not tasks and
// are not here.

const PRIORITY_IDS = ["high", "medium", "low"];
export const UNDO_MS = 6000;
const SHEET_QUERY = "(max-width: 719px)";

function taskAssigneeIds(task) {
  const ids = Array.isArray(task.assigneeIds) && task.assigneeIds.length ? task.assigneeIds : task.assigneeId ? [task.assigneeId] : [];
  return [...new Set(ids.filter(Boolean))];
}

// W13: only what this person may change is a control. Every staff hat may
// change these four fields on any task of its chapter (the RPCs' own rule).
// A task with several assignees keeps its assignee as plain text here: one
// choice in a row would drop the others, so that change stays in the task.
export function inlineEditableFields(task, { canEdit = false, canAssign = false } = {}) {
  if (!canEdit || !task || task.pending) return new Set();
  const fields = new Set(["status", "priority", "due"]);
  if (canAssign && taskAssigneeIds(task).length <= 1) fields.add("assignee");
  return fields;
}

function inlineFieldValue(task, field) {
  if (field === "status") return task.status;
  if (field === "priority") return task.priority || "medium";
  if (field === "assignee") return taskAssigneeIds(task)[0] || null;
  return task.dueDate || null;
}

function inlineValueLabel(field, value, { t, lang, people = [] }) {
  if (field === "status") return taskStatusLabel(t, value);
  if (field === "priority") return t(taskPriorityLabel(value));
  if (field === "assignee") return value ? people.find((person) => person.id === value)?.fullName || t("tasks.chapterMember") : t("tasks.unassigned");
  return value ? formatCalendarDay(value, lang) || value : t("tasks.inline.noDate");
}

const FIELD_KEYS = { status: "tasks.inline.field.status", priority: "tasks.inline.field.priority", assignee: "tasks.inline.field.assignee", due: "tasks.inline.field.due" };
const inlineFieldName = (t, field) => t(FIELD_KEYS[field]);

function usePhoneSheet() {
  const read = () => {
    try { return typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia(SHEET_QUERY).matches; } catch {
      // swallow-ok: a browser without media queries gets the row menu, which works at every width.
      return false;
    }
  };
  const [sheet, setSheet] = useState(read);
  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return undefined;
    let query;
    try { query = window.matchMedia(SHEET_QUERY); } catch {
      // swallow-ok: no media query means no width change to follow; the first answer stands.
      return undefined;
    }
    const onChange = (event) => setSheet(event.matches);
    if (typeof query.addEventListener === "function") { query.addEventListener("change", onChange); return () => query.removeEventListener("change", onChange); }
    query.addListener?.(onChange);
    return () => query.removeListener?.(onChange);
  }, []);
  return sheet;
}

// One row change at a time is reported: the newest change owns the status
// line, and its Undo writes the old value back through the same path.
export function useTaskInlineEdit({ t, lang, people = [], updateTask, setAssignees }) {
  const [report, setReport] = useState(null);
  const timer = useRef(null);
  const generation = useRef(0);
  const mounted = useRef(true);
  useEffect(() => () => { mounted.current = false; clearTimeout(timer.current); }, []);

  const write = useCallback((task, field, value) => {
    if (field === "assignee") return setAssignees(task.id, value ? [value] : []);
    if (field === "due") return updateTask(task.id, { dueDate: value || null });
    return updateTask(task.id, { [field]: value });
  }, [setAssignees, updateTask]);

  const change = useCallback(async (task, field, value, { undo = false, previous: givenPrevious } = {}) => {
    const previous = givenPrevious !== undefined ? givenPrevious : inlineFieldValue(task, field);
    if ((previous || null) === (value || null)) return;
    const version = ++generation.current;
    clearTimeout(timer.current);
    const base = { taskId: task.id, title: task.title, field, value, previous };
    setReport({ ...base, phase: "saving", undo });
    try {
      await write(task, field, value);
      if (!mounted.current || version !== generation.current) return;
      setReport({ ...base, phase: undo ? "undone" : "saved", undo });
      timer.current = setTimeout(() => {
        if (mounted.current && version === generation.current) setReport((current) => current && current.taskId === task.id ? { ...current, phase: "settled" } : current);
      }, UNDO_MS);
    } catch (cause) {
      if (!mounted.current || version !== generation.current) return;
      setReport({ ...base, phase: "failed", undo, reason: t(rpcRefusalKey(cause, "tasks.inline.failedReason")) });
    }
  }, [t, write]);

  const undoLast = useCallback(() => {
    if (!report || report.phase !== "saved") return;
    void change({ id: report.taskId, title: report.title }, report.field, report.previous, { undo: true, previous: report.value });
  }, [change, report]);

  const describe = useCallback((field, value) => inlineValueLabel(field, value, { t, lang, people }), [lang, people, t]);
  return { report, change, undoLast, describe };
}

export function TaskInlineStatus({ report, task, t, describe, onUndo }) {
  if (!report || report.taskId !== task.id || report.phase === "settled") return null;
  const field = inlineFieldName(t, report.field);
  if (report.phase === "failed") {
    return <p className="task-inline-status task-inline-status--failed" role="alert">
      {t("tasks.inline.failed", { field, value: describe(report.field, report.previous), reason: report.reason })}
    </p>;
  }
  const text = report.phase === "saving" ? t("tasks.saving")
    : report.phase === "undone" ? t("tasks.inline.undone", { field, value: describe(report.field, report.value) })
      : t("tasks.inline.saved", { field, value: describe(report.field, report.value) });
  return <div className="task-inline-status">
    <SpokenMessage>{text}</SpokenMessage>
    {report.phase === "saved" && <button type="button" className="task-inline-status__undo" onClick={onUndo}>{t("tasks.inline.undo")}</button>}
  </div>;
}

function choicesFor(field, { people }) {
  if (field === "status") return STATUS_IDS;
  if (field === "priority") return PRIORITY_IDS;
  if (field === "assignee") return [null, ...people.map((person) => person.id)];
  return null;
}

function Choices({ field, current, onChoose, t, describe, people, autoFocus }) {
  const [date, setDate] = useState(field === "due" ? current || "" : "");
  const firstRef = useRef(null);
  // The menu is hidden until it has its place; Safari ignores focus before that.
  useLayoutEffect(() => { if (autoFocus) firstRef.current?.focus(); }, [autoFocus]);
  if (field === "due") {
    return <div className="task-inline-choices task-inline-choices--date">
      <label>{t("tasks.inline.field.due")}
        <input ref={firstRef} type="date" value={date} onChange={(event) => setDate(event.target.value)} />
      </label>
      <BusyButton type="button" disabled={!date || date === current} disabledReason={t("tasks.inline.pickDate")} onClick={() => onChoose(date)}>{t("tasks.inline.saveDate")}</BusyButton>
      {current && <button type="button" onClick={() => onChoose(null)}>{t("tasks.inline.clearDate")}</button>}
    </div>;
  }
  const values = choicesFor(field, { people });
  const firstIndex = Math.max(0, values.findIndex((value) => value === current));
  return <ul className="task-inline-choices">
    {values.map((value, index) => <li key={value ?? "none"}>
      <button type="button" ref={index === firstIndex ? firstRef : undefined} aria-pressed={value === current}
        onClick={() => onChoose(value)}>
        <Check size={14} aria-hidden="true" className={value === current ? undefined : "task-inline-choices__off"} />
        {describe(field, value)}
      </button>
    </li>)}
  </ul>;
}

// The editable field of one row. Shown as the same text the row always had;
// Tab reaches it, Enter or Space opens its choices, Escape closes them.
export function TaskInlineCell({ task, field, className = "", t, describe, people, onChange, children }) {
  const sheet = usePhoneSheet();
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState(null);
  const triggerRef = useRef(null);
  const panelRef = useRef(null);
  const panelId = useId();
  const current = inlineFieldValue(task, field);
  const fieldName = inlineFieldName(t, field);
  const label = t("tasks.inline.cellLabel", { field: fieldName, value: describe(field, current), title: task.title });

  const close = useCallback((returnFocus = true) => {
    setOpen(false);
    if (returnFocus) triggerRef.current?.focus();
  }, []);
  const choose = (value) => {
    close();
    if ((value || null) !== (current || null)) onChange(task, field, value);
  };

  useLayoutEffect(() => {
    if (!open || sheet) return;
    const rect = triggerRef.current?.getBoundingClientRect();
    if (!rect) return;
    const room = window.innerHeight - rect.bottom;
    const up = room < 260 && rect.top > room;
    setPos({ left: Math.max(8, Math.min(rect.left, window.innerWidth - 248)), ...(up ? { bottom: window.innerHeight - rect.top + 4 } : { top: rect.bottom + 4 }) });
  }, [open, sheet]);

  useEffect(() => {
    if (!open || sheet) return undefined;
    const unregister = registerEscapeLayer(() => { close(); return true; });
    const outside = (event) => {
      if (panelRef.current?.contains(event.target) || triggerRef.current?.contains(event.target)) return;
      close(false);
    };
    document.addEventListener("pointerdown", outside, true);
    return () => { unregister(); document.removeEventListener("pointerdown", outside, true); };
  }, [close, open, sheet]);

  return <>
    <button ref={triggerRef} type="button" className={`task-inline-cell ${className}`.trim()} aria-label={label}
      aria-haspopup="dialog" aria-expanded={open} aria-controls={open && !sheet ? panelId : undefined}
      onClick={() => setOpen((value) => !value)}>
      {children}
    </button>
    {open && !sheet && <div ref={panelRef} id={panelId} role="dialog" aria-label={t("tasks.inline.menuLabel", { field: fieldName, title: task.title })}
      className="task-inline-menu" style={pos ? { left: pos.left, top: pos.top, bottom: pos.bottom } : { visibility: "hidden" }}>
      <Choices field={field} current={current} onChoose={choose} t={t} describe={describe} people={people} autoFocus={pos !== null} />
    </div>}
    {open && sheet && <Dialog eyebrow={task.title} title={fieldName} onClose={() => setOpen(false)} returnFocusRef={triggerRef}>
      <Choices field={field} current={current} onChoose={choose} t={t} describe={describe} people={people} autoFocus={false} />
    </Dialog>}
  </>;
}
