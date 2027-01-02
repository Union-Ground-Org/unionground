import { useEffect, useMemo, useRef, useState } from "react";
import { isConflictRefusalCode } from "../../lib/memberApiError.js";
import { formatCalendarDay } from "../../lib/i18n/zonedDates.js";

/** @typedef {{id:string,title:string,status:string,assigneeName?:string,dueDate?:string|null}} PlanTask
 * @typedef {{value:string,status:string}[]} Answers
 * @typedef {{id:string,title:string,revision:number,tasks:PlanTask[]}} Plan
 * @typedef {{plans:Plan[],id:string|null,answers?:Answers}} Receipt
 * @typedef {{id:string,title:string,updatedAt:string}} FormerPlan
 * @typedef {{id:string|null,revision:number|null|undefined,known:string[],contents:string[]}} Sent
 * @typedef {{organization:string,chapter:string,temporary:boolean,client:()=>Promise<any>,openTask:(id:string)=>void|Promise<void>,tasks?:PlanTask[],refresh?:(id:string)=>void|Promise<void>,refused?:()=>void,active?:boolean,source?:PlanTask|null}} PlanAccess
 */
function initial(/** @type {unknown} */ scope) {
  return {
    scope, plans: /** @type {Plan[]} */ ([]), selected: /** @type {Plan|null} */ (null),
    filter: "", name: "", taskTitle: "", query: "", found: /** @type {PlanTask[]|null} */ (null),
    busy: false, message: "", conflict: false, confirmed: "", prompt: "",
    practice: /** @type {Record<string, Answers>} */ ({}),
    // Titles of the author's own plans the planner can no longer reach.
    former: /** @type {FormerPlan[]|null} */ (null), formerFailed: false,
  };
}

/** @param {PlanAccess|null} access
 * @param {unknown} scope
 * @param {Answers} entries
 * @param {ReturnType<typeof import("./plannerScript.js").plannerScript>} c
 * @param {(a?:Answers, close?:boolean, keepPlace?:boolean)=>void} restore
 */
