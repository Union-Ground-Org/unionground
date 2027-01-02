import { useMemo, useState } from "react";
import { plannerScript } from "./plannerScript.js";
import { usePlanTasks } from "./usePlanTasks.js";

// Drafts never enter chat or device parity. Saving requires a separate confirmation.
/** @param {string} language @param {unknown} scope @param {import("./usePlanTasks.js").PlanAccess|null} [access] */
export function useActionPlanner(language, scope, access = null) {
  /** @type {ReturnType<typeof plannerScript>} */
  const copy = useMemo(() => plannerScript(language), [language]);
  const { questions, phases, lessons } = copy;
  function fresh() {
    return {
      scope, open: false, page: "question", index: 0, editing: false, hint: "", error: false,
      lessonIndex: 0, response: -1, followUp: -1, rehearsal: "listening",
      entries: questions.map(() => ({ value: "", status: "" })),
      // Each answer as last saved, loaded or answered: typing back to it is no change.
      settled: questions.map(() => ({ value: "", status: "" })),
    };
  }
  const [current, setState] = useState(fresh);
  /** @type {ReturnType<typeof fresh>} */
  const state = current;
  if (state.scope !== scope) setState(fresh());
  const { index, entries, page, editing, hint } = state;
  /** @type {typeof questions[number]} */
  const question = questions[index];
  /** @type {typeof entries[number]} */
  const entry = entries[index];
  const phase = question.phase;
  const group = questions.filter(item => item.phase === phase);
  const position = `${phases[phase]} · ${group.indexOf(question) + 1}/${group.length}`;
  const help = [
    { name: "why", title: copy.why, body: question.why },
    { name: "think", title: copy.think, body: question.think },
    { name: "example", title: copy.example, body: question.example },
  ];
  const stages = phases.map((label, number) => ({
    label, number,
    rows: questions.flatMap((item, i) => item.phase === number ? [{ ...entries[i], label: item.label, index: i }] : []),
  }));
  /** @param {Partial<ReturnType<typeof fresh>>} patch */
  function update(patch) {
    setState(previous => ({ ...previous, ...patch }));
  }
  /** @param {string} nextPage */
  function show(nextPage) {
    // Keep the conversation stable when the interface language changes.
    const otherTopic = page === "lesson" && lesson !== question.lesson;
    const rehearsal = otherTopic
      ? (lesson === lessons[5] ? "turnout" : lesson === lessons[0] || lesson === lessons[1] ? "influence" : "listening")
      : index >= 10 ? "turnout" : index === 2 || index === 4 ? "influence" : "listening";
    update({ page: nextPage, response: -1, followUp: -1, rehearsal, error: false });
  }
  /** @param {number} target */
  function go(target, edit = false) {
    update({ page: "question", index: target, hint: "", error: false, editing: edit });
  }
  /** @param {string} value */
  function change(value, status = "") {
    const was = state.settled[index];
    const next = { value, status: status || (value === was.value ? was.status : value ? "draft" : "") };
    update({ entries: entries.map((item, i) => i === index ? next : item), error: false,
      ...(status ? { settled: state.settled.map((item, i) => i === index ? next : item) } : {}) });
  }
  const work = usePlanTasks(access, scope, entries, copy, (answers, close, keepPlace) => {
    // A catch-up from another planner view replaces answers, not the page or question.
    if (keepPlace && answers) return update({ entries: answers, settled: answers, error: false });
    const next = fresh();
    if (close) return update(next);
    update({ ...next, open: true, page: answers ? "plan" : "question", entries: answers ?? next.entries, settled: answers ?? next.entries });
  });
  const last = index === questions.length - 1;
  function advance(defer = false) {
    if (!defer && !entry.value.trim()) {
      update({ error: true });
      return;
    }
    change(entry.value, defer ? "deferred" : "done");
    if (last || editing) show("plan");
    else go(index + 1);
  }
  // Bring the steward's own evidence back at the decision it informs.
  // Never treat a draft or a deferred assumption as a confirmed answer.
  /** @type {Record<number,number[]>} */
  const references = { 3: [2], 4: [3], 5: [1, 4], 6: [1, 5], 7: [5], 8: [6], 9: [5, 6],
    10: [1, 6], 11: [1, 6, 10], 12: [1, 11, 8] };
  const context = (references[index] ?? []).flatMap(i => entries[i].status === "done"
    ? [{ label: questions[i].label, value: entries[i].value, index: i }] : []);
  const pickup = entries.findIndex(item => item.status === "draft");
  const nextBlank = entries.findIndex(item => item.status === "");
  const unfinished = pickup >= 0 ? pickup : nextBlank >= 0 ? nextBlank : entries.findIndex(item => item.status === "deferred");
  /** @type {typeof lessons[number]} */
  const lesson = page === "lesson" ? lessons[state.lessonIndex] : question.lesson;
  const practice = state.rehearsal === "turnout" ? copy.turnout
    : state.rehearsal === "influence" ? copy.influence : copy.listening;
  const feedback = practice.options[state.response];
  const followUp = feedback?.next?.[state.followUp];
  const title = page === "plan" ? copy.summary : page === "toolkit" ? copy.toolkit
    : page === "practice" ? practice.title : page === "lesson" ? lesson.title : question.prompt;
  return {
    copy, stages, page, index, question, entry, phase, position, context, title, work, practice, followUp,
    pickupLabel: unfinished >= 0 ? copy.pickup + ": " + questions[unfinished].label : "",
    resume: () => go(unfinished >= 0 ? unfinished : index),
    open: Boolean(scope && state.scope === scope && state.open),
    enter: () => update({ open: true }), exit: () => update({ open: false }),
    show, go, advance, change, help, hint, feedback, lesson,
    focusKey: [page, index, state.response, state.followUp, state.lessonIndex].join(":"),
    toggle: (/** @type {string} */ name) => update({ hint: hint === name ? "" : name }),
    respond: (/** @type {number} */ response) => update({ response, followUp: -1 }),
    follow: (/** @type {number} */ followUp) => update({ followUp }),
    explore: (/** @type {typeof lesson} */ topic) => update({ page: "lesson", lessonIndex: lessons.indexOf(topic) }),
    previous: () => editing ? show("plan") : go(index - 1),
    canGoBack: editing || index > 0,
    next: editing ? copy.update : last ? copy.plan : copy.next,
    // The plan's name, then each answered question, to keep somewhere else.
    text: () => [work.name.trim(), ...questions.flatMap((item, i) => entries[i].value.trim() ? [item.prompt + "\n" + entries[i].value.trim()] : []),
      work.taskTitle.trim() && copy.taskTitle + "\n" + work.taskTitle.trim()].filter(Boolean).join("\n\n"),
    finished: entries.every(item => item.status === "done"),
    error: state.error, note: help.find(item => item.name === hint)?.body,
    count: `${entries.filter(item => item.status === "done").length}/${questions.length} ${copy.done}`,
  };
}
