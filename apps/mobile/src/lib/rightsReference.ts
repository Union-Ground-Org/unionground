// #13857: the same reference files the website reads. Load only the section
// opened, never the web rendering or its translation barrels.
import { compareLabels } from './compareText';

export type ReferenceSection = 'agencies' | 'situations' | 'concepts' | 'filing' | 'documents' | 'laws' | 'regulations' | 'excluded';
export type WhereToFileCategory = 'wages' | 'retaliation' | 'discrimination' | 'safety' | 'lawyer_referral';
export type WhereToFileStateSummary = { subdivision: string; name: string };
export type WhereToFileCardData = {
  id: string;
  category: WhereToFileCategory | 'federal';
  categoryLabel: string;
  agencyName: string;
  lines: string[];
  links: { title: string; url: string }[];
  provenance?: unknown;
  /** The court period's own source, when it is not the card's. */
  courtProvenance?: unknown;
  inputs?: unknown[];
  unreviewed: boolean;
  focused?: boolean;
};
export type ReferenceRow = {
  id: string; title: string; text: string[]; provenance?: unknown; inputs?: unknown[];
  sources?: unknown[]; related?: string[]; /** `note` says whom a contact is for; it is shown above its button and spoken with it. */
  links?: { title: string; url: string; note?: string }[];
};
const source = (provenance: { derived_from?: string[]; source?: object }, title?: string) => ({ ...provenance,
  ...(title ? { source: { ...provenance.source, title } } : {}),
  derived_from: provenance.derived_from?.filter((id) => id.startsWith('prov-')) });

// The library's own note beside an agency's words, as on the website: its title, then its text, in Spanish where it has it.
type LibraryNote = { title: string; text: string; title_es?: string; text_es?: string };
function libraryNote(note: LibraryNote | undefined, language: 'en' | 'es'): string[] {
  if (!note) return [];
  return language === 'es' && note.title_es && note.text_es ? [note.title_es, note.text_es] : [note.title, note.text];
}

export const WHERE_TO_FILE_CATEGORIES: readonly WhereToFileCategory[] = [
  'wages',
  'retaliation',
  'discrimination',
  'safety',
  'lawyer_referral',
];

export const WHERE_TO_FILE_LABELS: Record<WhereToFileCategory, { en: string; es: string }> = {
  wages: { en: 'Unpaid wages', es: 'Salarios impagos' },
  retaliation: { en: 'Labor retaliation', es: 'Represalias laborales' },
  discrimination: { en: 'Discrimination and fair employment', es: 'Discriminación y empleo justo' },
  safety: { en: 'Workplace safety', es: 'Seguridad en el trabajo' },
  lawyer_referral: { en: 'State bar lawyer referral', es: 'Referencia de abogados del colegio estatal' },
};

// The website's whereToFile.openFromCase and openFromCard, word for word
// (rightsReference.test.ts holds the two together).
export const WHERE_TO_FILE_OPENERS: Record<'fromCase' | 'fromCard', Record<'en' | 'es', string>> = {
  fromCase: { en: 'See where to file outside your contract', es: 'Ver dónde presentar fuera de tu contrato' },
  fromCard: { en: 'Where to file in your state', es: 'Dónde presentar en tu estado' },
};

// Like the pay and proof cards and the website, for organizations in the United
// States only: every agency, law and deadline in the directory is one there.
export const whereToFileShown = (released: boolean | null, regionalFormats: { country?: string | null } | null | undefined): boolean =>
  released === true && regionalFormats?.country === 'US';

// The website's whereToFile.publicWorkers and leavesOut lines, word for word.
export const WHERE_TO_FILE_PUBLIC_WORKERS: Record<'en' | 'es', string> = {
  en: 'Rules and deadlines can differ for state and local government employees, and for workers under a union contract. Ask the committee which ones apply to you.',
  es: 'Las reglas y los plazos pueden ser distintos para quienes trabajan en el gobierno estatal o local, y para quienes tienen un contrato sindical. Pregunta al comité cuáles se aplican a ti.',
};
/** The website's warning to federal and Postal Service workers before the state filing rules, word for word
 * (rightsLibrary.filingFederal*, #15633). `**` marks the bold words; the link gets its own button under the words. */
