// Why the server would not put somebody on a case, in the words the
// website and the phone apps share. public.list_member_case_assignment_candidates
// answers one reason per role in "refusals", and a refused save
// (public.assign_member_case, 23514) carries the same reason as its details.
// A database without the reasons answers neither: everybody is then offered as
// before and the save decides.
const REASONS = ["not_covering", "no_second_step", "role_ended", "member_inactive"];
// The server lists at most this many people, by name.
const LIST_LIMIT = 200;

const COPY = {
  en: {
    // Beside a name.
    short: {
      not_covering: "doesn't cover this worker",
      no_second_step: "needs two-step verification first",
      role_ended: "no longer holds this role in the campaign",
      member_inactive: "this worker isn't active in the union",
      other: "can't take this issue right now",
    },
    // A refused save.
    saved: {
      not_covering: "{name} doesn't cover this worker. The assignment wasn't saved. Choose someone else.",
      no_second_step: "{name} hasn't set up two-step verification, and your union requires it for this role. The assignment wasn't saved. Ask them to set it up, or choose someone else.",
      role_ended: "{name} no longer holds this role in the campaign. The assignment wasn't saved. Choose someone else.",
      member_inactive: "This worker isn't active in the union, so nobody new can be put on the issue. The assignment wasn't saved.",
    },
    group: "Can't take this issue",
    groupMany: "Can't take every selected issue",
    someCases: "can't take {count} of the {total} selected issues",
    person: "This person",
    none: {
      steward: "No committee member can take this issue right now.",
      coordinator: "No campaign lead can take this issue right now.",
    },
    next: {
      not_covering: {
        steward: "Ask an Admin or Advisor to give a committee member coverage of this worker, then open this issue again.",
        coordinator: "Ask an Admin or Advisor to give a campaign lead coverage of this worker, then open this issue again.",
      },
      no_second_step: {
        steward: "Ask a committee member listed as needing two-step verification to set it up, then open this issue again.",
        coordinator: "Ask a campaign lead listed as needing two-step verification to set it up, then open this issue again.",
      },
      role_ended: {
        steward: "Ask an Admin or Advisor to name a committee member for this campaign, then open this issue again.",
        coordinator: "Ask an Admin or Advisor to name a campaign lead for this campaign, then open this issue again.",
      },
      member_inactive: {
        steward: "This worker isn't active in the union. Ask an Admin or Advisor to check their participation.",
        coordinator: "This worker isn't active in the union. Ask an Admin or Advisor to check their participation.",
      },
    },
    listLimit: "Nobody among the first {limit} names can take this issue. Ask an Admin or Advisor who covers this worker.",
    noneMany: {
      steward: "No committee member can take all {total} selected issues. Select fewer issues, or open them one at a time.",
      coordinator: "No campaign lead can take all {total} selected issues. Select fewer issues, or open them one at a time.",
    },
  },
  es: {
    short: {
      not_covering: "no cubre a este trabajador",
      no_second_step: "antes necesita la verificación en dos pasos",
      role_ended: "ya no tiene este rol en la campaña",
      member_inactive: "este trabajador no está activo en el sindicato",
      other: "no puede llevar este asunto ahora",
    },
    saved: {
      not_covering: "{name} no cubre a este trabajador. No se guardó la asignación. Elige a otra persona.",
      no_second_step: "{name} no ha activado la verificación en dos pasos, y tu sindicato la exige para este rol. No se guardó la asignación. Pídele que la active o elige a otra persona.",
      role_ended: "{name} ya no tiene este rol en la campaña. No se guardó la asignación. Elige a otra persona.",
      member_inactive: "Este trabajador no está activo en el sindicato, así que no se puede poner a nadie nuevo en el asunto. No se guardó la asignación.",
    },
    group: "No pueden llevar este asunto",
    groupMany: "No pueden llevar todos los asuntos seleccionados",
    someCases: "no puede llevar {count} de los {total} asuntos seleccionados",
    person: "Esta persona",
    none: {
      steward: "Nadie con el rol de miembro del comité puede llevar este asunto ahora.",
      coordinator: "Nadie con el rol de líder de campaña puede llevar este asunto ahora.",
    },
    next: {
      not_covering: {
        steward: "Cualquier Administrador/a o Asesor/a de la campaña puede dar a alguien con el rol de miembro del comité la cobertura de este trabajador. Después, abre este asunto otra vez.",
        coordinator: "Cualquier Administrador/a o Asesor/a de la campaña puede dar a alguien con el rol de líder de campaña la cobertura de este trabajador. Después, abre este asunto otra vez.",
      },
      no_second_step: {
        steward: "Pide a alguien de la lista que necesite la verificación en dos pasos que la active. Después, abre este asunto otra vez.",
        coordinator: "Pide a alguien de la lista que necesite la verificación en dos pasos que la active. Después, abre este asunto otra vez.",
      },
      role_ended: {
        steward: "Cualquier Administrador/a o Asesor/a de la campaña puede nombrar a alguien como miembro del comité. Después, abre este asunto otra vez.",
        coordinator: "Cualquier Administrador/a o Asesor/a de la campaña puede nombrar a alguien como líder de campaña. Después, abre este asunto otra vez.",
      },
      member_inactive: {
        steward: "Este trabajador no está activo en el sindicato. Cualquier Administrador/a o Asesor/a de la campaña puede revisar su participación.",
        coordinator: "Este trabajador no está activo en el sindicato. Cualquier Administrador/a o Asesor/a de la campaña puede revisar su participación.",
      },
    },
    listLimit: "Nadie entre los primeros {limit} nombres puede llevar este asunto. Cualquier Administrador/a o Asesor/a de la campaña puede decirte quién cubre a este trabajador.",
    noneMany: {
      steward: "Nadie con el rol de miembro del comité puede llevar los {total} asuntos seleccionados. Selecciona menos asuntos o ábrelos uno por uno.",
      coordinator: "Nadie con el rol de líder de campaña puede llevar los {total} asuntos seleccionados. Selecciona menos asuntos o ábrelos uno por uno.",
    },
  },
};

