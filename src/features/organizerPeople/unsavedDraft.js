// What stands apart as "Your unsaved draft" once a form takes newer values. The website's and the phones' People pages and the website's list
// setup share this rule: a field the person changed keeps what they typed last,
// every other field keeps what an earlier draft held. So neither the first nor
// the last words are lost when others change the record twice.

/**
 * @template {object} T
 * @param {T | null | undefined} earlier the draft that already stands apart
 * @param {T} typed what the form holds now
 * @param {T} base the values the form was filled with
 * @returns {T}
 */
export function keepTyped(earlier, typed, base) {
  if (!earlier) return typed;
  const kept = { ...earlier };
  for (const key of /** @type {(keyof T)[]} */ (Object.keys(typed))) {
    // A typed number is text in the form and a number from the server.
    if (String(typed[key] ?? "") !== String(base[key] ?? "")) kept[key] = typed[key];
  }
  return kept;
}

/** @typedef {{id: string|null, key?: string, en: string, es: string}} Stage */
/** @typedef {{target: string|number, startOn: string, endOn: string}} Goal */
/** @typedef {{name: string, stages: Stage[], goal: Goal|null}} Setup */

/**
 * The same rule for a list's setup, down to each stage's two names and each
 * part of the goal. A stage added in either draft and not saved stays.
 * @template {Setup} T
 * @param {T | null | undefined} earlier
 * @param {T} typed
 * @param {T} base
 * @returns {T}
 */
export function keepTypedSetup(earlier, typed, base) {
  if (!earlier) return typed;
  const stage = (/** @type {Setup} */ from, /** @type {string} */ id) => from.stages.find((item) => item.id === id);
  // A stage somebody else added meanwhile, left as it came, is nobody's draft.
  const own = typed.stages.filter((item) => !item.id || stage(earlier, item.id) || item.en !== stage(base, item.id)?.en || item.es !== stage(base, item.id)?.es);
  const stages = own.map((item) => {
    const old = item.id && stage(base, item.id);
    return old ? keepTyped(item.id && stage(earlier, item.id), item, old) : item;
  });
  const added = earlier.stages.filter((item) => !item.id && !stages.some((now) => now.en.trim() === item.en.trim() && now.es.trim() === item.es.trim()));
  const parts = (/** @type {Goal|null} */ goal) => goal && [goal.target, goal.startOn, goal.endOn].join("\n");
  const goal = parts(typed.goal) === parts(base.goal) ? earlier.goal
    : typed.goal && base.goal && earlier.goal ? keepTyped(earlier.goal, typed.goal, base.goal) : typed.goal;
  return { ...typed, name: typed.name === base.name ? earlier.name : typed.name, stages: [...stages, ...added], goal };
}