export const FILING_FEDERAL_NOTICE: Record<'en' | 'es', { title: string; rule: string; postal: string; other: string; labor: string }> = {
  en: {
    title: 'Federal agency or U.S. Postal Service?',
    rule: 'Do not use a state filing deadline for a claim about that job.',
    postal: '**Postal Service safety retaliation:** File with [federal OSHA](https://www.osha.gov/whistleblower/WBComplaint) right away. You generally have 30 calendar days after you are told of the decision, even if it takes effect later.',
    other: '**Other federal workers:** For safety retaliation, check your own agency’s procedure today.',
    labor: '**Labor relations:** For a covered charge, Postal Service workers use the National Labor Relations Board; other federal workers generally use the Federal Labor Relations Authority. Check today. A state filing or a grievance may not protect that deadline.',
  },
  es: {
    title: '¿Agencia federal o Servicio Postal de Estados Unidos?',
    rule: 'No te bases en un plazo estatal para un reclamo sobre ese empleo.',
    postal: '**Represalias por seguridad laboral en el Servicio Postal:** Presenta la denuncia de inmediato ante la [OSHA federal](https://www.osha.gov/whistleblower/WBComplaintSpanish). Por lo general tienes 30 días calendario desde que te comunican la decisión, aunque entre en vigor más tarde.',
    other: '**Otras personas que trabajan para el gobierno federal:** Si sufres represalias por seguridad laboral, confirma hoy el procedimiento de tu propia agencia.',
    labor: '**Relaciones laborales:** Si tu denuncia está cubierta, el personal del Servicio Postal acude a la Junta Nacional de Relaciones Laborales; el personal de otras agencias federales por lo general acude a la Autoridad Federal de Relaciones Laborales. Confírmalo hoy. No des por hecho que una denuncia estatal o una queja laboral conserva ese plazo.',
  },
};
export const WHERE_TO_FILE_LEAVES_OUT: Record<string, Record<'en' | 'es', string>> = {
  public_employees: { en: 'This law does not cover state or local government employees.', es: 'Esta ley no cubre a empleados del gobierno estatal o local.' },
  public_beyond_minimum_wage: { en: 'For state and local government employees, this law covers only the minimum wage.', es: 'Para empleados del gobierno estatal o local, esta ley solo cubre el salario mínimo.' },
  public_and_small_employers: { en: 'This law covers only private employers with ten or more workers.', es: 'Esta ley solo cubre a empleadores privados con diez o más trabajadores.' },
  written_contract: { en: 'This law does not cover workers under a written union contract, or under a written contract for a set term.', es: 'Esta ley no cubre a quienes trabajan con un contrato sindical escrito, ni con un contrato escrito por un plazo fijo.' },
  direct_public_employees_pay_rules: { en: "Some of this law's rules on when and how wages are paid do not cover people employed directly by the state, a county, a city, a town or another municipal body.", es: 'Algunas reglas de esta ley sobre cuándo y cómo se paga el salario no cubren a quienes tienen como empleador directo al estado, un condado, una ciudad, un pueblo u otro organismo municipal.' },
};

export const WHERE_TO_FILE_LAWSUIT_OWN_DEADLINE: Record<'en' | 'es', string> = {
  en: 'A lawsuit can have its own deadline.', es: 'Una demanda judicial puede tener su propio plazo.',
};

// Shown only for a court named here in both languages.
const COURT_NAMES: Record<string, Record<'en' | 'es', string>> = {
  'superior court': { en: 'superior court', es: 'el tribunal superior' },
  'state court': { en: 'state court', es: 'un tribunal estatal' },
};

