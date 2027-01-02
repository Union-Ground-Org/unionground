// Issue intelligence on the phone (REQ-UG-ISSUE-INTELLIGENCE-SIGNALS-20261001).
// Member banner only: the server returns the member-safe projection (family
// and thread key), decides whether the feature is on and enforces the privacy
// floor. Copy restored from the old app's lib/issue-threads/privacy.ts and
// output.ts. Each string is translated through the native catalogue in the
// member's language (#10230), with the Spanish the web uses.

export type IssueFamily = 'contract_rights_confusion' | 'retaliation_protected_activity_pressure';

export type MemberIssueSignal = {
  family: IssueFamily;
  threadKey: string;
};

export type IssueGuidanceLink = {
  kind: string;
  title: string;
  description: string;
  route: string;
};

export type IssueSignalCopy = {
  headline: string;
  reason: string;
  whatItIs: string;
  whyItMatters: string;
  guidance: IssueGuidanceLink[];
};

const FAMILY_ORDER: IssueFamily[] = ['retaliation_protected_activity_pressure', 'contract_rights_confusion'];
const THREAD_KEYS: Record<IssueFamily, string> = {
  retaliation_protected_activity_pressure: 'retaliation-protected-activity-pressure',
  contract_rights_confusion: 'contract-rights-confusion',
};

function isIssueFamily(value: unknown): value is IssueFamily {
  return value === 'contract_rights_confusion' || value === 'retaliation_protected_activity_pressure';
}

// Strict reader: anything unexpected is dropped, and only the family survives,
// so staff detail can never reach the member banner.
export function normalizeMemberIssueSignals(payload: unknown): MemberIssueSignal[] {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return [];
  const input = payload as Record<string, unknown>;
  const rawSignals: unknown = input.signals;
  if (input.enabled !== true || !Array.isArray(rawSignals)) return [];
  const list: readonly unknown[] = rawSignals;
  const families = new Set<IssueFamily>();
  for (const raw of list) {
    if (!raw || typeof raw !== 'object') continue;
    const family: unknown = (raw as Record<string, unknown>).family;
    if (isIssueFamily(family)) families.add(family);
  }
  return FAMILY_ORDER.filter((family) => families.has(family)).map((family) => ({ family, threadKey: THREAD_KEYS[family] }));
}

const COPY: Record<IssueFamily, IssueSignalCopy> = {
  contract_rights_confusion: {
    headline: 'Questions about organizing rights are coming up often.',
    reason: 'This may be a good time to review your rights, available guidance, and next steps.',
    whatItIs: 'You may need clearer guidance about your rights, protections, or the workplace process involved in this concern.',
    whyItMatters: 'Reviewing the right explanation and next-step guidance can make it easier to decide what to do next.',
    guidance: [
      { kind: 'rights_explainer', title: 'Organizing rights', description: 'Plain-language explainers for the most common organizing rights and protections.', route: '/feature/rights' },
      { kind: 'faq', title: 'Q&A: active discussions', description: 'See what other workers are asking and how these questions are being answered.', route: '/feature/qa' },
      { kind: 'checklist', title: 'What to do next', description: 'Step-by-step help for writing down what happened and finding qualified help.', route: '/feature/member-support' },
    ],
  },
  retaliation_protected_activity_pressure: {
    headline: 'You may be dealing with protected-activity pressure.',
    reason: 'Several recent signals suggest it may help to review support options and next steps.',
    whatItIs: 'You may be dealing with pressure, discipline concerns, or other treatment connected to a protected workplace concern.',
    whyItMatters: 'Reviewing your rights, documenting what happened, and choosing a safe next step can help you decide what support you need.',
    guidance: [
      { kind: 'rights_explainer', title: 'Organizing rights', description: 'Review core protections around protected activity, discipline, and organizing together.', route: '/feature/rights' },
      { kind: 'report_path', title: 'Report what happened', description: 'Open your issue to write down what happened so the committee can follow up quickly.', route: '/feature/cases' },
      { kind: 'checklist', title: 'Emergency checklist', description: 'If a manager asks about the campaign, write down what happened and talk with an organizer.', route: '/feature/member-support' },
      { kind: 'form', title: 'Helpful forms', description: 'Open common forms that help you capture facts, timelines, and follow-up needs.', route: '/feature/forms' },
    ],
  },
};

