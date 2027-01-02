import { useContext } from "react";
import { ArrowUp, Check, Diamond, Flag, RotateCcw, Waypoints } from "lucide-react";
import { STATUS_IDS, statusCycle, taskKey, taskStatusLabel } from "../lib/kanban.js";
import { formatCalendarDay } from "../lib/i18n/zonedDates.js";
import { usesFernLayout, WorkspaceThemeContext } from "../lib/workspaceTheme.js";
import { taskPriorityIcon, taskPriorityLabel } from "./taskPriority.js";
import { TaskInlineCell, TaskInlineStatus } from "./TaskInlineEdit.jsx";
import "./trackerRow.css";

function initials(value) {
  return String(value || "").split(/\s+/).slice(0, 2).map((word) => word[0] || "").join("").toUpperCase();
}

export function TrackerRow({ task, chapterId, t, lang, onOpenTask, onCycleStatus, depCount, subtaskCount, urgency, inlineEdit = null }) {
  const fern = usesFernLayout(useContext(WorkspaceThemeContext));
  const key = taskKey(task, chapterId);
  const cycle = statusCycle(task.status);
  const CycleIcon = cycle.action === "advance" ? ArrowUp : cycle.action === "complete" ? Check : RotateCcw;
  const PriorityIcon = taskPriorityIcon(task.priority, fern);
  // Every layout receives a precomputed local-date urgency; malformed due keys
  // classify "undated" and are not formatted.
  const dated = urgency !== "undated" && Boolean(task.dueDate);
  // The due date is a stored calendar day: print it with its year, the same
  // label the Work board and Deadlines show.
  const dateLabel = dated ? formatCalendarDay(task.dueDate, lang) : "";
  const overdue = urgency === "overdue";
  const circleLabel = cycle.action === "advance"
    ? t("kanban.advanceTo", { status: t(`tasks.status.${cycle.to}`) })
    : cycle.action === "complete" ? t("kanban.complete") : t("kanban.reopen");
  const statusIndex = STATUS_IDS.indexOf(task.status);
  const priorityText = t(taskPriorityLabel(task.priority));
  const milestonePercent = task.progress || 0;
  const signalClauses = [];
  // WCAG 2.5.3: the visible signals stay contiguous in the name. Label-in-name
  // checks ignore the parenthetical; screen readers still announce it.
  if (task.milestone) signalClauses.push(`${milestonePercent}% (${t("kanban.milestoneProgress")})`);
  if (depCount > 0) signalClauses.push(t("kanban.dependencyCount", { count: depCount }));
  if (subtaskCount?.total > 0) signalClauses.push(t("kanban.subtaskCount", subtaskCount));
  const openName = [task.title, task.unitName || null, ...signalClauses].filter(Boolean).join(", ");
  // The fields this person may change open their choices from the row;
  // every other field stays the plain text it always was.
  const editable = inlineEdit ? inlineEdit.editableFields(task) : new Set();
  const cell = (field, className, children) => editable.has(field)
    ? <TaskInlineCell task={task} field={field} className={className} t={t} describe={inlineEdit.describe} people={inlineEdit.people} onChange={inlineEdit.onChange}>{children}</TaskInlineCell>
    : children;
  const priorityMark = <>
    <span className={`sg-tracker-ring sg-tracker-ring--${overdue ? "late" : task.status}`} aria-hidden="true" />
    <PriorityIcon size={15} aria-hidden="true" data-fern-priority={fern ? task.priority : undefined} />
  </>;

  return (
    <li>
      <article className="kan-listrow sg-tracker-row" data-status={task.status}>
        {editable.has("priority")
          ? <span className={`kan-pri kan-pri--${task.priority}`} title={priorityText}>{cell("priority", "task-inline-cell--priority", priorityMark)}</span>
          : <span className={`kan-pri kan-pri--${task.priority}`} title={priorityText} role={fern ? "img" : undefined} aria-label={fern ? priorityText : undefined}>
            {priorityMark}
            {!fern && <span className="visually-hidden">{priorityText}</span>}
          </span>}
        {/* A long key ("TV-TRANSPORT-FACILITIES-204")
            stays on one line: the chapter part ends in an ellipsis and the number always
            shows; the whole key is the tooltip. It wrapped to four lines under the title. */}
        <span className="kan-card__key" title={key || undefined}>
          {key && key.lastIndexOf("-") > 0
            ? <>
              <span className="kan-card__key-chapter" aria-hidden="true">{key.slice(0, key.lastIndexOf("-") + 1)}</span>
              <span className="kan-card__key-number" aria-hidden="true">{key.slice(key.lastIndexOf("-") + 1)}</span>
              <span className="visually-hidden">{key}</span>
            </>
            : key || ""}
        </span>
        <button type="button" className="kan-listrow__title" aria-label={openName} onClick={() => onOpenTask(task)}>
          <strong>{task.title}</strong>{" "}
          {task.unitName && <span>{task.unitName}</span>}
          <span className="kan-listrow__signals">
            {task.milestone && (
              <span>
                <Diamond size={12} aria-hidden="true" />
                {" "}
                <span className="visually-hidden">{t("kanban.milestoneProgress")} </span>
                {`${milestonePercent}%`}
              </span>
            )}{" "}
            {depCount > 0 && <span><Waypoints size={12} aria-hidden="true" /> {t("kanban.dependencyCount", { count: depCount })}</span>}{" "}
            {subtaskCount?.total > 0 && <span>{t("kanban.subtaskCount", subtaskCount)}</span>}
          </span>
        </button>
        <span className={`kan-listrow__status kan-status-pill kan-status-pill--${task.status}`}>
          {cell("status", "", <>
            <span className="kan-listrow__ladder" aria-hidden="true">
              {STATUS_IDS.map((status, index) => <i className={index <= statusIndex ? "is-on" : undefined} key={status} />)}
            </span>
            {taskStatusLabel(t, task.status)}
          </>)}
        </span>
        <span className="kan-listrow__assignee">
          {/* The initials are drawn (data-glyph), like
              every other avatar, so an editable assignee field's visible words
              stay its name's words (WCAG 2.5.3, Label in Name). */}
          {cell("assignee", "", task.assigneeName ? <><i className="kan-av" aria-hidden="true" data-glyph={initials(task.assigneeName)} /><span>{task.assigneeName}</span></> : <span>{t("tasks.unassigned")}</span>)}
        </span>
        {editable.has("due")
          ? <span className={overdue ? "kan-listrow__due kan-listrow__due--overdue" : "kan-listrow__due"} data-urgency={urgency}>
            {cell("due", "", <>{dated && <Flag size={12} aria-hidden="true" />}<time dateTime={dated ? task.dueDate : undefined}>{dated ? dateLabel : t("tasks.inline.noDate")}</time></>)}
          </span>
          : <time
            className={overdue ? "kan-listrow__due kan-listrow__due--overdue" : "kan-listrow__due"}
            dateTime={dated ? task.dueDate : undefined}
            data-urgency={urgency}
          >
            {dated && <Flag size={12} aria-hidden="true" />} {dateLabel}
          </time>}
        <button type="button" className="kan-listrow__cycle" onClick={() => onCycleStatus(task)} aria-label={circleLabel}>
          <CycleIcon size={15} aria-hidden="true" />
        </button>
      </article>
      {inlineEdit && <TaskInlineStatus report={inlineEdit.report} task={task} t={t} describe={inlineEdit.describe} onUndo={inlineEdit.onUndo} />}
    </li>
  );
}
