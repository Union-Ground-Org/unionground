// Native-only Home copy, copied from the existing web en/es area locales.
// Keep these bounded tables here: importing the web registers exceeds the
// mobile import-graph budget. Chapter-authored content is never translated here.

export const nativeHomeNudgeCopy = {
  en: {
    loadFailed: 'Home suggestions could not be loaded.',
    starterLoadFailed: 'The getting-started suggestion could not be loaded.',
  },
  es: {
    loadFailed: 'No se pudieron cargar las sugerencias de Inicio.',
    starterLoadFailed: 'No se pudo cargar la sugerencia para empezar.',
  },
};

export const nativeCaseDeadlineCopy = {
  "en": {
    "caseSignals.deadline.unnamed": "deadline",
    "caseSignals.deadline.step": "{label} deadline",
    "caseSignals.deadline.stepFallback": "Step",
    "caseSignals.deadline.case": "issue deadline",
    "caseSignals.deadline.phrase": "{name} {when} ({date})",
    "caseSignals.deadline.phraseUndated": "{name} ({date})",
    "caseSignals.deadline.passedOne": "passed 1 day ago",
    "caseSignals.deadline.passed": "passed {count} days ago",
    "caseSignals.deadline.today": "today",
    "caseSignals.deadline.inOne": "in 1 day",
    "caseSignals.deadline.inDays": "in {count} days"
  },
  "es": {
    "caseSignals.deadline.unnamed": "el plazo",
    "caseSignals.deadline.step": "el plazo de {label}",
    "caseSignals.deadline.stepFallback": "un paso",
    "caseSignals.deadline.case": "el plazo del asunto",
    "caseSignals.deadline.phrase": "{name} {when} ({date})",
    "caseSignals.deadline.phraseUndated": "{name} ({date})",
    "caseSignals.deadline.passedOne": "venció hace 1 día",
    "caseSignals.deadline.passed": "venció hace {count} días",
    "caseSignals.deadline.today": "vence hoy",
    "caseSignals.deadline.inOne": "vence en 1 día",
    "caseSignals.deadline.inDays": "vence en {count} días"
  }
};

export const nativeHomeAttentionCopy = {
  "en": {
    "whatMatters.yourCase": "your issue",
    "whatMatters.reasonFiling": "Issue follow-up coming up",
    "whatMatters.reasonFilingPassed": "Issue follow-up passed",
    "whatMatters.lineFiling": "A follow-up {when} on {case}.",
    "whatMatters.dueToday": "is due today",
    "whatMatters.dueTomorrow": "is due tomorrow",
    "whatMatters.dueInDays": "is due in {count} days",
    "whatMatters.daysOverdue": "is {count} days overdue",
    "whatMatters.daysOverdueOne": "is 1 day overdue",
    "whatMatters.deadlineOn": "Follow up {date}",
    "whatMatters.reasonStep": "Step deadline coming up",
    "whatMatters.reasonStepPassed": "Step deadline passed",
    "whatMatters.lineStep": "{case}: {deadline}.",
    "whatMatters.stepDeadlineOn": "{label} deadline {date}",
    "whatMatters.reasonCase": "Issue in progress",
    "whatMatters.lineCase": "{case} is in progress. No issue deadline in the next three days.",
    "whatMatters.reasonRetaliation": "Possible retaliation flagged",
    "whatMatters.reasonTask": "A task assigned to you is due soon",
    "whatMatters.reasonTaskOverdue": "A task assigned to you is overdue",
    "whatMatters.lineTask": "{task} {when}.",
    "whatMatters.taskDueOn": "Due {date}",
    "whatMatters.actionTask": "Open the task",
    "whatMatters.reasonVote": "Your vote is open",
    "whatMatters.closesOn": "Closes {date}",
    "whatMatters.reasonRsvp": "Coming up this week",
    "whatMatters.reasonSurvey": "A survey is waiting for your answer",
    "whatMatters.actionSurvey": "Answer the survey",
    "whatMatters.reasonNoticeOne": "You have an unread notice among your latest twenty",
    "whatMatters.reasonNotice": "You have {count} unread notices among your latest twenty",
    "whatMatters.actionNotice": "Open notices",
    "whatMatters.reasonCaughtUp": "You're caught up",
    "whatMatters.lineCaughtUp": "Nothing needs your attention right now.",
    "whatMatters.actionReviewCase": "Review issue",
    "whatMatters.actionMessageSteward": "Message my committee contact",
    "whatMatters.actionVote": "Cast my vote",
    "whatMatters.actionRsvp": "See meeting and RSVP"
  },
  "es": {
    "whatMatters.yourCase": "tu asunto",
    "whatMatters.reasonFiling": "Se acerca un seguimiento del asunto",
    "whatMatters.reasonFilingPassed": "Venció un seguimiento del asunto",
    "whatMatters.lineFiling": "Un seguimiento {when} en {case}.",
    "whatMatters.dueToday": "vence hoy",
    "whatMatters.dueTomorrow": "vence mañana",
    "whatMatters.dueInDays": "vence en {count} días",
    "whatMatters.daysOverdue": "lleva {count} días vencido",
    "whatMatters.daysOverdueOne": "lleva 1 día vencido",
    "whatMatters.deadlineOn": "Seguimiento {date}",
    "whatMatters.reasonStep": "Se acerca el plazo de un paso",
    "whatMatters.reasonStepPassed": "Venció el plazo de un paso",
    "whatMatters.lineStep": "{case}: {deadline}.",
    "whatMatters.stepDeadlineOn": "Plazo de {label}: {date}",
    "whatMatters.reasonCase": "Asunto en curso",
    "whatMatters.lineCase": "{case} está en curso. Ningún plazo del asunto vence en los próximos tres días.",
    "whatMatters.reasonRetaliation": "Posible represalia señalada",
    "whatMatters.reasonTask": "Una tarea asignada a ti vence pronto",
    "whatMatters.reasonTaskOverdue": "Una tarea asignada a ti está atrasada",
    "whatMatters.lineTask": "{task} {when}.",
    "whatMatters.taskDueOn": "Vence el {date}",
    "whatMatters.actionTask": "Abrir la tarea",
    "whatMatters.reasonVote": "Tu votación está abierta",
    "whatMatters.closesOn": "Cierra el {date}",
    "whatMatters.reasonRsvp": "Esta semana",
    "whatMatters.reasonSurvey": "Una encuesta espera tu respuesta",
    "whatMatters.actionSurvey": "Responder la encuesta",
    "whatMatters.reasonNoticeOne": "Tienes un aviso sin leer entre tus veinte avisos más recientes",
    "whatMatters.reasonNotice": "Tienes {count} avisos sin leer entre tus veinte avisos más recientes",
    "whatMatters.actionNotice": "Abrir avisos",
    "whatMatters.reasonCaughtUp": "Estás al día",
    "whatMatters.lineCaughtUp": "Nada necesita tu atención en este momento.",
    "whatMatters.actionReviewCase": "Revisar el asunto",
    "whatMatters.actionMessageSteward": "Escribir a mi contacto del comité",
    "whatMatters.actionVote": "Emitir mi voto",
    "whatMatters.actionRsvp": "Ver la reunión y confirmar"
  }
};

