import { MemberApiError } from "../memberApiError.js";
import { lookup } from "./runtime.js";

const copy = {
  en: {
    unconfirmed: "We couldn't confirm the assignment. Save again to try once more: we check who is assigned first.",
    access: "You need issue assignment access and two-step verification. The assignment wasn't saved.",
    scope: "This issue is outside the issues you can assign. The assignment wasn't saved.",
    missing: "This issue is no longer available. The assignment wasn't saved.",
    assignee: "A selected person is outside this issue's scope or does not hold the selected role. The assignment wasn't saved.",
    // What the form says when somebody else changed the assignment.
    changed: "Someone else changed who is assigned to this issue while you were saving. The assignment wasn't saved. Save again to use your choice.",
    changedAway: "Someone else changed who is assigned to this issue, so your assignment wasn't saved. Check the issue and choose again.",
    unchecked: "We couldn't check who is assigned to this issue now, so the assignment wasn't saved. Try again.",
    clash: "Someone else changed “{role}” to {now} while you had this form open. Your choice, {yours}, is still selected and is not saved. If you save it, it replaces theirs.",
    otherRole: "Someone else changed “{role}” to {now} while you were saving, so your choice for “{own}”, {yours}, is still selected but not saved. To use it, confirm and save again.",
    kept: "Someone else changed “{role}” to {now} while you had this form open. That change was kept.",
    notListed: "Someone who is not on this list",
  },
  es: {
    unconfirmed: "No pudimos confirmar la asignación. Guarda de nuevo para volver a intentarlo: antes comprobamos quién está asignado.",
    access: "Necesitas acceso para asignar asuntos y verificación en dos pasos. No se guardó la asignación.",
    scope: "Este asunto está fuera de los que puedes asignar. No se guardó la asignación.",
    missing: "Este asunto ya no está disponible. No se guardó la asignación.",
    assignee: "Una de las personas elegidas está fuera del alcance de este asunto o no tiene el rol seleccionado. No se guardó la asignación.",
    changed: "Otra persona cambió la asignación de este asunto mientras guardabas. No se guardó la asignación. Guarda de nuevo para usar tu elección.",
    changedAway: "Otra persona cambió la asignación de este asunto, así que no se guardó la tuya. Revisa el asunto y elige de nuevo.",
    unchecked: "No pudimos comprobar quién está asignado a este asunto ahora, así que no se guardó la asignación. Inténtalo de nuevo.",
    clash: "Otra persona cambió «{role}» a {now} mientras tenías abierto este formulario. Tu elección, {yours}, sigue seleccionada y no está guardada. Si la guardas, reemplaza la suya.",
    otherRole: "Otra persona cambió «{role}» a {now} mientras guardabas, así que tu elección para «{own}», {yours}, sigue seleccionada pero no está guardada. Para usarla, confirma y guarda de nuevo.",
    kept: "Otra persona cambió «{role}» a {now} mientras tenías abierto este formulario. Ese cambio se conservó.",
    notListed: "Alguien que no está en esta lista",
  },
};

// MemberApiError keeps the assign_member_case label and database message,
// but not the HTTP status. A code without the RPC's exact refusal does not
// establish that the database rejected the write.
const refusalKeys = new Map([
  ["42501 Case assignment: coordinator role and MFA required", "access"],
  ["42501 Case assignment: member outside your scope", "scope"],
  ["P0002 Case assignment: case not found", "missing"],
  ["PT409 Case assignment: steward assignment changed", "changed"],
  ["23514 Case assignment: steward is outside case scope or lacks role", "assignee"],
  ["23514 Case assignment: coordinator is outside case scope or lacks role", "assignee"],
]);

export function coordinatorAssignmentText(lang, key, vars) {
  return lookup(copy, lang, key, vars);
}

export function coordinatorAssignmentFailureText(lang, error) {
  const key = error instanceof MemberApiError
    ? refusalKeys.get(`${error.code} ${error.message}`) ?? "unconfirmed"
    : "unconfirmed";
  return lookup(copy, lang, key);
}
