// Quarterly Member Pulse, adapted from the donor questionnaire at 9f34a751.
// The committee member is named as such ("My committee member"; December 20, 2026); question keys are unchanged so
// answers line up across quarters. Surveys already sent keep the words they
// were sent with. The organization's term rules pass through as in other
// English copy, but they cover only chapter and worksite (termRules in
// src/lib/LanguageContext.jsx), so no organization word replaces Steward
// today.
// Keys and ordering match across languages. Retain the original single-language
// shape for the receipt-backed quarterly seed, which hashes its fixtures.
const yesNo = [["Yes", "Sí"], ["No", "No"]];
const scale = Array.from({ length: 11 }, (_, score) => String(score));
const scaleEnds = [["Strongly Disagree", "Totalmente en desacuerdo"], ["Strongly Agree", "Totalmente de acuerdo"]];

const fallbackWorksites = [
  ["Main worksite", "Lugar de trabajo principal"], ["Satellite worksite", "Sede secundaria"],
  ["Field or mobile work", "Trabajo de campo o itinerante"], ["Remote", "A distancia"],
  ["Other or not listed", "Otro o no aparece en la lista"],
];
const fallbackRoles = [
  ["Administrative or office support", "Administración o apoyo de oficina"], ["Operations or field services", "Operaciones o servicios de campo"],
  ["Technical or professional services", "Servicios técnicos o profesionales"], ["Direct service or care", "Atención directa"],
  ["Other or not listed", "Otro o no aparece en la lista"],
];
const priorities = [
  ["Pay and benefits", "Salarios y prestaciones"], ["Staffing and workload", "Dotación de personal y carga de trabajo"],
  ["Scheduling and flexibility", "Horarios y flexibilidad"], ["Health and safety", "Salud y seguridad"],
  ["Union recognition", "Reconocimiento del sindicato"], ["Training and advancement", "Capacitación y ascenso"],
  ["Fair treatment at work", "Trato justo en el trabajo"], ["Other", "Otra"],
];

const paragraph = (required = false) => ({ type: "paragraph", required });
const radio = (options) => ({ type: "radio", options });
const dropdown = (config, options) => ({ type: "dropdown", config, options });
const checkbox = (options, maxSelections) => ({ type: "checkbox", options, maxSelections });