export const nativeHomeWelcomeCopy = {
  "en": {
    "welcomeBack.eyebrow": "Your campaign",
    "welcomeBack.title": "Good to see you, {name}.",
    "welcomeBack.friend": "friend",
    "welcomeBack.lede": "Here is a quick look at what is happening: what is waiting for you, where the campaign has momentum, and one easy way back in.",
    "welcomeBack.factUpdates": "{count} unread updates",
    "welcomeBack.factUpdatesOne": "1 unread update",
    "welcomeBack.factUpdatesNewest": "Newest: “{title}”",
    "welcomeBack.factUpdatesBody": "Check your notifications for announcements, reminders and campaign updates.",
    "welcomeBack.factActiveTitle": "Your campaign stayed active",
    "welcomeBack.factActiveEvent": "{title} is coming up on {date}.",
    "welcomeBack.factActivePoll": "A campaign vote is still open: {title}",
    "welcomeBack.factMovingTitle": "Your campaign kept moving",
    "welcomeBack.factMovingBody": "Meetings, votes and campaign updates kept going while you were away.",
    "welcomeBack.factBenefitsTitle": "Your worker support is still here",
    "welcomeBack.factBenefitsBody": "Organizing rights, committee help and worker resources are ready when you need a quick answer.",
    "welcomeBack.stepTitle": "We picked the next step for you.",
    "welcomeBack.ctaUpdates": "Catch up on {count} updates",
    "welcomeBack.ctaUpdatesOne": "Catch up on 1 update",
    "welcomeBack.detailUpdates": "Open your notifications to see what’s new.",
    "welcomeBack.ctaPoll": "Vote in the open poll",
    "welcomeBack.ctaEvent": "See what is happening",
    "welcomeBack.ctaCase": "Review issue {reference}",
    "welcomeBack.caseFallback": "details",
    "welcomeBack.detailCase": "Your active issue is still in motion, so this is the quickest way back into the loop.",
    "welcomeBack.ctaResources": "Open organizing rights",
    "welcomeBack.detailResources": "Your organizing rights, committee help and worker resources are a quick way to get re-oriented.",
    "welcomeBack.showHome": "Show my full Home"
  },
  "es": {
    "welcomeBack.eyebrow": "Tu campaña",
    "welcomeBack.title": "Qué bueno verte, {name}.",
    "welcomeBack.friend": "amigo/a",
    "welcomeBack.lede": "Aquí tienes un vistazo rápido: lo que te espera, dónde avanza la campaña y una forma sencilla de volver.",
    "welcomeBack.factUpdates": "{count} novedades sin leer",
    "welcomeBack.factUpdatesOne": "1 novedad sin leer",
    "welcomeBack.factUpdatesNewest": "La más reciente: «{title}»",
    "welcomeBack.factUpdatesBody": "Revisa tus notificaciones para ver anuncios, recordatorios y novedades de la campaña.",
    "welcomeBack.factActiveTitle": "Tu campaña siguió activa",
    "welcomeBack.factActiveEvent": "{title} se acerca el {date}.",
    "welcomeBack.factActivePoll": "Una votación de la campaña sigue abierta: {title}",
    "welcomeBack.factMovingTitle": "Tu campaña siguió avanzando",
    "welcomeBack.factMovingBody": "Las reuniones, las votaciones y las novedades de la campaña siguieron mientras no estabas.",
    "welcomeBack.factBenefitsTitle": "Tu apoyo como trabajador sigue aquí",
    "welcomeBack.factBenefitsBody": "Los derechos de organización, la ayuda del comité y los recursos para trabajadores están listos cuando necesites una respuesta rápida.",
    "welcomeBack.stepTitle": "Elegimos el siguiente paso por ti.",
    "welcomeBack.ctaUpdates": "Ponerte al día con {count} novedades",
    "welcomeBack.ctaUpdatesOne": "Ponerte al día con 1 novedad",
    "welcomeBack.detailUpdates": "Abre tus notificaciones para ver las novedades.",
    "welcomeBack.ctaPoll": "Votar en la encuesta abierta",
    "welcomeBack.ctaEvent": "Ver lo que está pasando",
    "welcomeBack.ctaCase": "Revisar el asunto {reference}",
    "welcomeBack.caseFallback": "detalles",
    "welcomeBack.detailCase": "Tu asunto activo sigue en marcha, así que esta es la forma más rápida de volver a ponerte al día.",
    "welcomeBack.ctaResources": "Abrir derechos de organización",
    "welcomeBack.detailResources": "Tus derechos de organización, la ayuda del comité y los recursos para trabajadores son una forma rápida de orientarte.",
    "welcomeBack.showHome": "Mostrar mi inicio completo"
  }
};