const words = (lang) => COPY[lang === "es" ? "es" : "en"];
const fill = (text, vars) => text.replace(/\{(\w+)\}/g, (_match, key) => String(vars[key] ?? ""));
const known = (reason) => (REASONS.includes(reason) ? reason : "other");

// The reason this person would be refused in this role: "" when the save would
// accept them, or when the database does not say.
export function assigneeRefusal(person, role) {
  const reason = person?.refusals?.[role];
  return typeof reason === "string" ? reason : "";
}

export function assigneeRefusalText(lang, reason) {
  return words(lang).short[known(reason)];
}

// "Name: doesn't cover this member", for a list that shows both in one line.
export function refusedAssigneeLabel(lang, name, reason) {
  return `${name}: ${assigneeRefusalText(lang, reason)}`;
}

export function refusedAssigneesLabel(lang, total = 1) {
  return total > 1 ? words(lang).groupMany : words(lang).group;
}

// What a refused save says, or "" when the answer holds no reason we know.
export function refusedAssignmentText(lang, error, name) {
  const reason = error?.code === "23514" ? error.details : null;
  if (!REASONS.includes(reason)) return "";
  return fill(words(lang).saved[reason], { name: name || words(lang).person });
}

// Which of the two roles a refused save was about, from the server's own words.
export function refusedAssignmentRole(error) {
  return /coordinator is outside case scope/.test(String(error?.message ?? "")) ? "coordinator" : "steward";
}

// "" while somebody can be chosen for the role; otherwise that nobody can, and
// what to do next. `people` is the list of one case.
export function nobodyAssignableText(lang, people, role) {
  const held = people.filter((person) => person.roles?.includes(role));
  if (held.some((person) => !assigneeRefusal(person, role))) return "";
  const copy = words(lang);
  if (people.length >= LIST_LIMIT) return fill(copy.listLimit, { limit: LIST_LIMIT });
  const reasons = held.map((person) => assigneeRefusal(person, role));
  const next = ["member_inactive", "no_second_step", "not_covering"].find((reason) => reasons.includes(reason)) ?? "role_ended";
  return `${copy.none[role]} ${copy.next[next][role]}`;
}

// Several cases at once: how many of them would refuse this person, by reason.
export function refusedInCasesText(lang, reasons, total) {
  const refused = reasons.filter(Boolean);
  if (total === 1 || refused.every((reason) => reason === "no_second_step")) return assigneeRefusalText(lang, refused[0]);
  return fill(words(lang).someCases, { count: refused.length, total });
}

export function nobodyForCasesText(lang, role, total) {
  return fill(words(lang).noneMany[role], { total });
}