// Unmarked rows are required 0–10 scale questions. The 85 rows keep their
// order and keys; the wording fits a campaign with no contract yet. The three
// branch anchors use stable names.
const sections = [
  ["work-context", ["Work Context", "Contexto laboral"], [
    ["What is your worksite / program / region?", "¿En qué lugar de trabajo, programa o región trabaja?", dropdown("worksite", fallbackWorksites)],
    ["What is your role / job group?", "¿Cuál es su función o grupo ocupacional?", dropdown("classification", fallbackRoles)],
    ["What shift do you work?", "¿En qué turno trabaja?", radio([["Day", "Diurno"], ["Evening", "Vespertino"], ["Night", "Nocturno"], ["Rotating/Variable", "Rotativo o variable"]])],
    ["How long have you been in your current role at this employer?", "¿Cuánto tiempo lleva en su puesto actual con este empleador?", radio([["Less than 1 year", "Menos de 1 año"], ["1-3 years", "1–3 años"], ["4-7 years", "4–7 años"], ["8-15 years", "8–15 años"], ["15+ years", "15 años o más"]])],
    ["Have you contacted a committee member for help with a work-related issue in the past 12 months?", "¿Has pedido ayuda a un miembro del comité con un asunto laboral en los últimos 12 meses?", { ...radio(yesNo), anchor: "steward-contact" }],
  ]],
  ["overall-satisfaction", ["Overall Satisfaction", "Satisfacción general"], [
    ["I am satisfied with the support I get from the campaign.", "Estoy conforme con el apoyo que recibo de la campaña."],
    ["I trust the union to act in members' best interests.", "Confío en que el sindicato actúa en beneficio de sus miembros."],
    ["I feel more protected from unfair treatment at work because of my union.", "Gracias a mi sindicato, me siento más protegido frente al trato injusto en el trabajo."],
    ["I would recommend union membership to a coworker.", "Recomendaría a un compañero de trabajo afiliarse al sindicato."],
  ]],
  ["steward-experience", ["Committee Experience", "Experiencia con tu miembro del comité"], [
    ["My committee member responded to me in a timely manner.", "Mi miembro del comité me respondió a tiempo."],
    ["My committee member treated me with respect.", "Mi miembro del comité me trató con respeto."],
    ["My committee member explained my options clearly.", "Mi miembro del comité me explicó mis opciones con claridad."],
    ["My committee member followed through on their commitments.", "Mi miembro del comité cumplió sus compromisos."],
    ["My committee member advocated effectively on my behalf.", "Mi miembro del comité defendió eficazmente mis intereses."],
    ["I felt safe raising concerns with my committee member.", "Me sentí con la confianza de plantear mis inquietudes a mi miembro del comité."],
    ["My committee member handled confidentiality appropriately.", "Mi miembro del comité respetó la confidencialidad."],
    ["What should committee members do to improve? (optional)", "¿Qué podrían hacer mejor los miembros del comité? (opcional)", paragraph()],
  ], ["steward-contact", 0]],
  ["steward-access", ["Committee Access", "Acceso a miembros del comité"], [
    ["I know how to contact a committee member or organizer.", "Sé cómo contactar a un miembro del comité o a un organizador."],
    ["I am confident I would get help if I needed it.", "Confío en que recibiría ayuda si la necesitara."],
    ["It is easy to figure out who to contact.", "Es fácil saber a quién contactar."],
  ], ["steward-contact", 1]],
  ["chapter-effectiveness", ["Campaign Effectiveness", "Eficacia de la campaña"], [
    ["Organizers understand the day-to-day challenges of my job.", "Los organizadores entienden los retos cotidianos de mi trabajo."],
    ["I receive regular and clear communication from the campaign.", "Recibo información clara y periódica de mi campaña."],
    ["The campaign brings workers together effectively around shared concerns.", "La campaña reúne eficazmente a los trabajadores para abordar problemas comunes."],
    ["I know how to reach my campaign contact.", "Sé cómo comunicarme con mi contacto en la campaña."],
    ["Support is fair across roles and shifts.", "El apoyo es equitativo en todos los puestos y turnos."],
  ]],
  ["local-leadership", ["Local Leadership", "Dirigencia local"], [
    ["Leadership communicates decisions clearly.", "La dirigencia comunica sus decisiones con claridad."],
    ["I understand how decisions are made.", "Entiendo cómo se toman las decisiones."],
    ["The campaign provides clear information about how its money is spent.", "La campaña informa claramente cómo se usa su dinero."],
    ["Leadership is accountable to member feedback.", "La dirigencia responde ante los miembros por cómo atiende sus comentarios."],
    ["Internal union processes feel fair.", "Me parecen justos los procesos internos del sindicato."],
    ["The union welcomes differing opinions.", "El sindicato acoge opiniones diferentes."],
    ["The union has a clear strategy for addressing members' most important issues.", "El sindicato tiene una estrategia clara para atender los problemas más importantes de sus miembros."],
    ["Union leadership communicates its strategy and goals to members.", "La dirigencia sindical comunica su estrategia y sus objetivos a los miembros."],
    ["I understand what the union is working toward over the next 6-12 months.", "Entiendo lo que el sindicato busca lograr en los próximos 6–12 meses."],
  ]],
  ["contract-enforcement", ["Progress on Workplace Issues", "Avance en los asuntos laborales"], [
    ["The campaign follows through on workplace issues effectively.", "La campaña da seguimiento eficaz a los asuntos laborales."],
    ["The union communicates realistic timelines.", "El sindicato comunica plazos realistas."],
    ["The union provides clear updates on issues.", "El sindicato informa con claridad sobre el avance de los asuntos."],
    ["The union prioritizes the working conditions that matter most to members.", "El sindicato da prioridad a las condiciones laborales que más importan a sus miembros."],
    ["Have you reported a workplace issue to the campaign, or been part of one, in the past 24 months?", "¿Has informado a la campaña de un asunto laboral, o has participado en uno, en los últimos 24 meses?", { ...radio(yesNo), anchor: "grievance" }],
  ]],
  ["representation-process", ["Issue Follow-Up", "Seguimiento de los asuntos"], [
    ["I understood the steps and timeline of my issue.", "Entendí los pasos y plazos de mi asunto."],
    ["I felt supported while my issue was being worked on.", "Recibí apoyo mientras se atendía mi asunto."],
    ["I received updates often enough about my issue.", "Recibí información sobre mi asunto con suficiente frecuencia."],
    ["The outcome of my issue feels justified.", "Me parece justificado el resultado de mi asunto."],
  ], ["grievance", 0]],
  ["communication-quality", ["Communication Quality", "Calidad de la comunicación"], [
    ["Union communications are clear and actionable.", "Las comunicaciones del sindicato son claras e indican qué acciones puedo tomar."],
    ["I receive enough information from the union.", "Recibo suficiente información del sindicato."],
    ["I can find information from the union easily.", "Puedo encontrar fácilmente la información del sindicato."],
    ["I receive union communications regardless of my shift or location.", "Recibo las comunicaciones del sindicato sin importar mi turno o lugar de trabajo."],
    ["Union meetings are worth attending.", "Vale la pena asistir a las reuniones del sindicato."],
  ]],
  ["member-voice", ["Member Voice & Culture", "Voz de los miembros y cultura"], [
    ["My voice matters in this union.", "Mi voz cuenta en este sindicato."],
    ["The union actively seeks member input.", "El sindicato busca activamente la opinión de sus miembros."],
    ["Members are treated with dignity by union leadership.", "La dirigencia sindical trata a sus miembros con dignidad."],
    ["Newer members are well-supported.", "Los miembros más nuevos reciben buen apoyo."],
    ["Internal conflicts are handled respectfully.", "Los conflictos internos se manejan con respeto."],
  ]],
  ["value-collective-action", ["Value & Collective Action", "Valor y acción colectiva"], [
    ["Taking part in the campaign is worth my time.", "Participar en la campaña vale mi tiempo."],
    ["The union's priorities reflect member needs.", "Las prioridades del sindicato reflejan las necesidades de sus miembros."],
    ["The union is ready to take collective action when needed.", "El sindicato está preparado para actuar colectivamente cuando haga falta."],
    ["I understand how to get more involved.", "Sé cómo participar más."],
    ["I believe that acting together, we can win real improvements.", "Creo que, si actuamos juntos, podemos lograr mejoras concretas."],
  ]],
  ["scheduling-office-days", ["Scheduling & Office Days", "Horarios y días presenciales"], [
    ["I understand proposed scheduling/office day changes.", "Entiendo los cambios propuestos a los horarios o días presenciales."],
    ["I am adequately informed about scheduling decisions.", "Recibo suficiente información sobre las decisiones de horarios."],
    ["Scheduling decisions use clear and fair criteria.", "Las decisiones sobre horarios se basan en criterios claros y justos."],
    ["My work can reasonably be done under current expectations.", "Puedo hacer mi trabajo razonablemente con las expectativas actuales."],
    ["The current scheduling approach allows me to do my job effectively.", "La forma actual de organizar los horarios me permite hacer bien mi trabajo."],
    ["The scheduling approach supports my wellbeing.", "La forma de organizar los horarios favorece mi bienestar."],
    ["My scheduling concerns would be taken seriously.", "Mis inquietudes sobre los horarios se tomarían en serio."],
    ["What is your biggest scheduling challenge? (optional)", "¿Cuál es su mayor dificultad con los horarios? (opcional)", paragraph()],
  ]],
  ["priorities-closing", ["Priorities & Closing Thoughts", "Prioridades y comentarios finales"], [
    ["Select your top 3 union priorities for the next 6-12 months.", "Elija sus tres prioridades principales para el sindicato en los próximos 6–12 meses.", checkbox(priorities, 3)],
    ["The #1 change you want the union to make.", "¿Cuál es el cambio que más le gustaría que hiciera el sindicato?", paragraph(true)],
    ["One thing the union should keep doing.", "¿Qué debería seguir haciendo el sindicato?", paragraph(true)],
    ["Additional comments - please do not include names.", "¿Tiene otros comentarios? Por favor, no incluya nombres.", paragraph()],
  ]],
  ["return-to-office-change", ["Return-to-Office Change", "Cambio en el regreso a la oficina"], [
    ["I was given adequate notice about the change in required office days.", "Recibí aviso con suficiente antelación sobre el cambio en los días obligatorios en la oficina."],
    ["The reasons for increasing required office days were clearly explained.", "Se explicaron claramente las razones para aumentar los días obligatorios en la oficina."],
    ["The union fought to protect our interests during the return-to-office change.", "El sindicato luchó por proteger nuestros intereses durante el cambio en el regreso a la oficina."],
    ["My committee member kept me informed about what the union was doing to address the office day increase.", "Mi miembro del comité me mantuvo al tanto de lo que hacía el sindicato ante el aumento de días en la oficina."],
    ["I had a meaningful opportunity to share my concerns about the change before it was finalized.", "Tuve una oportunidad real de expresar mis inquietudes sobre el cambio antes de que se decidiera."],
    ["The union pushed for the best outcome it could on the office day requirement.", "El sindicato luchó por el mejor resultado posible sobre la obligación de asistir a la oficina."],
    ["The change in office days has negatively impacted my work-life balance.", "El cambio en los días de oficina ha perjudicado mi equilibrio entre el trabajo y la vida personal."],
    ["I am confident the union will continue to advocate on office day requirements going forward.", "Confío en que el sindicato seguirá defendiendo nuestros intereses en cuanto a los días obligatorios en la oficina."],
    ["What could the union or committee members have done differently regarding the office day change? (optional)", "¿Qué podrían haber hecho de otra manera el sindicato o sus miembros del comité ante el cambio en los días de oficina? (opcional)", paragraph()],
  ]],
  ["workforce-mobility", ["Workforce Mobility", "Movilidad laboral"], [
    ["How likely are you to still be working at this organization one year from now?", "¿Qué tan probable es que siga trabajando en esta organización dentro de un año?", radio([["Very Likely", "Muy probable"], ["Likely", "Probable"], ["Uncertain", "No lo sé"], ["Unlikely", "Poco probable"], ["Very Unlikely", "Muy poco probable"]])],
    ["Are you currently exploring job opportunities outside of this organization?", "¿Está explorando oportunidades de empleo fuera de esta organización?", { ...radio(yesNo), anchor: "job-search" }],
    ["The union is effectively addressing the workplace factors that most influence members' decisions to stay or leave.", "El sindicato atiende eficazmente los factores laborales que más influyen en la decisión de quedarse o irse."],
    ["What would most encourage you to stay at this organization? (optional)", "¿Qué le animaría más a quedarse en esta organización? (opcional)", paragraph()],
  ]],
  ["outside-opportunities", ["Exploring Outside Opportunities", "Búsqueda de otras oportunidades"], [
    ["What types of opportunities are you exploring outside of this organization? Select all that apply.", "¿Qué tipos de oportunidades está explorando fuera de esta organización? Seleccione todas las que correspondan.", checkbox([["Transfer to another department or site", "Traslado a otro departamento o lugar de trabajo"], ["Another employer in the same field", "Otro empleador del mismo sector"], ["Private sector", "Sector privado"], ["Non-profit or education", "Organización sin fines de lucro o educación"], ["Not sure yet", "Aún no lo sé"]])],
    ["What are the primary reasons you are considering leaving? Select up to 3.", "¿Cuáles son los motivos principales por los que considera irse? Elija hasta 3.", checkbox([["Pay & Benefits", "Salarios y prestaciones"], ["Workload / Caseload", "Carga de trabajo o de casos"], ["Management & Supervision", "Dirección y supervisión"], ["Limited Advancement or Transfer Opportunities", "Pocas oportunidades de ascenso o traslado"], ["Work-Life Balance", "Equilibrio entre el trabajo y la vida personal"], ["Return-to-Office Policy", "Política de regreso a la oficina"], ["Job Stress / Burnout", "Estrés o agotamiento laboral"], ["Workplace Culture", "Cultura laboral"], ["Other", "Otro"]], 3)],
  ], ["job-search", 0]],
];

