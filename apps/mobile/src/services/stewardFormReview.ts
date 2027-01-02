import { recordMemberFileOpening } from '../../../../src/lib/memberFileOpening.js';
import type { StewardFormReviewRow } from './stewardDeskSections';
import type { MobileSessionWriter } from './supabase';
import { nativeUiText, readableRecordKey, type NativeLanguage, type NativeUiText } from '../lib/nativeUiCopy';
import { formatZoneInstant, UNSET_GROUP_TIME_ZONE } from '../../../../src/lib/zoneTime.js';
import { parseDatabaseTimestamp } from '../lib/evidenceTimestamp';
import { formTemplateScopeField, PLATFORM_TEMPLATE_SCOPE } from '../lib/formTemplateScope';
import type { OrganizationRegionalFormats } from '../lib/organizationRegionalFormats';

export type { StewardFormReviewRow } from './stewardDeskSections';

// The same two templates src/lib/memberApi.js seals. A copy here keeps this
// read off the web member API module. Plaintext on either one stays hidden.
// The web template and protected-answer modules load only when a review opens,
// so the desk list tests do not pull the native runtime.
const SEALED_FORM_TEMPLATE_KEYS = new Set(['fmla_self', 'fmla_family']);

type ReviewLabel = { label: string; labelEs?: string };
export type StewardFormAnswerLine = ReviewLabel & {
  key: string;
  value: unknown;
  type?: string;
  options?: (ReviewLabel & { value: unknown })[];
};
export type StewardFormAttachment = { id: string; filename: string; scanCurrent: boolean; confirmed: boolean };
export type StewardFormCosigner = { id: string; name: string };

// What the steward was shown, as approve_form compares it under the form lock
// (#8728, the website's #8707 contract): a sealed form by the stored version
// its opened answers came from, an ordinary one by its answers, plus the
// confirmed attachments and the accepted co-signers shown ([] when none).
export type StewardFormApprovalExpectation =
  | { dataVersion: string | null; attachmentIds: string[]; cosignerIds: string[] }
  | { answers: Record<string, unknown>; attachmentIds: string[]; cosignerIds: string[] };

export type StewardFormReviewDetail = {
  templateLabel: string;
  /** The registry's Spanish name for this template version, when it has one. */
  templateLabelEs?: string;
  /**
   * Ledger 1034: what the registry said about this version. true: a platform
   * built-in; false: an organization's own template; absent or null: unknown,
   * because the read that carries the mark failed.
   */
  templateBuiltIn?: boolean | null;
  templateVersion: number | null;
  submittedAt: string | null;
  lines: StewardFormAnswerLine[];
  answersUnavailable: boolean;
  /** Ledger 1527 (#9300): a scoped form whose exact template row could not be read; its answers are not shown. */
  templateUnavailable: boolean;
  filingUnavailable: boolean;
  filerSigned: boolean;
  /** False only for a template that is not a signed statement; an older server reads as required. */
  signatureRequired: boolean;
  /** #15997: when and how the filer signed; null when the server did not say. The drawn strokes are never sent. */
  filerSignedAt?: string | null;
  filerSignatureKind?: 'drawn' | 'typed' | null;
  filerTypedName?: string | null;
  attachments: StewardFormAttachment[];
  cosigners: StewardFormCosigner[];
  cosignersUnavailable: boolean;
  // Null when part of the review could not be read; approval then stays off.
  expectation: StewardFormApprovalExpectation | null;
};