export function usePlanTasks(access, scope, entries, c, restore) {
  const enabled = Boolean(access && scope);
  const ticket = useMemo(() => ({ running: false, scope, unsure: /** @type {Sent|null} */ (null) }), [scope]);
  const owner = useRef(ticket);
  owner.current = ticket;
  useEffect(() => {
    owner.current = ticket;
    return () => { owner.current = null; };
  }, [ticket]);
  const [current, setState] = useState(() => initial(scope));
  /** @type {ReturnType<typeof initial>} */
  const s = current.scope === scope ? current : initial(scope);
  if (current.scope !== scope) setState(s);
  /** @param {Partial<typeof s>} patch */
  function update(patch) {
    if (owner.current === ticket) setState(previous => ({ ...previous, ...patch }));
  }
  const selected = s.selected;
  const live = s.plans.find(plan => plan.id === selected?.id);
  /** @type {Map<string,PlanTask>} */
  const rowsById = useMemo(() => new Map(access?.tasks?.map(row => [row.id, row])), [access?.tasks]);
  /** @returns {PlanTask} */
  const latest = (/** @type {PlanTask} */ task) => {
    const local = rowsById.get(task.id);
    return local ? { ...task, ...local } : task;
  };
  const linked = live?.tasks.map(latest) ?? [];
  const done = linked.filter(task => task.status === "done").length;
  const filter = s.plans.find(plan => plan.id === s.filter);
  /** @type {Set<string>|null} */
  const ids = useMemo(() => filter ? new Set(filter.tasks.map(t => t.id)) : null, [filter]);
  const fingerprint = JSON.stringify([s.name.trim(), entries]);
  const dirty = s.confirmed ? fingerprint !== s.confirmed : Boolean(s.name || entries.some(e => e.value || e.status));

  const titleInProgress = Boolean(s.taskTitle.trim());
  // Read after an await: what the steward has typed since a request started.
  const now = useRef({ dirty, titleInProgress, confirmed: s.confirmed });
  now.current = { dirty, titleInProgress, confirmed: s.confirmed };
  // The plan revision a catch-up read already looked at, so a list that
  // still differs only because unsaved answers were kept does not re-read it.
  const checked = useRef("");
  // True while a task the steward chose to open is opening, so the leave guard
  // does not ask again about the notes they already answered for.
  const opening = useRef(false);
  const leavingForTask = s.prompt.startsWith("task:");
  const forgetting = s.prompt.startsWith("former:");
  const promptText = s.prompt === "delete" ? c.confirm : forgetting ? c.confirmFormer : leavingForTask ? c.taskExit
    : [dirty && c.discard, titleInProgress && c.taskDraft].filter(Boolean).join(" ");
  // After a save whose reply never came, the plans are read again before
  // anything more is saved, so the same plan is not written twice and the
  // steward's own save is no conflict. A first save still running on
  // the server while they are read can only be caught by the database, which
  // takes no operation key for a new plan.
  /** The plan that holds what was sent, or null; throws when it cannot be read.
   * @param {any} client @param {Sent} sent */
  async function findSent(client, sent) {
    /** @param {string} action @param {string|null} id @returns {Promise<Receipt>} */
    const read = async (action, id) => {
      const { data, error } = await client.rpc("steward_action_plans", {
        p_organization_id: access?.organization, p_chapter_id: access?.chapter,
        p_action: action, p_plan_id: id, p_revision: null,
      });
      if (error) throw error;
      return data;
    };
    const { plans } = await read("list", null);
    for (const plan of plans) {
      if (sent.id ? plan.id !== sent.id || plan.revision === sent.revision : sent.known.includes(plan.id)) continue;
      const { answers } = await read("open", plan.id);
      const content = JSON.stringify([plan.title, answers]);
      if (sent.contents.includes(content)) return { plans, plan, content };
    }
    return null;
  }
  // A deletion elsewhere must not silently destroy unsaved work. Detach
  // the draft only on a successful same-scope read, never on access denial.
  function detach() {
    update({ selected: null, confirmed: "", conflict: false, message: c.removed, found: null });
  }

  /** @param {string} action @param {string} [id] */
  async function run(action, id) {
    if (!access || !scope || ticket.running || owner.current !== ticket) return;
    if (action === "task" && (dirty || titleInProgress) && !access.temporary && !leavingForTask) {
      update({ prompt: "task:" + id });
      return;
    }
    ticket.running = true;
    update({ busy: true, message: "", prompt: "" });
    /** @type {string|null} */
    let reopen = null;
    const save = action === "save" || action === "copy";
    /** @type {Sent|null} */
    let sent = null;
    try {
      if (action === "task" && id) {
        opening.current = leavingForTask;
        await access.openTask(id);
        return;
      }
      if (action === "forget" && id) {
        if (access.temporary) return;
        const client = await access.client();
        if (owner.current !== ticket) return;
        const { data, error } = await client.rpc("steward_former_chapter_plans", { p_action: "delete", p_plan_id: id });
        if (error) throw error;
        if (owner.current === ticket) update({ former: data.plans, message: c.formerRemoved });
        return;
      }
      if (action === "search") {
        let rows = access.tasks ?? [];
        if (!access.temporary) {
          const client = await access.client();
          const { data, error } = await client.from("chapter_tasks").select("id,title,status")
            .eq("chapter_id", access.chapter).is("deleted_at", null)
            .ilike("title", "%" + s.query.trim().replace(/[\\%_]/g, "\\$&") + "%").order("title").limit(40);
          if (error) throw error;
          rows = data;
        }
        const needle = s.query.trim().toLowerCase();
        update({ found: rows.filter(row => row.title.toLowerCase().includes(needle) && !linked.some(t => t.id === row.id)).slice(0, 12) });
        return;
      }
      let planId = action === "open" ? id : action === "list" || action === "copy" ? null : selected?.id;
      let revision = selected?.revision;
      /** @type {Receipt} */
      let receipt;
      if (access.temporary) {
        const key = planId ?? String(Date.now());
        const practice = { ...s.practice };
        const others = s.plans.filter(plan => plan.id !== key);
        let plans = s.plans;
        if (save) {
          practice[key] = entries;
          plans = [{ id: key, title: s.name.trim(), revision: 1, tasks: planId ? linked : [] }, ...others];
        } else if (action === "delete") {
          delete practice[key];
          plans = others;
        } else if (action === "link" || action === "unlink") {
          const row = access.tasks?.find(t => t.id === id) ?? access.source;
          plans = plans.map(plan => plan.id === key ? { ...plan, tasks: action === "link" && row
            ? [...linked, row] : linked.filter(t => t.id !== id) } : plan);
        }
        update({ practice });
        receipt = { plans, id: key, answers: practice[key] };
      } else {
        const client = await access.client();
        if (owner.current !== ticket) return;
        // A task change on that plan needs the revision the save may have left.
        const earlier = (save || (planId && action !== "open")) && ticket.unsure?.id === (planId ?? null) ? ticket.unsure : null;
        if (earlier) {
          const found = await findSent(client, earlier);
          if (owner.current !== ticket) return;
          if (found) {
            ticket.unsure = null;
            update({ plans: found.plans, selected: found.plan, confirmed: found.content, conflict: false });
            if (save && found.content === fingerprint) { update({ message: c.saved }); return; }
            planId = found.plan.id;
            revision = found.plan.revision;
          }
        }
        if (save) {
          const kept = ticket.unsure === earlier ? earlier : null;
          sent = { id: planId ?? null, revision, known: kept?.known ?? s.plans.map(row => row.id), contents: [...(kept?.contents ?? []), fingerprint] };
        }
        const { data, error } = await client.rpc("steward_action_plans", {
          p_organization_id: access.organization, p_chapter_id: access.chapter,
          p_action: save ? "save" : action, p_plan_id: planId ?? null,
          p_revision: planId && action !== "open" ? revision : null,
          ...(save ? { p_title: s.name.trim(), p_answers: entries } : {}),
          ...(action === "create_task" ? { p_title: s.taskTitle.trim() } : {}),
          ...(action === "link" || action === "unlink" ? { p_task_id: id } : {}),
        });
        if (error) throw error;
        receipt = data;
        if (action === "list") {
          // A failed read is named with a retry, never shown as an empty list.
          let former = null;
          try {
            const extra = await client.rpc("steward_former_chapter_plans", { p_action: "list", p_plan_id: null });
            if (!extra.error) former = extra.data.plans;
          } catch {
            // swallow-ok: reported below as formerFailed; the planner's own list is unaffected.
          }
          if (owner.current !== ticket) return;
          update({ former, formerFailed: former === null });
        }
      }
      if (owner.current !== ticket) return;
      const { plans, answers } = receipt;
      const plan = plans.find(row => row.id === receipt.id);
      update({ plans, filter: plans.some(row => row.id === s.filter) ? s.filter : "" });
      if (action === "list") {
        const match = selected && plans.find(row => row.id === selected.id);
        if (selected && !match) {
          if (dirty || titleInProgress) detach();
          else {
            update({ ...initial(scope), plans, message: c.denied });
            restore(undefined, true);
          }
        } else if (match && match.revision !== selected?.revision && !access.temporary
          && !(checked.current === match.id + ":" + match.revision && (dirty || titleInProgress))) reopen = match.id;
        return;
      }
      if (action === "delete") {
        reset();
        return;
      }
      if (!plan) throw new Error("Missing plan");
      update({ selected: plan, found: null, conflict: false });
      if (save || action === "open") {
        if (save) {
          // A plan receipt confirms only the submitted snapshot. It never
          // clears an unfinished public task title or edits made in flight.
          ticket.unsure = null;
          update({ confirmed: fingerprint, message: c.saved });
        } else {
          ticket.unsure = null;
          restore(answers);
          update({ name: plan.title, confirmed: JSON.stringify([plan.title, answers]), taskTitle: "", query: "" });
        }
      }
      if (action === "create_task") {
        update({ taskTitle: "" });
        const added = plan.tasks.find(row => !linked.some(t => t.id === row.id));
        if (added) {
          try { await access.refresh?.(added.id); }
          catch { update({ message: c.taskCreated }); }
        }
      }
    } catch (error) {
      if (owner.current !== ticket) return;
      const { code, message } = /** @type {{code?:string,message?:string}} */ (error ?? {});
      if (action === "forget") update({ message: c.formerFailed });
      else if (code === "42501") {
        // A refusal never erases what the steward typed. What does is
        // a new scope: another person, session, chapter or hat.
        access.refused?.();
        const typed = now.current.dirty || now.current.titleInProgress;
        if (save && selected && message === "plan unavailable") detach();
        // Only a refused role or a refused save says the plan may not be saved;
        // a linked task that is gone has its own words.
        else if (save || (typed && (action === "list" || message === "active steward access required"))) update({ message: c.refused });
        else {
          if (!typed && (action === "list" || message === "active steward access required")) {
            update(initial(scope));
            restore(undefined, true);
          }
          update({ message: c.denied });
        }
      } else if (sent) {
        // Refused as changed, or no answer at all: this may be the steward's
        // own save arriving first. Look before saying so.
        const conflict = isConflictRefusalCode(code);
        if (!conflict) ticket.unsure = sent;
        try {
          const found = await findSent(await access.client(), sent);
          if (owner.current !== ticket) return;
          if (found) {
            ticket.unsure = null;
            update({ plans: found.plans, selected: found.plan, confirmed: found.content, conflict: false, found: null, message: c.saved });
          } else update(conflict ? { conflict: true, message: c.changed } : { message: c.notSaved });
        } catch {
          // swallow-ok: the steward is told that the save is unconfirmed.
          update(conflict ? { conflict: true, message: c.changed } : { message: c.saveUnsure });
        }
      } else if (save) {
        update({ message: c.saveUnsure });
      } else if (isConflictRefusalCode(code)) {
        update({ conflict: true, message: c.changed });
      } else update({ message: action === "task" ? c.taskMissing : action === "search" ? c.searchFailed
        : action === "list" || action === "open" ? c.unavailable : c.failed });
    } finally {
      ticket.running = false;
      opening.current = false;
      update({ busy: false });
      if (reopen) await sync(reopen);
    }
  }

  // Another planner view (Tasks, task detail, Compass) saved or relinked the
  // open plan. Catch up to its revision unless that would overwrite the
  // steward's own unsaved answers; then the next write still reports PT409.
  /** @param {string} id */
  async function sync(id) {
    if (!access || access.temporary || ticket.running || owner.current !== ticket) return;
    ticket.running = true;
    update({ busy: true });
    try {
      const client = await access.client();
      if (owner.current !== ticket) return;
      const { data, error } = await client.rpc("steward_action_plans", {
        p_organization_id: access.organization, p_chapter_id: access.chapter,
        p_action: "open", p_plan_id: id, p_revision: null,
      });
      if (error) throw error;
      if (owner.current !== ticket) return;
      /** @type {Receipt} */
      const receipt = data;
      const plan = receipt.plans.find(row => row.id === receipt.id);
      if (!plan) return;
      checked.current = plan.id + ":" + plan.revision;
      const server = JSON.stringify([plan.title, receipt.answers]);
      const typed = now.current;
      if (!typed.dirty && !typed.titleInProgress) {
        restore(receipt.answers, false, true);
        // A conflict notice from an earlier write is settled: the view now
        // holds the current revision.
        update({ plans: receipt.plans, selected: plan, name: plan.title, confirmed: server, conflict: false,
          ...(s.conflict ? { message: "" } : {}) });
      } else if (server === typed.confirmed) update({ plans: receipt.plans, selected: plan });
    } catch (error) {
      // Lost steward access closes a plan with nothing unsaved, as run() does,
      // and keeps what was typed; any other failure leaves the plan as it was,
      // and the next write reports it.
      const { message } = /** @type {{message?:string}} */ (error ?? {});
      if (owner.current === ticket && message === "active steward access required") {
        access.refused?.();
        if (now.current.dirty || now.current.titleInProgress) update({ message: c.refused });
        else {
          update(initial(scope));
          restore(undefined, true);
          update({ message: c.denied });
        }
      }
    } finally {
      ticket.running = false;
      update({ busy: false });
    }
  }

  function reset() {
    ticket.unsure = null;
    update({ selected: null, name: "", taskTitle: "", query: "", found: null, confirmed: "", prompt: "", conflict: false, message: "" });
    restore();
  }
  function choose(/** @type {string} */ id, force = false) {
    if (ticket.running || owner.current !== ticket) return;
    if ((dirty || titleInProgress) && !force) update({ prompt: id || "new" });
    else if (id) void run("open", id);
    else reset();
  }
  const active = access?.active !== false;
  useEffect(() => {
    if (enabled && active) void run("list");
    // Session ownership and screen focus, not keystrokes, invalidate the index.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ticket, enabled, active]);
  return {
    ...s, enabled, temporary: Boolean(access?.temporary), update, choose, run, linked, done, dirty, opening,
    unsaved: dirty || titleInProgress,
    source: access?.source, filter, ids, promptText,
    confirm: () => s.prompt === "delete" ? void run("delete") : forgetting ? void run("forget", s.prompt.slice(7)) : leavingForTask
      ? void run("task", s.prompt.slice(5)) : choose(s.prompt === "new" ? "" : s.prompt, true),
    chapter: access?.chapter ?? null,
    // No count over nothing: a plan with no linked task says so instead of "0/0".
    progress: linked.length ? done + "/" + linked.length + " " + c.completed : "",
    filterProgress: filter?.tasks.length ? filter.tasks.filter(row => latest(row).status === "done").length + "/" + filter.tasks.length + " " + c.completed
      : filter ? c.noLinked : "",
    // today is the task chapter's calendar day (YYYY-MM-DD) from the host's group
    // clock; the device's own day never marks a task overdue. A due date is a
    // day, so it never shifts with a zone.
    taskLabel: (/** @type {PlanTask} */ task, /** @type {string|null} */ today = null) => {
      const day = task.dueDate ? formatCalendarDay(task.dueDate, c.lang) || task.dueDate : "";
      const late = Boolean(day && today && task.status !== "done" && /** @type {string} */ (task.dueDate) < today);
      return [task.title, c.statuses[task.status], task.assigneeName, day && (late ? c.overdueOn(day) : c.dueOn(day))].filter(Boolean).join(" · ");
    },
  };
}