export function quarterlyPulseDraft(lang, workplaceOptions = {}, rules = [], bilingualEnglishRules = null) {
  const language = lang === "es" ? 1 : 0;
  const pick = (pair) => pair[language];
  // Rename the built-in template before incorporating the organization's own choices.
  const templateCopy = (pair) => rules.reduce((text, rule) => text.replace(rule.pattern, rule.replace), pick(pair));
  const key = (number) => `quarterly-pulse-${number}`;
  let number = 0;
  return {
    title: pick(["Quarterly worker Pulse", "Pulso trimestral de trabajadores"]),
    description: pick([
      "Full quarterly member feedback survey. Members should avoid names in open-text responses.",
      "Encuesta trimestral completa para conocer la opinión de los miembros. Evite incluir nombres en las respuestas abiertas.",
    ]),
    cadence: "quarterly",
    questions: sections.flatMap(([sectionKey, title, rows, branch]) => rows.map(([en, es, details = {}]) => {
      const { type = "scale", required = true, config, options, maxSelections, anchor } = details;
      number++;
      let choices = type === "scale" ? [...scale] : options?.map(templateCopy) || [];
      if (config && Array.isArray(workplaceOptions?.[config])) {
        const configured = [...new Set(workplaceOptions[config].filter((item) => typeof item === "string").map((item) => item.replace(/[\r\n\t]/g, " ").trim()).filter(Boolean))];
        if (configured.length === 1) {
          const optOut = ["Prefer not to say", "Prefiero no responder"];
          const unlisted = options.at(-1);
          const alternatives = config === "classification" ? [optOut, unlisted] : [unlisted, optOut];
          const fallback = alternatives.find((pair) => {
            if (!bilingualEnglishRules) return (pair === optOut ? pick(pair) : templateCopy(pair)) !== configured[0];
            const english = pair === optOut ? pair[0] : bilingualEnglishRules.reduce((text, rule) => text.replace(rule.pattern, rule.replace), pair[0]);
            return configured[0] !== english && configured[0] !== pair[1];
          }) ?? ["Another answer", "Otra respuesta"];
          choices = [...configured, fallback === optOut ? pick(fallback) : templateCopy(fallback)];
        } else if (configured.length > 1) {
          choices = configured;
        }
      }
      return {
        clientKey: key(anchor ?? number), sectionKey, sectionTitle: templateCopy(title),
        label: templateCopy([en, es]), type, required, options: choices,
        ...(branch ? { branchParentKey: key(branch[0]), branchValue: pick(yesNo[branch[1]]) } : {}),
        ...(type === "scale" ? { scaleMinLabel: pick(scaleEnds[0]), scaleMaxLabel: pick(scaleEnds[1]) } : {}),
        ...(maxSelections ? { maxSelections } : {}),
      };
    })),
  };
}

