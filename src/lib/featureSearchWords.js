// The plain words a person types for a page, beside its own name:
// "emergency" for Member support, "wages" for Pay tools, "password" for
// Settings. English and Spanish stand together, so a word is found whatever
// language is shown, and each page answers to its name in both.
//
// Rules for this list:
// - A word stands only at a page that really has it, never for something held.
// - It only finds a page the reader's own menu or search already offers; it
// never adds one. The callers filter by role before they ask.
// - The website has nothing about immigration raids or the police, so those
// words are not here and still answer "No results".
// - The phones keep the same kind of list (FEATURE_SEARCH_TERMS in
// apps/mobile/src/lib/hatFunctions.ts). tests/feature-search-words.test.jsx
// fails when a phone word does not find the same page here.
//
// Loaded with the command palette, the Search page and the Site guide, never
// with the shell.
const PEOPLE_LISTS = ["people", "organizing contacts", "contact list", "follow-ups", "personas", "contactos", "organización de miembros", "seguimiento", "organización de trabajadores"];
const APPOINTMENT_DESK = ["one-on-ones", "reuniones individuales", "appointments", "meetings with members", "availability", "office hours", "reassign", "citas", "reuniones con miembros", "disponibilidad", "horario de atención", "reasignar", "meetings with workers", "reuniones con trabajadores"];
const BARGAINING_HUB = ["issue tracking center", "centro de seguimiento de asuntos", "casework hub", "bargaining", "negotiations", "intake drafts", "centro de casos", "negociación", "negociaciones", "borradores", "issue work hub", "centro de asuntos"];
const INVITE = ["invite a member", "add a member", "new member", "invitations", "recruit", "invitar a un miembro", "agregar un miembro", "nuevo miembro", "invitaciones", "invite a worker", "add a worker", "new worker", "invitar a un trabajador", "agregar un trabajador", "nuevo trabajador"];
const LEADERSHIP = ["leadership team", "officers", "who holds a role", "stewards list", "equipo de liderazgo", "dirigentes", "funcionarios del capítulo", "lista de delegados", "committee members list", "funcionarios de la campaña", "lista de miembros del comité"];
const MEMBER_LIST = ["member directory", "member list", "roster", "find a member", "export members", "directorio de miembros", "lista de miembros", "padrón", "buscar un miembro", "exportar miembros", "worker directory", "worker list", "find a worker", "export workers", "directorio de trabajadores", "lista de trabajadores", "buscar un trabajador", "exportar trabajadores"];
const HANDSHAKE_DOCUMENTS = ["handshake document exchange", "shared documents", "partner chapter", "intercambio de documentos del acuerdo", "documentos compartidos", "capítulo aliado", "partner campaign", "campaña aliada"];