const FEDERAL_ROUTE_IDS: readonly string[] = ['us-dol-whd', 'nlrb', 'osha', 'eeoc', 'ftc', 'irs'];

export function whereToFileCategoryForContext(value?: string | null): WhereToFileCategory | null {
  const text = String(value ?? '').toLowerCase();
  if (!text) return null;
  if (/\bequal[\s-]+pay\b/.test(text)) return 'discrimination';
  if (/\b(?:wages?|pay(?:check|roll|ment|ing|day|s)?|unpaid|overtime|deduct(?:ion|ions|ed|ing)?|tips?|tipped|salary|salaries|hours?|misclassif(?:y|ied|ication)|1099)\b/.test(text)) return 'wages';
  if (/\b(?:safety|osha|hazards?|injur(?:y|ies|ed)|ppe|unsafe|violence)\b/.test(text)) return 'safety';
  if (/\b(?:discriminat\w*|harass\w*|accommodat\w*|pregnan\w*|disabilit\w*|civil[\s-]+rights?)\b/.test(text)) return 'discrimination';
  if (/\b(?:retaliat\w*|shut[\s-]*off|deactivat\w*|legal[\s-]+threats?|whistleblow\w*|weingarten|disciplin\w*|terminat\w*|fir(?:e|ed|ing)|ulp|pip|loudermill)\b/.test(text)) return 'retaliation';
  return null;
}

/** A case's type decides the topic; its title only when the type names none. */
export function whereToFileCategoryForCase(type?: string | null, title?: string | null): WhereToFileCategory | null {
  return whereToFileCategoryForContext(type) ?? whereToFileCategoryForContext(title);
}

function telDigits(value: string): string {
  return value.split(/\s*(?:ext\.?|extension|x)\s*\d/i)[0]?.replace(/[^\d+]/g, '') ?? '';
}

// Match the website's demoteMailboxLinks before deriving native link actions:
// captured https mailbox fragments are labels, not destinations. Verified
// mailto contacts and ordinary official-page links remain available.
export function demoteReferenceMailboxLinks(markdown: string): string {
  return markdown.replace(/\[([^\]]*)\]\((https:\/\/[^)\s]*(?:%40|@)[^)\s]*)\)/giu, '$1');
}

// The verified corpus uses positive whole days/months/years only. Spell these
// units directly so Hermes does not need Intl's optional unit-format support;
// parity tests compare every current period with the actual website formatter.
export function referencePeriod(period: { value: number; unit: string } | null | undefined, language: 'en' | 'es'): string {
  if (!period) return language === 'es' ? 'Consulta con la agencia' : 'Check with the agency';
  const units: Record<string, readonly [string, string]> = language === 'es'
    ? { day: ['día', 'días'], month: ['mes', 'meses'], year: ['año', 'años'] }
    : { day: ['day', 'days'], month: ['month', 'months'], year: ['year', 'years'] };
  return `${period.value} ${units[period.unit]?.[period.value === 1 ? 0 : 1] ?? period.unit}`;
}

// The website's rightsLibrary.filingRule labels. A safety row that is not a plain complaint names its `remedy`.
const FILING_RULES: Record<string, { en: string; es: string }> = {
  ulp: { en: 'Unfair labor practice charges', es: 'Cargos por prácticas laborales injustas' },
  safety: { en: 'Safety retaliation complaints: usual filing period', es: 'Denuncias por represalias relacionadas con la seguridad laboral: plazo habitual de presentación' },
  safety_lawsuit: { en: 'Safety retaliation lawsuits: usual filing period', es: 'Demandas por represalias relacionadas con la seguridad laboral: plazo habitual de presentación' },
  safety_appeal: { en: 'Safety retaliation appeals: usual filing period', es: 'Apelaciones por represalias relacionadas con la seguridad laboral: plazo habitual de presentación' },
  safety_grievance_or_appeal: { en: 'Safety retaliation grievances or appeals: usual filing period', es: 'Quejas o apelaciones por represalias relacionadas con la seguridad laboral: plazo habitual de presentación' },
  safety_appeal_or_lawsuit: { en: 'Safety retaliation appeals or lawsuits: usual filing periods', es: 'Apelaciones o demandas por represalias relacionadas con la seguridad laboral: plazos habituales de presentación' },
  safety_agency_private: { en: 'Safety retaliation complaints for private-sector workers: usual filing period', es: 'Denuncias del personal del sector privado por represalias relacionadas con la seguridad laboral: plazo habitual de presentación' },
  wage_agency: { en: 'Unpaid wages: agency complaint', es: 'Salarios impagos: denuncia ante agencia' },
  wage_court: { en: 'Unpaid wages: court claim', es: 'Salarios impagos: demanda judicial' },
  labor_retaliation: { en: 'Labor and wage retaliation', es: 'Represalias laborales y salariales' },
  fair_employment: { en: 'Fair employment and discrimination', es: 'Empleo justo y discriminación' },
};