// The words for a retaliation complaint about workplace safety or health
// (#15633), equal to the website's `caseworkUlp.` words letter by letter
// (nativeUiCopy.test.ts). They stand here because the register budget has no
// room for them.
export const nativeSafetyCopy = {
  en: {
    "caseworkUlp.safetyMember.missing": "You generally have 30 calendar days to file a retaliation complaint with {office}. Day 1 is the day after your employer made the decision and told you about it. We can’t confirm your deadline. If you haven’t filed, file promptly even if you think 30 days have passed. You can ask {office} or your committee member for help.",
    "caseworkUlp.safetyMember.unknown": "A deadline as short as 30 calendar days may already be running. We can’t confirm the deadline or where to file. Ask your committee member today to help identify the right office. If you already know where to file and haven’t filed, file promptly even if you think 30 days have passed.",
    "caseworkUlp.safetyMember.ahead": "Estimated last day to file a retaliation complaint with {office}: {date}. This is 30 calendar days after {told}, the day your employer told you about the decision. If you haven’t filed, file as soon as you can.",
    "caseworkUlp.safetyMember.behind": "The ordinary 30-day period counted from {told}, the day your employer told you about the decision, may have passed. This estimate does not decide whether your complaint is timely. If you haven’t filed, file promptly and contact {office} today, even if you think you’re late. Your committee member can help.",
    "caseworkUlp.safetyOffice.osha_11c": "federal OSHA",
    "caseworkUlp.safetyOffice.ma_dls": "the Massachusetts Department of Labor Standards (DLS)",
  },
  es: {
    "caseworkUlp.safetyMember.missing": "Por lo general tienes 30 días calendario para presentar una denuncia por represalias ante {office}. El primer día del plazo es el día siguiente a aquel en que tu empleador tomó la decisión y te la comunicó. No podemos confirmar tu plazo. Si aún no has presentado la denuncia, hazlo cuanto antes, aunque creas que ya pasaron 30 días. Puedes pedir ayuda a {office} o a tu miembro del comité.",
    "caseworkUlp.safetyMember.unknown": "Puede que ya esté corriendo un plazo de tan solo 30 días calendario. No podemos confirmar el plazo ni dónde presentar la denuncia. Pide hoy a tu miembro del comité que te ayude a identificar la agencia correspondiente. Si ya sabes dónde presentar la denuncia y aún no lo has hecho, hazlo cuanto antes, aunque creas que ya pasaron 30 días.",
    "caseworkUlp.safetyMember.ahead": "Último día estimado para presentar una denuncia por represalias ante {office}: {date}. Son 30 días calendario después de la fecha en que tu empleador te comunicó la decisión: {told}. Si aún no has presentado la denuncia, hazlo lo antes posible.",
    "caseworkUlp.safetyMember.behind": "Es posible que ya haya vencido el plazo habitual de 30 días, contado desde la fecha en que tu empleador te comunicó la decisión: {told}. Esta estimación no determina si tu denuncia está dentro del plazo. Si aún no la has presentado, hazlo cuanto antes y comunícate hoy con {office}, aunque creas que ya es tarde. Tu miembro del comité puede ayudarte.",
    "caseworkUlp.safetyOffice.osha_11c": "la OSHA federal",
    "caseworkUlp.safetyOffice.ma_dls": "el Departamento de Normas Laborales de Massachusetts (DLS)",
  },
} satisfies Record<'en' | 'es', Record<string, string>>;
