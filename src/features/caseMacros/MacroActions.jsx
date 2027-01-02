import { useLang } from "../../lib/LanguageContext.jsx";
import { ASSIGN_LEAVE_UNCHANGED } from "../../lib/memberApi.js";
import { closingMacroText } from "../../lib/i18n/closingMacro.js";

const EXCERPT = 160;

function actionText(action, { t, lang, names, excerpt }) {
  const say = (key, vars) => closingMacroText(lang, key, vars);
  const words = (value) => {
    const whole = String(value ?? "").trim();
    return excerpt && whole.length > EXCERPT ? `${whole.slice(0, EXCERPT).trimEnd()}…` : whole;
  };
  const person = (id) => (!id ? say("assignNobody") : id === ASSIGN_LEAVE_UNCHANGED ? say("assignSame") : names.people.get(id) ?? say("assignUnnamed"));
  switch (action.kind) {
    case "set_status": return say(action.status, { status: t(action.status === "resolved" ? "coordinator.statusResolved" : "coordinator.statusActive") });
    case "assign": return say("assign", { steward: person(action.stewardId), coordinator: person(action.coordinatorId) });
    case "add_note": return say("note", { text: words(action.body) });
    default: return say("alert", { kind: t(`caseMacros.alert.${action.alertKind}`), severity: t(`caseMacros.severity.${action.severity}`), text: words(action.message) });
  }
}

/** What a macro does on each case, in its own order; long notes are cut in a list (`excerpt`), never in the question. */
export function MacroActions({ actions, names, excerpt = false, id }) {
  const { t, lang } = useLang();
  const lines = actions.map((action, index) => ({ key: `${index}:${action.kind}`, text: actionText(action, { t, lang, names, excerpt }) }));
  return <ol className="macro-actions" id={id}>{lines.map((line) => <li key={line.key}>{line.text}</li>)}</ol>;
}