// `translate` is the screen's catalogue lookup (useNativeUi().catalogLabel);
// without it the copy is the English source.
export function issueSignalCopy(signal: MemberIssueSignal, translate: (text: string) => string = (text) => text): IssueSignalCopy {
  const copy = COPY[signal.family];
  return {
    headline: translate(copy.headline),
    reason: translate(copy.reason),
    whatItIs: translate(copy.whatItIs),
    whyItMatters: translate(copy.whyItMatters),
    guidance: copy.guidance.map((link) => ({ ...link, title: translate(link.title), description: translate(link.description) })),
  };
}

export type PayFamily = 'same_shift_pay_spread' | 'repeated_wage_practice';
const payFamilies: readonly PayFamily[] = ['repeated_wage_practice', 'same_shift_pay_spread'];

// No detail fields from the response survive, even on the Steward desk.
export function readPayFamilies(payload: unknown, viewer: 'member' | 'staff'): PayFamily[] {
  if (!payload || typeof payload !== 'object') return [];
  const input = payload as Record<string, unknown>;
  const signals: unknown = input.signals;
  if (input.enabled !== true || input.viewer !== viewer || !Array.isArray(signals)) return [];
  const rows: readonly unknown[] = signals;
  return payFamilies.filter((family) => rows.some((row) =>
    row && typeof row === 'object' && 'family' in row && row.family === family));
}

// Native pay wording stays local to keep the web register out of Metro.
// The parity test checks both languages against the website.
export const paySignalCopy = {
  en: {
    same_shift_pay_spread: {
      title: "Different pay for the same shift",
      detail: "Workers received different hourly offers for the same job, shift, workplace and app or agency.",
      draft: "Group issue: different pay for the same shift",
    },
    repeated_wage_practice: {
      title: "Recurring pay differences at one workplace",
      detail: "Workers received different offers for the same job on more than one shift at the same workplace through the same app or agency.",
      draft: "Group issue: recurring pay differences",
    },
    consent: "If you both share this offer with your committee member and add it to pay ranges, it can help flag pay differences. Campaign workers and committee members see only the pattern, without names or rates. Either withdrawal stops it counting.",
    source: "Based on offers workers shared with committee members and added to pay ranges in the last 30 days.",
    start: "Start a group issue",
    intro: "Choose a worker who agrees to represent the group. No names or offers are copied. Review the draft before opening the issue.",
    description: "Review the group’s pay terms and the reasons for the differences. Check the contract, filing deadline and remedy the group wants.",
    unavailable: "Issue intake is unavailable. Reopen the Issue work desk and try again.",
    failed: "Pay patterns could not be loaded.",
    retry: "Try again",
  },
  es: {
    same_shift_pay_spread: {
      title: "Pagos distintos por el mismo turno",
      detail: "Se ofrecieron tarifas por hora distintas para el mismo puesto, turno y centro de trabajo a través de la misma aplicación o agencia.",
      draft: "Asunto colectivo: pagos distintos por el mismo turno",
    },
    repeated_wage_practice: {
      title: "Diferencias de pago repetidas en un centro de trabajo",
      detail: "En varios turnos del mismo centro se ofrecieron tarifas distintas para el mismo puesto a través de la misma aplicación o agencia.",
      draft: "Asunto colectivo: diferencias de pago repetidas",
    },
    consent: "Si compartes esta oferta con tu miembro del comité y la añades a los rangos de pago, puede ayudar a detectar diferencias de pago. Los trabajadores de la campaña y sus miembros del comité solo ven el patrón, sin nombres ni tarifas. Si retiras cualquiera de los dos permisos, la oferta deja de contar.",
    source: "Se basa en ofertas que se compartieron con miembros del comité y se añadieron a los rangos de pago en los últimos 30 días.",
    start: "Iniciar un asunto colectivo",
    intro: "Elige a un trabajador que acepte representar al grupo. No se copian nombres ni ofertas. Revisa el borrador antes de abrir el asunto.",
    description: "Revisar las condiciones de pago del grupo y los motivos de las diferencias. Verificar el contrato, el plazo para presentar el asunto y la solución que busca el grupo.",
    unavailable: "No se puede iniciar el asunto. Vuelve a abrir el Escritorio de asuntos e inténtalo de nuevo.",
    failed: "No se pudieron cargar los patrones de pago.",
    retry: "Volver a intentar",
  },
};