type TemplateField = {
  key?: string;
  type?: string;
  labelKey?: string;
  options?: { value?: unknown; labelKey?: string }[];
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

type TemplateReader = {
  byKey: (key: string) => { steps?: { fields?: TemplateField[] }[] } | undefined;
  fromRow: (row: unknown, language: NativeLanguage) => { titleKey?: string; steps?: { fields?: TemplateField[] }[] };
  openSealed: (client: unknown, operation: string, args: { formIds: string[] }, origin: string) => Promise<{ data: unknown; error: unknown }>;
  portal: string;
};
let readers: TemplateReader | null = null;

// The pinned static templates carry label keys. Keep their small bilingual
// fallback here so the phone does not bundle the web forms catalogue.
const FORM_LABELS: Record<string, readonly [string, string]> = {
  'forms.f.summary': ['Issue summary', 'Resumen del asunto'],
  'forms.f.articles': ['Article(s) cited', 'Artículo(s) citado(s)'],
  'forms.f.incidentDate': ['Date of incident', 'Fecha del incidente'],
  'forms.f.narrative': ['What happened', 'Qué pasó'],
  'forms.f.remedy': ['Desired remedy', 'Remedio deseado'],
  'forms.f.witnesses': ['Witnesses', 'Testigos'],
  'forms.f.conditionType': ['Leave pattern', 'Tipo de licencia'],
  'forms.f.startDate': ['Start date', 'Fecha de inicio'],
  'forms.f.endDate': ['Expected end date', 'Fecha estimada de fin'],
  'forms.f.provider': ['Health-care provider', 'Proveedor de salud'],
  'forms.f.notes': ['Notes', 'Notas'],
  'forms.f.relationship': ['Relationship', 'Parentesco'],
  'forms.f.leaveNeed': ['Leave you need: for your own serious health condition or to care for a family member, continuous or intermittent (not the condition itself)', 'Licencia que necesitas: por tu propia condición de salud grave o para cuidar a un familiar, continua o intermitente (no la condición en sí)'],
  'forms.f.familyMemberInitials': ['Family member: initials or relationship only', 'Familiar: solo iniciales o parentesco'],
  'forms.f.sharedIssue': ['Shared issue', 'Asunto compartido'],
  'forms.f.affected': ['Affected workers', 'Trabajadores afectados'],
  'forms.f.posting': ['Position / posting', 'Puesto / vacante'],
  'forms.f.appliedDate': ['Date applied', 'Fecha de solicitud'],
  'forms.f.notifiedDate': ['Date notified', 'Fecha de notificación'],
  'forms.f.grounds': ['Grounds for appeal', 'Fundamentos de la apelación'],
  'forms.f.currentSchedule': ['Current schedule', 'Horario actual'],
  'forms.f.requested': ['Requested arrangement', 'Arreglo solicitado'],
  'forms.f.teleworkDays': ['Preferred telework days', 'Días de teletrabajo preferidos'],
  'forms.f.reason': ['Reason', 'Motivo'],
  'forms.f.duration': ['Duration', 'Duración'],
  'forms.f.category': ['Category', 'Categoría'],
  'forms.f.description': ['Description', 'Descripción'],
  'forms.opt.continuous': ['Continuous', 'Continua'],
  'forms.opt.intermittent': ['Intermittent', 'Intermitente'],
  'forms.opt.rel_spouse': ['Spouse', 'Cónyuge'],
  'forms.opt.rel_child': ['Child', 'Hijo/a'],
  'forms.opt.rel_parent': ['Parent', 'Padre/madre'],
  'forms.opt.rel_other': ['Other family', 'Otro familiar'],
  'forms.opt.mon': ['Mon', 'Lun'],
  'forms.opt.tue': ['Tue', 'Mar'],
  'forms.opt.wed': ['Wed', 'Mié'],
  'forms.opt.thu': ['Thu', 'Jue'],
  'forms.opt.fri': ['Fri', 'Vie'],
  'forms.opt.cat_dues': ['Membership', 'Membresía'],
  'forms.opt.cat_benefits': ['Benefits', 'Beneficios'],
  'forms.opt.cat_training': ['Training', 'Capacitación'],
  'forms.opt.cat_other': ['Other', 'Otro'],
};

// Each language resolves on its own: a registry row can pair an English
// literal with a catalogue key, or the reverse, and a key is never shown raw.
function reviewLabel(key: string | undefined, fallback: string, spanish?: string): ReviewLabel {
  const known = key?.startsWith('forms.') ? FORM_LABELS[key] : undefined;
  const label = key?.startsWith('forms.') ? known?.[0] ?? fallback : key || fallback;
  // An unknown Spanish key still falls back to the English key's known Spanish.
  const labelEs = spanish?.startsWith('forms.') ? FORM_LABELS[spanish]?.[1] ?? known?.[1] : spanish || known?.[1];
  return labelEs ? { label, labelEs } : { label };
}

export type RegistryTemplateName = { templateLabel: string; templateLabelEs?: string; templateBuiltIn: boolean };

/**
 * A template version's registry names for the review list, resolved as the
 * opened review resolves them. Ledger 1034: templateBuiltIn comes only from
 * the registry's own provenance (is_platform_seed), never from the title.
 */
export function registryTemplateName(english: string, spanish: string, templateKey: string, platformSeed: boolean): RegistryTemplateName {
  const name = reviewLabel(english, formTemplateLabel(templateKey), spanish || undefined);
  return {
    templateLabel: name.label,
    ...(name.labelEs ? { templateLabelEs: name.labelEs } : {}),
    templateBuiltIn: platformSeed,
  };
}

// Titles match apps/mobile/src/lib/featureCatalog.ts FORM_TEMPLATES. This map
// stays local so the desk service tests do not load the native catalog.
const TEMPLATE_TITLES: Record<string, string> = {
  grievance: 'Workplace issue report',
  fmla_self: 'FMLA · my own health',
  fmla_family: 'FMLA · family care',
  alliance_grievance: 'Group workplace issue',
  non_selection: 'Non-selection appeal',
  alt_work: 'Alternative work arrangement',
  service_request: 'Committee help request',
};

// Ledger 1031: only these built-in titles are app copy; a registry label an
// administrator wrote is not, and never goes through the shared catalogue.
const APP_TEMPLATE_TITLES: ReadonlySet<string> = new Set(Object.values(TEMPLATE_TITLES));
export function isAppTemplateTitle(label: string): boolean {
  return APP_TEMPLATE_TITLES.has(label);
}

export function formTemplateLabel(templateKey: string): string {
  return Object.hasOwn(TEMPLATE_TITLES, templateKey) ? TEMPLATE_TITLES[templateKey]! : readableRecordKey(templateKey) || 'Form';
}

function versionOf(value: unknown): number | null {
  const version = typeof value === 'number' ? value : typeof value === 'string' && value.trim() !== '' ? Number(value) : NaN;
  return Number.isInteger(version) ? version : null;
}

// Drafts never enter the review list. A protected template keeps no answer
// text in the row the list renders; the review read opens it, or refuses it.
export function projectStewardFormRow(row: Record<string, unknown>): StewardFormReviewRow | null {
  const status = String(row.status ?? '');
  if (status !== 'submitted' && status !== 'in_review') return null;
  const id = String(row.id ?? '');
  if (!id) return null;
  const templateKey = String(row.template_key ?? '');
  const answers = isRecord(row.answers) ? row.answers : {};
  const protectedAnswers = SEALED_FORM_TEMPLATE_KEYS.has(templateKey);
  const held = protectedAnswers && answers.sealed === true;
  const answersHidden = protectedAnswers && !held && Object.keys(answers).some((key) => key !== 'seedSequence');
  return {
    id,
    memberName: String(row.member_name || 'Worker'),
    userID: String(row.user_id ?? ''),
    templateKey,
    templateLabel: formTemplateLabel(templateKey),
    templateVersion: versionOf(row.template_version),
    ...formTemplateScopeField(row),
    submittedAt: typeof row.submitted_at === 'string' && row.submitted_at ? row.submitted_at : null,
    status,
    answers: answersHidden ? {} : held ? { sealed: true } : answers,
    protectedAnswers,
    answersHidden,
  };
}

export function formatFormSubmittedAt(value: string | null, language: NativeLanguage = 'en', viewerZone: string = UNSET_GROUP_TIME_ZONE, formats?: OrganizationRegionalFormats | null, formZone?: string | null): string {
  const t = nativeUiText(language);
  const when = formatFormMoment(value, language, viewerZone, formats, formZone);
  return when ? t('Submitted {when}', { when }) : t('Submission time is not recorded.');
}

/** A form's moment on the viewer's clock, and on the form's own when that one differs; null when unreadable. */
export function formatFormMoment(value: string | null, language: NativeLanguage, viewerZone: string, formats?: OrganizationRegionalFormats | null, formZone?: string | null): string | null {
  const instant = parseDatabaseTimestamp(value);
  const stamp: string | null = formatZoneInstant(instant, language, viewerZone, formats ?? null);
  const formStamp: string | null = stamp && formZone && formZone !== viewerZone ? formatZoneInstant(instant, language, formZone, formats ?? null) : null;
  return formStamp && formStamp !== stamp ? `${stamp} · ${formStamp}` : stamp;
}

type TemplateStep = { fields?: TemplateField[] };

function linesFor(answers: Record<string, unknown>, steps: TemplateStep[], stepsEs?: TemplateStep[]): StewardFormAnswerLine[] {
  const fields = steps.flatMap((step) => step.fields ?? []);
  // The same registry parser traverses the same field and option order in both languages.
  const fieldsEs = stepsEs?.flatMap((step) => step.fields ?? []);
  const known = new Set(fields.map((field) => field.key));
  const listed = fields.flatMap((field, index): StewardFormAnswerLine[] => {
    const key = field.key;
    if (!key) return [];
    const fieldEs = fieldsEs?.[index];
    return [{
      key,
      ...reviewLabel(field.labelKey, key.replaceAll('_', ' '), fieldEs?.labelKey),
      value: answers[key],
      type: field.type,
      options: field.options?.map((option, optionIndex) => ({
        value: option.value,
        ...reviewLabel(option.labelKey, String(option.value), fieldEs?.options?.[optionIndex]?.labelKey),
      })),
    }];
  });
  for (const [key, value] of Object.entries(answers)) {
    if (!known.has(key) && key !== 'sealed' && key !== 'seedSequence') {
      listed.push({ key, label: key.replaceAll('_', ' '), value });
    }
  }
  return listed;
}

function templateFromRegistry(
  templateKey: string,
  templateVersion: number | null,
  registry: { data: unknown; error: { message?: string } | null } | null,
  scoped = false,
): { label: string; labelEs?: string; builtIn: boolean | null; steps: TemplateStep[]; stepsEs?: TemplateStep[]; unavailable?: boolean } {
  const reader = readers;
  // Ledger 1527 (#9300): a form that names its template scope never borrows
  // the steps of another template of its key; without its exact row it is
  // marked unavailable and its answers are not shown.
  const fallback = scoped ? undefined : reader?.byKey(templateKey);
  const fallbackSteps = fallback?.steps ?? [];
  const fallbackLabel = formTemplateLabel(templateKey);
  const row: unknown = registry && Array.isArray(registry.data) ? registry.data[0] : null;
  if (!reader || templateVersion === null || !registry || registry.error || !isRecord(row)) {
    return { label: fallbackLabel, builtIn: null, steps: fallbackSteps, ...(scoped ? { unavailable: true } : {}) };
  }
  const template = reader.fromRow(row, 'en');
  const spanish = reader.fromRow(row, 'es');
  // Only the registry's own Spanish name: a missing one falls back to English
  // in fromRow, and that must not stand in for the catalogue's Spanish.
  const spanishName = typeof row.label_es === 'string' && row.label_es.trim() ? row.label_es.trim() : undefined;
  const name = reviewLabel(template.titleKey, fallbackLabel, spanishName);
  return {
    label: name.label,
    ...(name.labelEs ? { labelEs: name.labelEs } : {}),
    builtIn: row.is_platform_seed === true,
    steps: template.steps ?? fallbackSteps,
    stepsEs: spanish.steps,
  };
}

type OpenedAnswers = { answers: Record<string, unknown>; dataVersion: string | null; unavailable: boolean };

async function openedAnswers(row: StewardFormReviewRow, client: unknown): Promise<OpenedAnswers> {
  if (!row.protectedAnswers) return { answers: row.answers, dataVersion: null, unavailable: false };
  // Plaintext left on a sealed template is never shown (#5827).
  if (row.answersHidden || row.answers.sealed !== true) return { answers: {}, dataVersion: null, unavailable: row.answersHidden || row.answers.sealed === true };
  const reader = readers;
  if (!reader) return { answers: {}, dataVersion: null, unavailable: true };
  const result = await reader.openSealed(client, 'get_sealed_forms', { formIds: [row.id] }, reader.portal);
  const opened = Array.isArray(result.data) ? result.data.find((item) => isRecord(item) && item.id === row.id) : null;
  if (result.error || !isRecord(opened) || opened.contentError || !isRecord(opened.answers)) {
    return { answers: {}, dataVersion: null, unavailable: true };
  }
  // The stored version comes from the same read as the answers shown.
  return { answers: opened.answers, dataVersion: typeof opened.dataVersion === 'string' ? opened.dataVersion : null, unavailable: false };
}

function filingFrom(data: unknown): Pick<StewardFormReviewDetail, 'filingUnavailable' | 'filerSigned' | 'signatureRequired' | 'filerSignedAt' | 'filerSignatureKind' | 'filerTypedName' | 'attachments'> {
  if (!isRecord(data)) return { filingUnavailable: true, filerSigned: false, signatureRequired: true, attachments: [] };
  const attachments = Array.isArray(data.attachments) ? data.attachments.filter(isRecord).map((item) => ({
    id: String(item.id ?? ''),
    filename: String(item.filename || 'Attachment'),
    scanCurrent: item.scanCurrent !== false,
    confirmed: typeof item.confirmedAt === 'string' && item.confirmedAt !== '',
  })) : [];
  const filerSigned = data.filerSigned === true;
  return {
    filingUnavailable: false,
    filerSigned,
    signatureRequired: data.signatureRequired !== false,
    ...(filerSigned ? {
      filerSignedAt: typeof data.filerSignedAt === 'string' && data.filerSignedAt ? data.filerSignedAt : null,
      filerSignatureKind: data.filerSignatureKind === 'drawn' || data.filerSignatureKind === 'typed' ? data.filerSignatureKind : null,
      filerTypedName: typeof data.filerTypedName === 'string' && data.filerTypedName ? data.filerTypedName : null,
    } : {}),
    attachments,
  };
}

type BackendClient = NonNullable<ReturnType<typeof import('./supabase').getSupabaseClient>>;

// The accepted co-signers the review shows, as the website desk reads them.
// A failed read is unavailable, never an empty list that would hide one.
async function acceptedCosigners(client: BackendClient, formID: string): Promise<{ cosigners: StewardFormCosigner[]; unavailable: boolean }> {
  const accepted: { data: unknown; error: unknown } = await client.from('member_form_cosigners')
    .select('id,cosigner_user_id').eq('form_id', formID).eq('status', 'accepted');
  if (accepted.error || !Array.isArray(accepted.data)) return { cosigners: [], unavailable: true };
  const rows = accepted.data.filter(isRecord).map((item) => ({ id: String(item.id ?? ''), userID: String(item.cosigner_user_id ?? '') }));
  if (rows.some((item) => !item.id)) return { cosigners: [], unavailable: true };
  const userIDs = [...new Set(rows.map((item) => item.userID).filter(Boolean))];
  const profiles: { data: unknown; error: unknown } = userIDs.length
    ? await client.from('member_profiles').select('id,full_name').in('id', userIDs)
    : { data: [], error: null };
  const names = new Map((Array.isArray(profiles.data) ? profiles.data : []).filter(isRecord)
    .map((item) => [String(item.id ?? ''), typeof item.full_name === 'string' && item.full_name ? item.full_name : 'A worker']));
  return { cosigners: rows.map((item) => ({ id: item.id, name: names.get(item.userID) ?? 'A worker' })), unavailable: false };
}

/**
 * `own`: the reader's own form, which is no access to another member.
 * `writer`: the sign-in that pressed Review; the entry names nobody else, also
 * when another person signs in while the request waits.
 */
export async function loadStewardFormReviewDetail(row: StewardFormReviewRow, own = false, writer?: MobileSessionWriter): Promise<StewardFormReviewDetail> {
  const [{ templateByKey, templateFromDbRow }, { sensitiveContentRpc }, { mobileConfig }, { getSupabaseClient }] = await Promise.all([
    import('../../../../src/lib/formTemplates.js'),
    import('../../../../src/lib/sensitiveContentApi.js'),
    import('../lib/config'),
    import('./supabase'),
  ]);
  const supabase = getSupabaseClient();
  if (!supabase) throw new Error('The secure mobile backend is not configured.');
  // #15959: the member's access history gets its entry before the form is read;
  // without it nothing is read and nothing shown.
  if (!own) {
    await recordMemberFileOpening(writer ? await writer.client() : supabase, 'form', row.id);
    if (writer && !await writer.isCurrent()) throw new Error('The account changed before this form was read.');
  }
  readers = {
    byKey: (key) => templateByKey(key) as { steps?: { fields?: TemplateField[] }[] } | undefined,
    fromRow: (value, language) => templateFromDbRow(value, language) as { titleKey?: string; steps?: { fields?: TemplateField[] }[] },
    openSealed: sensitiveContentRpc,
    portal: mobileConfig.portalBaseUrl,
  };
  // The exact registry row the form was filed under: its scope too, when the
  // form names one (#9300), so another organization's template with the same
  // key and version is never read in its place.
  const pinned = row.templateVersion === null ? null : supabase
    .from('form_template_registry')
    .select('key,version,label_en,label_es,is_platform_seed,field_schema')
    .eq('key', row.templateKey)
    .eq('version', row.templateVersion);
  const scoped = pinned && row.templateScope
    ? (row.templateScope === PLATFORM_TEMPLATE_SCOPE ? pinned.is('organization_id', null) : pinned.eq('organization_id', row.templateScope))
    : pinned;
  const registry = scoped ? scoped.limit(1) : null;
  const [registered, answers, filing, cosigned] = await Promise.all([
    registry,
    openedAnswers(row, supabase),
    supabase.rpc('get_form_filing_status', { p_form_id: row.id }),
    acceptedCosigners(supabase, row.id),
  ]);
  const template = templateFromRegistry(row.templateKey, row.templateVersion, registered, Boolean(row.templateScope));
  // Ledger 1034: when this read could not say what the template is but the
  // queue already verified the same pinned key and version, keep the queue's
  // name and mark; otherwise the derived name with an unknown mark.
  const queueVerified = template.builtIn === null && row.templateVersion !== null && typeof row.templateBuiltIn === 'boolean';
  const reviewName: Pick<StewardFormReviewDetail, 'templateLabel' | 'templateLabelEs' | 'templateBuiltIn'> = queueVerified
    ? { templateLabel: row.templateLabel, ...(row.templateLabelEs ? { templateLabelEs: row.templateLabelEs } : {}), templateBuiltIn: row.templateBuiltIn }
    : { templateLabel: template.label, ...(template.labelEs ? { templateLabelEs: template.labelEs } : {}), templateBuiltIn: template.builtIn };
  const filingState = filing.error ? { filingUnavailable: true, filerSigned: false, signatureRequired: true, attachments: [] } : filingFrom(filing.data);
  const attachmentIds = filingState.attachments.filter((item) => item.confirmed).map((item) => item.id);
  const cosignerIds = cosigned.cosigners.map((item) => item.id);
  const templateUnavailable = template.unavailable === true;
  const shown = !answers.unavailable && !templateUnavailable && !filingState.filingUnavailable && !cosigned.unavailable;
  return {
    ...reviewName,
    templateVersion: row.templateVersion,
    submittedAt: row.submittedAt,
    lines: answers.unavailable || templateUnavailable ? [] : linesFor(answers.answers, template.steps, template.stepsEs),
    answersUnavailable: answers.unavailable,
    templateUnavailable,
    ...filingState,
    cosigners: cosigned.cosigners,
    cosignersUnavailable: cosigned.unavailable,
    expectation: !shown ? null : row.protectedAnswers
      ? { dataVersion: answers.dataVersion, attachmentIds, cosignerIds }
      : { answers: row.answers, attachmentIds, cosignerIds },
  };
}

// #15997: who signed and when, in the website's words, then whether the name was
// typed or the signature drawn. An unread status says so and is never "Not
// signed yet"; a form that needs no signature and has none says neither.
export function stewardFormSignatureLines(detail: StewardFormReviewDetail, memberName: string, when: (value: string | null) => string | null, t: NativeUiText): string[] {
  if (detail.filingUnavailable) return [t('The signature could not be checked right now.')];
  if (!detail.filerSigned) return detail.signatureRequired ? [t('Not signed yet.')] : [];
  // projectStewardFormRow writes 'Member' for a name the server did not give.
  const name = memberName && memberName !== 'Worker' ? memberName : t('a worker whose name is not available');
  const time = when(detail.filerSignedAt ?? null);
  return [
    time ? t('Signed by {name}, {time}.', { name, time }) : t('Signed by {name}. The time of signing is not available.', { name }),
    ...(detail.filerSignatureKind === 'typed' ? [t('Signed by typing a name, not drawn: “{name}” (account name: {account}).', { name: detail.filerTypedName ?? '', account: name })] : []),
    ...(detail.filerSignatureKind === 'drawn' ? [t('The signature is drawn. The official filing copy (PDF) shows it once the form is approved.')] : []),
  ];
}

// Approval stays unavailable until the answers and the filing check can both
// be read. The server still refuses the decision; this is the explanation.
export function stewardFormApprovalBlock(detail: StewardFormReviewDetail, t: NativeUiText = nativeUiText('en')): string | null {
  if (detail.answersUnavailable) return t("This form's answers cannot be opened right now, so it cannot be approved.");
  if (detail.templateUnavailable) return t("This submitted form can't be displayed until its template is available.");
  if (detail.filingUnavailable) return t('Filing attachments are unavailable right now, so this form cannot be approved.');
  if (detail.cosignersUnavailable) return t('The co-signers could not be read right now, so this form cannot be approved.');
  if (detail.signatureRequired && !detail.filerSigned) return t('The worker signature is missing, so this form cannot be approved.');
  const stale = detail.attachments.filter((item) => item.scanCurrent === false);
  if (stale.length > 0) {
    return t('These attachments need a current check before approval: {filenames}.', { filenames: stale.map((item) => item.filename).join(', ') });
  }
  return null;
}