const filingRuleKey = (rule: { kind: string; remedy?: string }) => rule.remedy ? `${rule.kind}_${rule.remedy}` : rule.kind;

export async function loadRightsReference(section: ReferenceSection, language: 'en' | 'es'): Promise<ReferenceRow[]> {
  if (section === 'laws') {
    const { default: file } = await import('../../../../data/reference/labor-rights/federal-law/index.json');
    return file.acts.map((row) => ({ id: row.id, title: row.name, text: [row.citation], provenance: source(row.provenance), inputs: file.source_records.map((r) => r.provenance) }));
  }
  if (section === 'regulations') {
    const { default: file } = await import('../../../../data/reference/labor-rights/federal-regulations/index.json');
    return file.parts.map((row) => ({ id: row.id, title: row.heading, text: [row.citation], provenance: source(row.provenance), inputs: file.source_records.map((r) => r.provenance) }));
  }
  if (section === 'filing') {
    const { default: file } = await import('../../../../data/reference/labor-rights/filing-jurisdictions.json');
    // Show only human-reviewed rules in the live Rights reference library;
    // unreviewed wage, retaliation and fair-employment windows stay behind the
    // held features.cases.wage_claim_deadlines switch on cases.
    return file.jurisdictions.flatMap((place) => place.rules
      .filter((rule) => rule.provenance?.review?.status === 'reviewed')
      .map((rule, index) => ({
        id: `${place.country}-${place.subdivision ?? 'federal'}-${index}`,
        title: `${place.name}, ${place.country === 'US' ? language === 'es' ? 'Estados Unidos' : 'United States' : place.country} · ${FILING_RULES[filingRuleKey(rule)]?.[language] ?? rule.kind}`,
        text: [
          ...(typeof rule.agency === 'string' && rule.agency ? [rule.agency] : []),
          referencePeriod(rule.period, language),
          rule[language],
        ],
        provenance: source(rule.provenance),
        sources: 'related_sources' in rule && Array.isArray(rule.related_sources) ? rule.related_sources.map((r) => r.provenance) : undefined,
      })));
  }
  if (section === 'documents') {
    const { default: file } = await import('../../../../data/reference/labor-rights/documents.json');
    return file.documents.map((row) => ({ id: row.id, title: row.title,
      text: [...libraryNote('library_note' in row ? row.library_note : undefined, language), row.body_md],
      provenance: source(row.provenance), inputs: file.source_records.map((r) => r.provenance),
      sources: 'library_note' in row && row.library_note ? [row.library_note.provenance] : [],
    }));
  }
  const { default: file } = await import('../../../../data/reference/labor-rights/agencies.json');
  const inputs = file.source_records.map((row) => row.provenance);
  if (section === 'excluded') return file.excluded.map((row) => ({ id: row.id, title: row.name, text: [row.reason] }));
  if (section === 'concepts') return file.concepts.map((row) => ({ id: row.id, title: row.name, text: [language === 'es' && 'summary_es' in row && row.summary_es ? row.summary_es : row.summary, row.applies_to], provenance: source(row.provenance), inputs }));
  // The source line under a card repeats the card's title, so it takes the same language.
  if (section === 'situations') return file.scenarios.map((row) => ({ id: row.id, title: language === 'es' ? row.title_es : row.title,
    text: language === 'es' ? [row.summary_es, row.urgency_text_es] : [row.summary, row.urgency_text],
    provenance: source(row.provenance, language === 'es' ? row.title_es : row.title), inputs,
    related: [row.primary_agency, ...row.also_see].flatMap((id) => typeof id === 'string' ? [id] : []),
    links: [row.primary_agency, ...row.also_see].flatMap((id) => { const agency = file.agencies.find((a) => a.id === id); return agency ? [{ title: agency.name, url: agency.provenance.source.url }] : []; }),
  }));
  const words = await whereToFileWords(language);
  return file.agencies.map((row) => ({ id: row.id, title: row.name,
    text: [words(row.primary_statute), ...row.additional_statutes, ...row.use_for, ...row.contact.map((c) => contactLine(c, language)),
      ...row.deadlines.flatMap((d) => [d.claim, words(d.period_text), d.trigger && words(d.trigger), d.extension, d.statute, ...libraryNote('library_note' in d ? d.library_note : undefined, language), d.quote])]
      .filter((entry): entry is string => typeof entry === 'string' && entry.length > 0),
    provenance: source(row.provenance), inputs, sources: row.deadlines.flatMap((d) => ['library_note' in d && d.library_note ? d.library_note.provenance : null, d.provenance]).filter(Boolean),
    links: row.contact.flatMap((c) => c.field === 'url' ? [{ title: c.label ?? c.value, url: c.value }]
      : c.field === 'phone' ? [{ title: c.value, url: `tel:${telDigits(c.value)}`, ...('label_es' in c && c.label_es ? { note: language === 'es' ? c.label_es : c.label } : {}) }]
        : c.field === 'email' ? [{ title: c.value, url: `mailto:${c.value}` }] : []),
  }));
}