/** @type {Readonly<Record<string, readonly string[]>>} */
export const FEATURE_SEARCH_WORDS = Object.freeze({
  // The three member shortcuts that the page index does not list.
  today: ["home", "start page", "inicio", "página de inicio"],
  "find-steward": ["find my steward", "my representative", "union rep", "who is my steward", "buscar a mi delegado", "mi delegada", "mi representante", "quién es mi delegado", "find my committee member", "who is my committee member", "buscar a mi miembro del comité", "mi miembro del comité", "quién es mi miembro del comité"],
  compass: ["guide", "compass", "assistant", "guía", "asistente"],

  // Member pages.
  voting: ["voting", "vote", "ballots", "elections", "surveys", "polls", "results", "votaciones", "votar", "voto", "boletas", "papeletas", "elecciones", "elección", "encuestas", "sondeos", "resultados"],
  rewards: ["recognition", "reconocimiento", "participación", "rewards", "points", "badges", "prizes", "tier", "recompensas", "puntos", "insignias", "premios", "nivel", "contributions", "my contributions", "contribuciones", "mis contribuciones"],
  cases: ["my cases", "grievances", "file a grievance", "complaints", "case status", "mis casos", "presentar una queja", "quejas", "reclamos", "agravios", "estado de mi caso", "my issues", "issues", "file an issue", "issue status", "mis asuntos", "presentar un asunto", "asuntos", "estado de mi asunto"],
  // "FMLA" is not here: the FMLA forms answer to it themselves.
  forms: ["forms", "family leave", "medical leave", "telework", "schedule change", "paperwork", "formularios", "licencia familiar", "licencia médica", "permisos", "teletrabajo", "cambio de horario", "papeleo"],
  workload: ["workplace log", "registro del centro de trabajo", "workload log", "caseload", "hours worked", "overtime", "time log", "staffing", "registro de carga de trabajo", "horas trabajadas", "horas extra", "sobretiempo", "registro de tiempo"],
  numbers: ["my reports", "score", "stats", "statistics", "participation", "charts", "mis informes", "puntuación", "estadísticas", "participación", "gráficos"],
  pulse: ["pulse", "charts", "turnout", "pulso", "gráficos", "asistencia"],
  messages: ["hablar con mi miembro del comité", "messages", "inbox", "chat", "conversations", "talk to my steward", "write to my steward", "announcements", "channels", "mensajes", "bandeja de entrada", "chatear", "conversación", "conversaciones", "hablar con mi delegado", "escribir a mi delegado", "anuncios", "canales", "talk to my committee member", "write to my committee member", "hablar con mi miembro del comité", "escribir a mi miembro del comité", "talk to the committee", "hablar con el comité"],
  appointments: ["reuniones individuales", "one-on-one meetings", "reunirme con mi miembro del comité", "meet with the committee", "reunirme con el comité", "appointments", "book", "meet with a steward", "office hours", "schedule a meeting", "citas", "reservar", "reunirme con mi delegado", "horario de atención", "programar una reunión", "meet with a committee member", "reunirme con mi miembro del comité"],
  rights: ["organizarse", "organizarme", "organizing rights", "derechos de organización", "know your rights guide", "my rights", "weingarten", "labor law", "legal", "discipline", "retaliation", "harassment", "fired", "what to say", "guía para conocer tus derechos", "derechos", "mis derechos", "leyes laborales", "ley", "disciplina", "represalias", "acoso", "despido", "qué decir"],
  "member-support": [
    "alert the committee", "alertar a mi miembro del comité",
    "member support", "help", "emergency rights checklist", "urgent help", "alert a steward", "unsafe work", "safety", "danger", "accommodations", "disability", "hr contact", "human resources", "onboarding", "new member", "getting started", "mentorship", "mentoring", "worker support", "alert a committee member", "new worker",
    "apoyo para miembros", "ayuda", "derechos en emergencias", "ayuda urgente", "alertar a mi delegado", "trabajo inseguro", "seguridad", "peligro", "adaptaciones", "discapacidad", "contacto con rr. hh.", "rrhh", "recursos humanos", "orientación", "nuevo miembro", "primeros pasos", "mentoría", "apoyo para trabajadores", "alertar a mi miembro del comité", "nuevo trabajador",
  ],
  "org-structure": ["org structure", "organization structure", "org chart", "employer", "management", "union officers", "who is in charge", "estructura organizativa", "organigrama", "empleador", "dirección", "dirigentes del sindicato", "quién está a cargo"],
  hub: [
    "election", "union election", "voluntary recognition", "elección", "reconocimiento voluntario",
    "my union", "my chapter", "documents", "library", "minutes", "organize", "partners", "handshakes", "download my data", "delete my account", "my campaign",
    "mi sindicato", "mi capítulo", "capítulos", "documentos", "biblioteca", "actas", "organizar", "socios", "descargar mis datos", "eliminar mi cuenta", "mi campaña", "campañas",
  ],
  network: ["coordination and network", "partner organizations", "chapters", "committees", "coalitions", "coordinación y red", "organizaciones aliadas", "capítulos", "comités", "coaliciones", "campaigns", "campañas"],
  voice: ["be heard", "feedback", "steward request", "raise an issue", "complaints", "concerns", "suggestions", "ideas", "hazte oír", "opinión", "quejas", "inquietudes", "inquietud", "sugerencias", "comentarios", "committee member request", "asuntos"],
  qa: ["member questions", "ask a question", "answers", "q&a", "preguntas de los miembros", "hacer una pregunta", "preguntar", "respuestas", "worker questions", "preguntas de los trabajadores"],
  pay: ["pay tools", "wages", "salary", "back pay", "pay scale", "raise", "paycheck", "calculator", "herramientas de pago", "herramientas salariales", "salarios", "sueldos", "paga", "pago retroactivo", "tabla salarial", "aumento", "calculadora"],
  events: ["events", "calendar", "meetings", "rsvp", "check in", "eventos", "calendario", "reuniones", "reunión", "confirmar asistencia"],
  actions: ["collective actions", "petitions", "rally", "picket", "protest", "volunteer", "acciones colectivas", "peticiones", "petición", "manifestación", "piquete", "protesta", "voluntariado"],
  "site-guide": ["site guide", "how to use this site", "help", "tutorial", "guía del sitio", "cómo usar este sitio", "ayuda"],
  notifications: ["notifications", "alerts", "reminders", "notices", "activity", "notificaciones", "alertas", "recordatorios", "avisos", "actividad"],
  profile: ["profile", "my details", "my account", "contact details", "address", "seniority", "shift bids", "perfil", "mis datos", "mi cuenta", "datos de contacto", "dirección", "antigüedad", "pujas de turnos"],
  accessHistory: ["access history", "who saw my case", "who viewed my profile", "historial de acceso", "quién vio mi caso", "quién vio mi perfil", "who saw my issue", "quién vio mi asunto"],
  settings: [
    "settings", "account", "preferences", "password", "change my password", "language", "spanish", "theme", "appearance", "privacy", "security", "two-step sign-in", "passkey", "phone number", "text messages", "email", "devices", "sign out", "log out",
    "ajustes", "configuración", "cuenta", "preferencias", "contraseña", "cambiar mi contraseña", "idioma", "inglés", "tema", "apariencia", "privacidad", "seguridad", "inicio en dos pasos", "llave de acceso", "número de teléfono", "mensajes de texto", "correo electrónico", "dispositivos", "cerrar sesión",
  ],
  "member-requests": ["requests", "ask for a role", "solicitudes", "pedir un rol"],

  // Shared staff pages.
  "workload-history": ["workplace log", "registro del centro de trabajo", "workload log", "hours worked", "overtime", "time log", "registro de carga de trabajo", "horas trabajadas", "horas extra", "sobretiempo", "registro de tiempo"],
  "events-desk": ["events desk", "calendar", "meetings", "schedule a meeting", "attendance", "check-ins", "scan check-ins", "escritorio de eventos", "calendario", "reuniones", "reunión", "programar una reunión", "asistencia", "escanear registros de asistencia", "meetings desk", "escritorio de reuniones"],
  campaigns: ["campaigns", "ballots", "polls", "votes", "surveys", "elections", "campañas", "votación", "votaciones", "boletas", "sondeos", "encuestas", "elecciones"],
  coordination: ["coordination and network", "partnerships", "partners", "coalitions", "committees", "outreach", "mou", "coordinación y red", "alianzas", "convenios", "socios", "coaliciones", "comités", "alianza"],
  analytics: ["organization analytics", "stats", "statistics", "reports", "charts", "numbers", "analítica de la organización", "estadísticas", "estadísticas de la organización", "informes", "gráficos", "cifras"],
  "organization-map": ["organization map", "org chart", "employer", "leaders", "agencies", "mapa organizacional", "organigrama", "empleador", "dirigentes", "agencias"],
  "qa-queue": ["q&a queue", "member questions", "answer a question", "cola de preguntas", "preguntas de los miembros", "responder una pregunta", "worker questions", "preguntas de los trabajadores"],
  automations: ["automations", "recipes", "automatic reminders", "workflows", "automatizaciones", "recetas", "recordatorios automáticos", "flujos de trabajo"],
  tasks: ["tasks", "to do", "chapter work", "board", "deadlines", "tareas", "pendientes", "trabajo del capítulo", "tablero", "plazos", "campaign work", "trabajo de la campaña"],
  integrations: ["integrations", "connected services", "connections", "api keys", "webhooks", "single sign-on", "text message provider", "integraciones", "servicios conectados", "conexiones", "claves de api", "inicio de sesión único"],
  requests: ["requests", "access requests", "approve a role", "solicitudes", "solicitudes de acceso", "aprobar un rol"],
  "chapter-notices": ["chapter notices", "announcements", "avisos del capítulo", "anuncios", "campaign notices", "avisos de la campaña"],

  // Committee member.
  steward: ["casework desk", "casework", "escritorio de casos", "gestión de casos", "issue work desk", "issue work", "escritorio de asuntos", "gestión de asuntos", "committee desk", "escritorio del comité"],
  "steward-caseload": ["your issues", "sus asuntos", "your caseload", "my cases", "grievances assigned to me", "open a case", "deadlines", "seniority list", "shift bids", "tu carga de casos", "mis casos", "quejas y casos asignados", "abrir un caso", "plazos", "lista de antigüedad", "pujas de turnos", "turnos", "my issues", "issues assigned to me", "open an issue", "tu carga de asuntos", "mis asuntos", "asuntos y asuntos asignados", "abrir un asunto"],
  "steward-requests": ["member requests", "help requests", "representation", "solicitudes de miembros", "pedidos de ayuda", "representación", "worker requests", "solicitudes de trabajadores"],
  "steward-appointments": ["one-on-ones", "reuniones individuales", "appointments", "meetings", "availability", "office hours", "citas", "reuniones", "disponibilidad", "horario de atención"],
  "steward-forms": ["forms review", "review a form", "submitted forms", "approve a form", "revisión de formularios", "revisar un formulario", "formularios enviados", "aprobar un formulario"],
  "steward-messages": ["steward messages", "member messages", "reply to a member", "mensajes de delegados", "mensajes de los miembros", "responder a un miembro", "committee member messages", "worker messages", "reply to a worker", "mensajes de miembros del comité", "mensajes de los trabajadores", "responder a un trabajador"],
  "steward-checkins": ["scan check-ins", "attendance", "check in a member", "registrar entradas", "escanear registros de asistencia", "asistencia", "check in a worker"],
  "steward-broadcasts": ["broadcasts", "announcements", "notices", "comunicados", "anuncios", "avisos"],
  "steward-email-intake": ["email intake", "outside emails", "inbox", "recepción de correo", "correo electrónico", "correos externos", "bandeja de entrada"],
  "steward-workload": ["workplace log insights", "información del registro del centro de trabajo", "workload intelligence", "workload trends", "statistics", "fair assignment", "inteligencia de carga de trabajo", "tendencias", "estadísticas", "reparto justo"],
  "steward-casework-hub": [...BARGAINING_HUB, "open a case", "abrir un caso", "open an issue", "abrir un asunto"],
  "steward-workplace-issues": ["workplace issues", "safety", "hazards", "asuntos del lugar de trabajo", "seguridad", "peligros"],

  // Campaign lead.
  coordinator: ["case queue", "grievances", "overdue cases", "cola de casos", "quejas", "casos vencidos", "issue queue", "issues", "overdue issues", "cola de asuntos", "asuntos", "asuntos vencidos"],
  "coordinator-people": PEOPLE_LISTS,
  "coordinator-cases": ["active cases", "grievances", "assign a steward", "case board", "casos activos", "quejas", "asignar un caso", "tablero de casos", "active issues", "issues", "assign a committee member", "issue board", "asuntos activos", "asuntos", "asignar un asunto", "tablero de asuntos"],
  "coordinator-deadlines": ["upcoming deadlines", "due dates", "overdue", "seniority list", "shift bids", "próximos plazos", "vencimientos", "vencidos", "lista de antigüedad", "pujas de turnos"],
  "coordinator-appointments": APPOINTMENT_DESK,
  "coordinator-macros": ["case macros", "bulk actions", "macros de casos", "acciones en lote", "issue macros", "macros de asuntos"],
  "coordinator-casework-hub": [...BARGAINING_HUB, "checklists", "retaliation", "listas de verificación", "represalias"],

  // Advisor.
  advisor: ["advisor desk", "chapter health", "chapter score", "escritorio de asesoría", "salud del capítulo", "puntuación del capítulo", "campaign health", "campaign score", "salud de la campaña", "puntuación de la campaña"],
  "advisor-workload": ["collective workplace log", "registro colectivo del centro de trabajo", "collective workload", "hours", "averages", "carga de trabajo colectiva", "horas", "promedios"],
  "advisor-turnout": ["latest vote turnout", "quorum", "election results", "participación en la última votación", "quórum", "resultados"],
  "advisor-risks": ["at-risk signals", "warnings", "señales de riesgo", "advertencias"],
  "advisor-leadership": LEADERSHIP,
  "advisor-roles": ["roles in the local", "roles in the organization", "make someone a steward", "permissions", "roles en la organización", "nombrar un delegado", "permisos", "roles in the campaign", "make someone a committee member", "roles en la campaña", "nombrar un miembro del comité"],
  "advisor-invite": ["invite people", ...INVITE, "invitar personas"],
  "advisor-appointments": APPOINTMENT_DESK,

  // Admin.
  admin: ["chapter admin", "administración del capítulo", "campaign admin", "administración de la campaña"],
  "admin-access": ["organization roles & access", "chapter roles", "permissions", "make someone a steward", "roles y acceso de la organización", "permisos", "nombrar un delegado", "campaign roles", "make someone a committee member", "nombrar un miembro del comité"],
  "admin-mfa": ["two-step sign-in status", "authenticator", "mfa", "estado del inicio en dos pasos", "autenticador"],
  "admin-events": ["events & check-in codes", "meetings", "calendar", "attendance", "eventos y códigos de registro", "reuniones", "reunión", "calendario", "asistencia", "meetings & check-in codes", "reuniones y códigos de registro"],
  "admin-form-templates": ["form templates", "create a form", "edit a form", "plantillas de formularios", "crear un formulario", "editar un formulario"],
  "admin-audit": ["recent admin activity", "audit log", "operations health", "actividad administrativa reciente", "registro de auditoría", "estado operativo"],
  "admin-organization-audit": ["organization audit ledger", "audit log", "legal hold", "registro de auditoría de la organización", "retención legal"],
  "admin-job-health": ["job health", "background jobs", "operations health", "salud de trabajos", "tareas en segundo plano", "estado operativo"],
  "admin-member-directory": MEMBER_LIST,
  "admin-organization": ["organization & chapters", "groups", "nested groups", "subgroups", "units", "worksites", "organización y capítulos", "grupos", "grupos anidados", "subgrupos", "unidades", "lugares de trabajo", "organization & campaigns", "organización y campañas"],
  "admin-chapter-handshake": ["chapter partnerships & connections", "partners", "handshakes", "mou", "alianzas y conexiones del capítulo", "socios", "convenios", "campaign partnerships & connections", "alianzas y conexiones de la campaña"],
  "admin-handshake-documents": HANDSHAKE_DOCUMENTS,
  "admin-chapter-memberships": ["participación en varias campañas", "campaign participation", "multi-chapter membership", "move a member", "transfer", "membresía en varios capítulos", "trasladar a un miembro", "multi-campaign participation", "move a worker", "participación en varias campañas", "trasladar a un trabajador"],
  "admin-configuration": ["feature switches & limits", "organization settings", "turn a feature off", "interruptores de funciones y límites", "configuración de la organización", "ajustes de la organización", "desactivar una función"],
  "admin-labels": ["labels and navigation", "rename", "menu names", "etiquetas y navegación", "cambiar nombres", "nombres del menú"],
  "admin-failed-logins": ["failed sign-in inbox", "login problems", "bandeja de inicios fallidos", "problemas de acceso"],
  "admin-lifecycle": ["account and data", "cuentas y datos"],
  "admin-invitations": INVITE,
  "admin-roster-import": ["invite a roster from csv", "import members", "upload a list", "spreadsheet", "invitar una lista desde csv", "importar miembros", "subir una lista", "hoja de cálculo", "import workers", "importar trabajadores"],
  "admin-signin-recovery": ["sign-in help", "new password or address", "reset a password", "locked out", "forgot password", "ayuda para iniciar sesión", "contraseña o dirección nueva", "restablecer una contraseña", "cuenta bloqueada", "olvidó su contraseña"],
  "admin-governance": ["data rights", "privacy requests", "derechos sobre los datos", "solicitudes de privacidad"],
  "admin-compass-governance": ["compass governance", "gobernanza de compass", "guide governance", "gobernanza de la guía"],
  "admin-evidence-operations": ["evidence tools", "field notes", "herramientas de evidencia", "notas de campo"],
  "admin-member-operations": ["member operations", "update member records", "bulk edit", "welcome messages", "operaciones de miembros", "actualizar datos de miembros", "edición en lote", "mensajes de bienvenida", "worker operations", "update worker records", "operaciones de trabajadores", "actualizar datos de trabajadores"],
  "admin-retention-engine": ["data retention", "delete old records", "retención de datos", "eliminar registros antiguos"],
  "admin-leadership-reviews": ["president reviews", "revisiones de la presidencia", "campaign chair reviews", "revisiones de la presidencia de campaña"],
  "admin-appointments": APPOINTMENT_DESK,
  "admin-setup-review": ["set up your organization", "add a chapter", "configura tu organización", "agregar un capítulo", "add a campaign", "agregar una campaña"],
  "admin-people-waiting": ["people waiting", "join requests", "personas en espera", "solicitudes de ingreso"],
  "admin-people-lists": ["people lists", "organizing stages", "contact goals", "listas de personas", "etapas de organización", "metas de contacto"],

  // Campaign chair.
  vp: ["leadership overview", "chapter health", "chapter score", "key figures", "panorama de liderazgo", "resumen de liderazgo", "salud del capítulo", "puntuación del capítulo", "cifras clave", "campaign health", "campaign score", "salud de la campaña", "puntuación de la campaña"],
  "vp-trend": ["membership trend", "new members", "growth", "tendencia de membresía", "nuevos miembros", "crecimiento", "participation trend", "new workers", "tendencia de participación", "nuevos trabajadores"],
  "vp-attention": ["needs exec attention", "overdue cases", "late grievances", "requiere atención ejecutiva", "casos vencidos", "quejas atrasadas", "overdue issues", "late issues", "asuntos vencidos", "asuntos atrasadas"],
  "vp-leadership": LEADERSHIP,
  "vp-priorities": ["campaigns & priorities", "open votes", "campañas y prioridades", "votaciones abiertas"],
  "vp-events": ["próximas reuniones", "upcoming meetings", "upcoming events", "calendar", "meetings", "próximos eventos", "calendario", "reuniones", "reunión", "upcoming meetings", "próximas reuniones"],
  "vp-history": ["chapter history", "milestones", "past officers", "historial del capítulo", "hitos", "dirigentes anteriores", "campaign history", "historial de la campaña"],
  "vp-invitations": INVITE,
  "vp-member-directory": MEMBER_LIST,
  "vp-handshake-documents": HANDSHAKE_DOCUMENTS,
  "vp-other-chapters": ["otras campañas", "other campaigns", "other chapters", "partners", "handshakes", "partnerships", "mou", "otros capítulos", "socios", "alianzas", "convenios", "other campaigns", "otras campañas"],
  "record-roles": ["roles, units and committees", "officers", "roles, unidades y comités", "dirigentes"],
  "record-budget": ["chapter budgets", "spending", "treasury", "presupuestos del capítulo", "gastos", "tesorería", "campaign budgets", "presupuestos de la campaña"],

  // Pages that only search names (STAFF_TAB_PAGES and STAFF_SEARCH_PAGES).
  "support-handoffs": ["handoffs", "traspasos"],
  "coordination-mobilize": ["mobilize", "mobilization", "outreach", "movilizar", "movilización"],
  "campaigns-polls": ["live polls", "votaciones en vivo", "sondeos", "encuestas"],
  "vp-search-record": ["the record", "meeting minutes", "timeline", "el registro", "actas de reunión", "cronología"],
  "vp-search-library": ["library", "documents", "biblioteca", "documentos"],
  "vp-search-pulse": ["pulse", "charts", "pulso", "gráficos"],
});