export function bilingualQuarterlyPulseDraft(lang, workplaceOptions, englishRules = []) {
  const authoredLanguage = lang === "es" ? "es" : "en";
  const alternateLanguage = authoredLanguage === "es" ? "en" : "es";
  const primary = quarterlyPulseDraft(authoredLanguage, workplaceOptions, authoredLanguage === "en" ? englishRules : [], englishRules);
  const alternate = quarterlyPulseDraft(alternateLanguage, workplaceOptions, alternateLanguage === "en" ? englishRules : [], englishRules);
  // The source arrays define paired choices. A configured workplace or job
  // group name is already authored data and uses the same text in both languages.
  const questions = primary.questions.map((question, index) => {
    const translated = alternate.questions[index];
    return {
      ...question,
      translations: { [alternateLanguage]: {
        label: translated.label,
        sectionTitle: translated.sectionTitle,
        scaleMinLabel: translated.scaleMinLabel,
        scaleMaxLabel: translated.scaleMaxLabel,
      } },
      options: question.type === "scale" ? question.options : question.options.map((label, position) => ({
        value: `choice-${position + 1}`,
        label,
        translations: { [alternateLanguage]: { label: translated.options[position] } },
      })),
    };
  });
  const byKey = new Map(primary.questions.map((question, index) => [question.clientKey, index]));
  for (const question of questions) {
    if (!question.branchParentKey) continue;
    const parentIndex = byKey.get(question.branchParentKey);
    const selectedIndex = primary.questions[parentIndex].options.indexOf(question.branchValue);
    question.branchValue = questions[parentIndex].options[selectedIndex].value;
  }
  return {
    ...primary,
    authoredLanguage,
    translations: { [alternateLanguage]: { title: alternate.title, description: alternate.description } },
    questions,
  };
}