type ContactEntry = { field: string; value: string; label?: string; label_es?: string };
// A label with Spanish says whom the contact is for (#15633), as on the website.
function contactLine(contact: ContactEntry, language: 'en' | 'es'): string {
  const label = (language === 'es' ? contact.label_es : undefined) ?? contact.label ?? contact.field;
  return `${label}${label.endsWith('.') ? '' : ':'} ${contact.value}`;
}
type SourceRecord = { provenance_id?: string; derived_from?: string[]; review?: { status?: string }; source?: { url?: string } };
type AgencyRecord = {
  id: string;
  name: string;
  abbreviation?: string | null;
  primary_statute?: string;
  contact?: ContactEntry[];
  deadlines?: { provenance?: SourceRecord }[];
  provenance: SourceRecord;
};
type FilingWindowRecord = {
  period?: { value: number; unit: string } | null;
  period_text?: string | null;
  trigger?: string | null;
  statute?: string | null;
  verified?: boolean;
};
type CourtActionRecord = {
  period?: { value: number; unit: string } | null;
  period_text?: string | null;
  trigger?: string | null;
  statute?: string | null;
  waives_other_remedies?: boolean;
  court?: string | null;
  verified?: boolean;
  provenance_id?: string;
};
type RouteRecord = {
  agency_id?: string | null;
  federal_agency_id?: string | null;
  secondary_federal_agency_id?: string | null;
  scope?: string;
  how_to_file?: string | null;
  filing_window?: FilingWindowRecord | null;
  court_action?: CourtActionRecord | null;
  lawsuit_own_deadline?: boolean;
  coverage?: { leaves_out: string; statute: string } | null;
  bar_name?: string;
  url?: string | null;
  phone?: string | null;
  verified?: boolean;
  has_statewide_lrs?: boolean;
  provenance?: SourceRecord;
};
type StateRouteEntry = {
  subdivision: string;
  name: string;
  routes: Record<WhereToFileCategory, RouteRecord>;
};