const folded = (value) => String(value ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
const wordsOf = (value) => folded(value).split(/[^\p{L}\p{N}]+/u).filter(Boolean);
// From the start of a word only, so "ice" is not found inside "licencia". A
// typed plural finds the singular too ("licenses" and "license").
const startsWord = (word, token) => word.startsWith(token) || token === `${word}s` || token === `${word}es`;

let prepared = null;
function termsFor(key) {
  prepared ??= new Map(Object.entries(FEATURE_SEARCH_WORDS).map(([name, terms]) => [name, terms.map(wordsOf)]));
  return prepared.get(key) ?? [];
}

/**
 * How well a page answers to what was typed: 3 for one of its words exactly, 2
 * for the start of one, 1 for a word inside one, 0 for none. Every typed word
 * must stand in the same entry, so "member card" never adds up from two.
 * @param {string} key @param {string} query
 */
export function searchWordRank(key, query) {
  const tokens = wordsOf(query);
  // One letter is not yet a word; it would list nearly every page.
  if (tokens.join("").length < 2) return 0;
  let best = 0;
  for (const term of termsFor(key)) {
    if (!tokens.every((token) => term.some((word) => startsWord(word, token)))) continue;
    const inOrder = tokens.every((token, index) => term[index] !== undefined && startsWord(term[index], token));
    const exact = inOrder && term.length === tokens.length && tokens.every((token, index) => token.length >= term[index].length);
    best = Math.max(best, exact ? 3 : inOrder ? 2 : 1);
  }
  return best;
}
