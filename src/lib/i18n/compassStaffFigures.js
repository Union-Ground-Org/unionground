import { lookup } from "./runtime.js";
const catalogue = {
  en: {
    unsupported: "These records do not establish the requested figures.",
    requestedFigures: "Requested figures", stepDuration: "Requested time in step", overdueDeadlines: "Overdue deadlines", bargainingTables: "Bargaining tables",
    "stage.Step": "Step {number}", "stage.Level": "Level {number}", "stage.Stage": "Stage {number}", "stage.appeal": "appeal",
    "stage.Intake": "Intake", "stage.Informal": "Informal", "stage.Formal": "Formal", "stage.Investigation": "Investigation", "stage.Mediation": "Mediation", "stage.Arbitration": "Arbitration", "stage.Hearing": "Hearing", "stage.Appeal": "Appeal", "stage.Review": "Review", "stage.Filed": "Filed", "stage.Pending": "Pending", "stage.Open": "Open", "stage.Resolved": "Resolved", "stage.Settled": "Settled", "stage.Withdrawn": "Withdrawn", "stage.Denied": "Denied", "stage.Closed": "Closed", "stage.Filing": "Filing", "stage.Arbitration demand": "Arbitration demand",
    "deadline.filing": "Filing", "deadline.response": "Response", "deadline.hearing": "Hearing", "deadline.appeal": "Appeal", "deadline.follow_up": "Follow-up", "deadline.case": "Issue",
    "workspace.planning": "Planning", "workspace.live": "Live", "workspace.paused": "Paused", "workspace.tentative_agreement": "Tentative agreement", "workspace.closed": "Closed",
    period180days: "last 180 days",
    source: "Source: {families}", unavailable: "Unavailable", more: "Additional requested entries are not shown",
    period: "Figures for the requested period are unavailable in this read", scope: "Figures for the requested scope are unavailable in this read", operation: "This read does not support the requested operation",
    history: "This read holds current counts, not historical transitions", question: "This question could not be matched to a supported figure; try asking for a specific count or outcome breakdown",
    outcomes: "Recorded issue outcomes", coordinator: "Campaign lead issue counts", membership: "Participation by unit", caseload: "Issues per staff member", health: "Campaign health records", bargaining: "Bargaining proposal counts",
    upheld: "Upheld recorded outcomes", settled: "Settled recorded outcomes", denied: "Denied recorded outcomes", withdrawn: "Withdrawn recorded outcomes", other: "Other recorded outcomes",
    openCases: "Open issues", resolvedCases: "Resolved issues", casesInArbitration: "Issues in arbitration", recordedOutcomeTotal: "Recorded outcome total",
    upheldPercentOfRecordedOutcomes: "Upheld share of recorded outcomes", upheldOrSettledPercentOfRecordedOutcomes: "Upheld or settled share of recorded outcomes", resolvedShareOfAllCasesPercent: "Resolved share of open plus resolved issues",
    members: "Workers", stewards: "Committee members", lastDay: "Active people in the last day", last7Days: "Active people in the last 7 days", last30Days: "Active people in the last 30 days",
    stepCases: "Open issues in step", medianDays: "Median days in step over the last 90 days", articleCases: "Open issues citing article", healthScore: "Campaign health score",
    responsesOverdue: "Overdue proposal responses", responsesDueWithin7Days: "Proposal responses due within 7 days", responsesDue: "Proposal responses due",
    activePeople: "Active people", engagementMean: "Average engagement", attendanceRatePercent: "Attendance percent", proposals: "Proposal count",
    "category.union": "Union", "category.management": "Management", "category.joint": "Joint", "category.draft": "Draft", "category.proposed": "Proposed", "category.countered": "Countered", "category.tentative": "Tentative", "category.accepted": "Accepted", "category.rejected": "Rejected", "category.withdrawn": "Withdrawn",
  },
  es: {
    unsupported: "Estos registros no fundamentan las cifras solicitadas.",
    requestedFigures: "Cifras solicitadas", stepDuration: "Tiempo solicitado en el paso", overdueDeadlines: "Plazos vencidos", bargainingTables: "Mesas de negociación",
    "stage.Step": "Paso {number}", "stage.Level": "Nivel {number}", "stage.Stage": "Etapa {number}", "stage.appeal": "apelación",
    "stage.Intake": "Recepción", "stage.Informal": "Informal", "stage.Formal": "Formal", "stage.Investigation": "Investigación", "stage.Mediation": "Mediación", "stage.Arbitration": "Arbitraje", "stage.Hearing": "Audiencia", "stage.Appeal": "Apelación", "stage.Review": "Revisión", "stage.Filed": "Presentado", "stage.Pending": "Pendiente", "stage.Open": "Abierto", "stage.Resolved": "Resuelto", "stage.Settled": "Resuelto por acuerdo", "stage.Withdrawn": "Retirado", "stage.Denied": "Denegado", "stage.Closed": "Cerrado", "stage.Filing": "Presentación", "stage.Arbitration demand": "Solicitud de arbitraje",
    "deadline.filing": "Presentación", "deadline.response": "Respuesta", "deadline.hearing": "Audiencia", "deadline.appeal": "Apelación", "deadline.follow_up": "Seguimiento", "deadline.case": "Asunto",
    "workspace.planning": "Planificación", "workspace.live": "Activa", "workspace.paused": "En pausa", "workspace.tentative_agreement": "Acuerdo tentativo", "workspace.closed": "Cerrada",
    period180days: "últimos 180 días",
    source: "Fuente: {families}", unavailable: "No disponible", more: "No se muestran otras entradas solicitadas",
    period: "En esta consulta no hay cifras del período solicitado", scope: "En esta consulta no hay cifras del ámbito solicitado", operation: "Esta consulta no permite la operación solicitada",
    history: "Esta consulta muestra conteos actuales, no transiciones históricas", question: "No se pudo relacionar esta pregunta con una cifra disponible; intenta pedir un conteo específico o el desglose de resultados",
    outcomes: "Resultados de asuntos registrados", coordinator: "Conteos de asuntos de líder de campaña", membership: "Participación por unidad", caseload: "Carga de asuntos del personal", health: "Registros de salud de campañas", bargaining: "Conteos de propuestas de negociación",
    upheld: "Resultados registrados aceptados", settled: "Resultados registrados resueltos por acuerdo", denied: "Resultados registrados denegados", withdrawn: "Resultados registrados retirados", other: "Otros resultados registrados",
    openCases: "Asuntos abiertos", resolvedCases: "Asuntos resueltos", casesInArbitration: "Asuntos en arbitraje", recordedOutcomeTotal: "Total de resultados registrados",
    upheldPercentOfRecordedOutcomes: "Porcentaje de resultados registrados aceptados", upheldOrSettledPercentOfRecordedOutcomes: "Porcentaje de resultados registrados aceptados o resueltos por acuerdo", resolvedShareOfAllCasesPercent: "Porcentaje resuelto de los asuntos abiertos más los resueltos",
    members: "Trabajadores", stewards: "Miembros del comité", lastDay: "Personas activas en el último día", last7Days: "Personas activas en los últimos 7 días", last30Days: "Personas activas en los últimos 30 días",
    stepCases: "Asuntos abiertos en el paso", medianDays: "Mediana de días en el paso en los últimos 90 días", articleCases: "Asuntos abiertos que citan el artículo", healthScore: "Puntuación de salud de la campaña",
    responsesOverdue: "Respuestas vencidas a propuestas", responsesDueWithin7Days: "Respuestas a propuestas que vencen en 7 días", responsesDue: "Respuestas a propuestas que vencen",
    activePeople: "Personas activas", engagementMean: "Participación promedio", attendanceRatePercent: "Porcentaje de asistencia", proposals: "Conteo de propuestas",
    "category.union": "Sindicato", "category.management": "Empleador", "category.joint": "Conjunta", "category.draft": "Borrador", "category.proposed": "Propuesta", "category.countered": "Contrapropuesta", "category.tentative": "Provisional", "category.accepted": "Aceptada", "category.rejected": "Rechazada", "category.withdrawn": "Retirada",
  },
};
export function staffFiguresT(lang, key, vars) {
  const locale = lang === "es" ? "es" : "en";
  if (!Object.hasOwn(catalogue[locale], key)) throw new Error("Missing fixed staff figure translation");
  return lookup(catalogue, locale, key, vars);
}