function agencyActionLinks(agency: AgencyRecord | undefined, language: 'en' | 'es', overrideUrl?: string | null): { title: string; url: string }[] {
  const es = language === 'es';
  const contacts = agency?.contact ?? [];
  const website = overrideUrl !== undefined ? overrideUrl : (contacts.find((c) => c.field === 'url' && /^https?:\/\//.test(c.value))?.value ?? null);
  const portal = contacts.find((c) => c.field === 'filingPortal' && /^https?:\/\//.test(c.value))?.value ?? null;
  const phone = contacts.find((c) => c.field === 'phone')?.value ?? null;
  const links: { title: string; url: string }[] = [];
  if (website) links.push({ title: es ? 'Abrir sitio oficial' : 'Open official site', url: website });
  if (portal && portal !== website) links.push({ title: es ? 'Presentar en línea' : 'File online', url: portal });
  if (phone) {
    const digits = telDigits(phone);
    if (digits) links.push({ title: es ? `Llamar al ${phone}` : `Call ${phone}`, url: `tel:${digits}` });
  }
  return links;
}

export async function loadWhereToFileStates(): Promise<WhereToFileStateSummary[]> {
  const { default: file } = await import('../../../../data/reference/labor-rights/agencies.json');
  const entries = (file as { referral_routes?: StateRouteEntry[] }).referral_routes ?? [];
  return entries.map((entry) => ({ subdivision: entry.subdivision, name: entry.name }));
}

export async function loadWhereToFileStateCards(
  subdivision: string,
  language: 'en' | 'es',
  focusCategory?: WhereToFileCategory | null,
): Promise<WhereToFileCardData[]> {
  const { default: file } = await import('../../../../data/reference/labor-rights/agencies.json');
  const doc = file as { agencies: AgencyRecord[]; referral_agencies?: AgencyRecord[]; referral_routes?: StateRouteEntry[]; source_records: { provenance: SourceRecord }[] };
  const byID = new Map<string, AgencyRecord>([...doc.agencies, ...(doc.referral_agencies ?? [])].map((agency) => [agency.id, agency]));
  const inputs = doc.source_records.map((row) => row.provenance);
  // Read as on the website: the file's source records, then an agency's own deadlines.
  const records = [...doc.source_records, ...[...byID.values()].flatMap((agency) => agency.deadlines ?? [])];
  const entry = (doc.referral_routes ?? []).find((row) => row.subdivision.toUpperCase() === subdivision.toUpperCase());
  if (!entry) return [];
  const es = language === 'es';
  const words = await whereToFileWords(language);
  const ordered: WhereToFileCategory[] = focusCategory && WHERE_TO_FILE_CATEGORIES.includes(focusCategory)
    ? [focusCategory, ...WHERE_TO_FILE_CATEGORIES.filter((cat) => cat !== focusCategory)]
    : [...WHERE_TO_FILE_CATEGORIES];
  return ordered.map((category): WhereToFileCardData => {
    const route = entry.routes[category];
    const primary = route.agency_id ? byID.get(route.agency_id) : undefined;
    const federal = route.federal_agency_id ? byID.get(route.federal_agency_id) : undefined;
    const secondary = route.secondary_federal_agency_id ? byID.get(route.secondary_federal_agency_id) : undefined;
    const provenance = route.provenance ?? primary?.provenance ?? federal?.provenance;
    const isBar = category === 'lawyer_referral';
    const barVerified = isBar && route.verified === true;
    const displayAgency = primary ?? federal;
    let courtProvenance: SourceRecord | undefined;
    const lines: string[] = [];
    if (isBar) {
      lines.push(route.has_statewide_lrs
        ? (es ? 'Servicio oficial estatal de referencia de abogados del colegio.' : 'Official state bar lawyer referral service.')
        : (es ? 'Directorio oficial de abogados del colegio estatal (sin línea estatal de referencia).' : 'Official state bar attorney directory (no statewide referral hotline).'));
      lines.push(es ? 'Aquí solo figura el colegio estatal oficial de abogados. Habla con el comité antes de tomar medidas externas.'
        : 'Only the official state bar is listed here. Talk to the committee before taking outside action.');
      if (!barVerified) {
        lines.push(es ? 'Consulta con la agencia' : 'Check with the agency');
      }
    } else {
      if (!primary) {
        lines.push(es
          ? `No figura una agencia estatal para este reclamo en ${entry.name}. Pueden aplicar vías federales o judiciales.`
          : `No state agency is listed for this claim in ${entry.name}. Federal agency or court routes may apply.`);
      }
      if (category === 'safety' && route.scope === 'federal_only') {
        lines.push(es ? `${entry.name} usa la OSHA federal para la seguridad laboral del sector privado.` : `${entry.name} uses federal OSHA for private-sector workplace safety.`);
      } else if (category === 'safety' && route.scope === 'public_only') {
        lines.push(es ? 'Este plan estatal cubre a empleados públicos estatales y locales. Los trabajadores del sector privado presentan ante la OSHA federal.' : 'This state plan covers state and local public employees. Private-sector workers file with federal OSHA.');
      } else if (category === 'discrimination' && route.scope === 'public_only_state_plus_eeoc') {
        lines.push(es ? 'Esta agencia estatal cubre a empleados públicos. Los trabajadores del sector privado presentan ante la EEOC.' : 'This state agency covers public employees. Private-sector workers file with the EEOC.');
      }
      const leavesOut = WHERE_TO_FILE_LEAVES_OUT[route.coverage?.leaves_out ?? '']?.[language];
      if (leavesOut) lines.push(`${leavesOut} (${route.coverage?.statute})`);
      const fw = route.filing_window;
      const windowVerified = fw?.verified === true;
      const periodLabel = windowVerified && fw.period ? referencePeriod(fw.period, language) : null;
      const windowText = windowVerified
        ? [periodLabel, fw.period_text && fw.period_text !== periodLabel ? words(fw.period_text) : null, fw.trigger ? `(${words(fw.trigger)})` : null].filter(Boolean).join(' — ')
        : (es ? 'Consulta con la agencia' : 'Check with the agency');
      lines.push(`${es ? 'Plazo para presentar' : 'Filing window'}: ${windowText}`);
      if (windowVerified && fw?.statute) lines.push(`${es ? 'Ley' : 'Law'}: ${words(fw.statute)}`);
      // A separate court route with its own period (Massachusetts public-employee
      // safety retaliation, M.G.L. c.149 s.185), beside the agency window.
      const court = route.court_action;
      const courtName = COURT_NAMES[court?.court ?? '']?.[language];
      const courtPeriod = court?.verified === true && court.period && courtName ? referencePeriod(court.period, language) : null;
      if (courtPeriod) {
        if (court?.provenance_id && court.provenance_id !== provenance?.provenance_id) {
          courtProvenance = records.find((row) => row.provenance?.provenance_id === court.provenance_id)?.provenance;
        }
        lines.push(`${es ? 'Demanda judicial' : 'Court action'}: ${es ? `${courtPeriod} para demandar ante ${courtName}` : `${courtPeriod} to sue in ${courtName}`}${court?.trigger ? ` (${words(court.trigger)})` : ''}${court?.statute ? ` — ${words(court.statute)}` : ''}`);
        if (court?.waives_other_remedies) {
          lines.push(es
            ? 'Al presentar esta demanda, renuncias a tus otros reclamos por los mismos hechos basados en un contrato, un contrato colectivo (incluida una queja formal o un arbitraje), la ley estatal o el derecho consuetudinario (common law). No renuncias a una denuncia según la ley federal, que tiene su propio plazo. Habla con el comité antes de elegirla.'
            : 'Filing this lawsuit gives up your other claims over the same acts under a contract, a union contract (including a grievance or arbitration), state law or the common law. It does not give up a complaint under federal law, which has its own deadline. Talk to the committee before choosing it.');
        }
      } else if (route.lawsuit_own_deadline === true) {
        lines.push(`${es ? 'Demanda judicial' : 'Court action'}: ${WHERE_TO_FILE_LAWSUIT_OWN_DEADLINE[language]}`);
      }
      if ((windowVerified || courtPeriod) && route.how_to_file) lines.push(`${es ? 'Cómo presentar' : 'How to file'}: ${words(route.how_to_file)}`);
      if (primary && federal && federal.id !== primary.id) {
        const fedNames = [federal.abbreviation ?? federal.name, secondary?.abbreviation ?? secondary?.name].filter(Boolean).join(' · ');
        lines.push(es ? `También hay vía federal: ${fedNames}` : `Federal route also available: ${fedNames}`);
      }
    }
    const agencyName = isBar
      ? (route.bar_name ?? displayAgency?.name ?? entry.name)
      : (displayAgency ? `${displayAgency.name}${displayAgency.abbreviation ? ` (${displayAgency.abbreviation})` : ''}` : entry.name);
    return {
      id: `${entry.subdivision}-${category}`,
      category,
      categoryLabel: WHERE_TO_FILE_LABELS[category][language],
      agencyName,
      lines,
      links: isBar
        ? (barVerified ? agencyActionLinks(displayAgency, language, route.url ?? null) : [])
        : agencyActionLinks(displayAgency, language),
      provenance: (!isBar || barVerified) && provenance ? source(provenance) : undefined,
      courtProvenance: courtProvenance ? source(courtProvenance) : undefined,
      inputs,
      unreviewed: provenance?.review?.status === 'unreviewed',
      focused: focusCategory === category,
    };
  });
}

/**
 * The website's Spanish for a card's own wording, keyed by the exact English
 * (src/features/rightsLibrary/whereToFileSpanish.json). A phrase without
 * Spanish stays in English; the directory test refuses one.
 */
async function whereToFileWords(language: 'en' | 'es'): Promise<(text: string) => string> {
  if (language === 'en') return (text) => text;
  const { default: file } = await import('../../../../src/features/rightsLibrary/whereToFileSpanish.json');
  const phrases: Record<string, string> = file.phrases;
  return (text) => phrases[text] ?? text;
}

export async function loadWhereToFileFederalCards(language: 'en' | 'es'): Promise<WhereToFileCardData[]> {
  const { default: file } = await import('../../../../data/reference/labor-rights/agencies.json');
  const doc = file as { agencies: AgencyRecord[]; referral_agencies?: AgencyRecord[]; source_records: { provenance: unknown }[] };
  const byID = new Map<string, AgencyRecord>([...doc.agencies, ...(doc.referral_agencies ?? [])].map((agency) => [agency.id, agency]));
  const inputs = doc.source_records.map((row) => row.provenance);
  const es = language === 'es';
  const words = await whereToFileWords(language);
  return FEDERAL_ROUTE_IDS.flatMap((id): WhereToFileCardData[] => {
    const agency = byID.get(id);
    if (!agency) return [];
    return [{
      id: `federal-${agency.id}`,
      category: 'federal',
      categoryLabel: es ? 'Agencia federal' : 'Federal agency',
      agencyName: `${agency.name}${agency.abbreviation ? ` (${agency.abbreviation})` : ''}`,
      lines: agency.primary_statute ? [`${es ? 'Ley' : 'Law'}: ${words(agency.primary_statute)}`] : [],
      links: agencyActionLinks(agency, language),
      provenance: source(agency.provenance),
      inputs,
      unreviewed: agency.provenance.review?.status === 'unreviewed',
    }];
  });
}

export function referenceMatches(row: ReferenceRow, query: string): boolean {
  const fold = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase();
  const needle = fold(query.trim());
  return !needle || [row.title, ...row.text].some((s) => fold(s).includes(needle));
}
