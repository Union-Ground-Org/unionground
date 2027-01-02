import { describe, expect, it } from 'vitest';
import { FEATURE_TITLES } from './featureCatalog';
import { LIVE_STAFF_DESK_LINES, LIVE_STAFF_ROLE_LABELS, MEMBER_FEATURE_GROUPS, STAFF_HAT_FUNCTIONS, withMyCampaignGroup, type LiveStaffRole } from './hatFunctions';
import { staffDeskNumberDestination, staffDeskNumberLabels } from './staffDeskNumbers';
import { MEMBER_SESSIONS_COPY, memberSessionsCopy, memberSessionsFailureMessage } from './memberSessionInventory';
import { supportAccountBody } from './supportContact';
import { readFileSync, readdirSync } from 'node:fs';
import ts from 'typescript';
import { caseOutcomeLabel } from './caseOutcomeCopy';
import { chapterLifecycleCopy } from './chapterLifecycleCopy';
import { chapterMembershipCopy } from './chapterAdministrationCopy';
import { directoryRoleText } from './directoryRoleCopy';
import { nativeConnectionCopy } from './connectionSuggestionsShared';
import { nativeConnectionCopy as nativeSharedConnectionCopy } from './nativeConnectionSuggestionsCopy';
import { leadershipPulse, type LeadershipHat, type LeadershipInput } from './leadershipPulse';
import { englishLabelsSharingSpanish, nativeCatalogLabel, nativeChapterText, nativeFeatureMatches, nativeUiSpanish, nativeUiText, type NativeUiKey } from './nativeUiCopy';
import { GLOBAL_SIGN_OUT_INCOMPLETE_MESSAGE, signOutFailureMessage, type SignOutFailureKind, type SignOutScope } from '../services/signOutFailure';
import { PULSE_WORKLOAD_LABELS, pulseGoalMeasure } from './pulseCatalog';
import { whatMattersCopy } from './whatMattersCopy';
import { welcomeBackStepCopy } from './welcomeBackCopy';
import { nativeHomeAttentionCopy, nativeHomeWelcomeCopy, nativeCaseDeadlineCopy, nativeSafetyCopy } from './nativeHomeCopy';
import { whatMattersNowCatalogue } from '../../../../src/lib/i18n/whatMattersNow.js';
import { welcomeBackCatalogue } from '../../../../src/lib/i18n/welcomeBack.js';
import { caseSignalsCatalogue } from '../../../../src/lib/i18n/caseSignals.js';
import { caseworkUlpCatalogue } from '../../../../src/lib/i18n/caseworkUlp.js';
import { stewardStrings as webStewardEnglish } from '../../../../src/lib/i18n/locales/en/steward.js';
import { stewardStrings as webStewardSpanish } from '../../../../src/lib/i18n/locales/es/steward.js';
import { homeStrings as webHomeEnglish } from '../../../../src/lib/i18n/locales/en/home.js';
import { homeStrings as webHomeSpanish } from '../../../../src/lib/i18n/locales/es/home.js';
import { adminStrings as webAdminEnglish } from '../../../../src/lib/i18n/locales/en/admin.js';
import { adminStrings as webAdminSpanish } from '../../../../src/lib/i18n/locales/es/admin.js';
import { analyticsStrings as webAnalyticsEnglish } from '../../../../src/lib/i18n/locales/en/analytics.js';
import { analyticsStrings as webAnalyticsSpanish } from '../../../../src/lib/i18n/locales/es/analytics.js';
import { connectionSuggestionsCatalogue, connectionCopy as webConnectionCopy } from '../../../../src/lib/i18n/connectionSuggestions.js';

describe('native English and Spanish UI catalogue', () => {

  it('keeps bulk guidance on the named controls without a roster fallback in either language', () => {
    expect(directoryRoleText('en', 'Branch')('batch.stewardHelp')).toContain('one branch at a time');
    for (const language of ['en', 'es'] satisfies Array<'en' | 'es'>) {
      const t = directoryRoleText(language);
      expect(t('batch.stewardHelp')).toContain(language === 'en' ? 'On the website' : 'En el sitio web');
      for (const note of [t('batch.stewardHelp')]) {
        expect(note).not.toMatch(/\{\w+\}|staff roster|lista del personal|Organization roles & access|Roles y acceso de la organización/i);
      }
    }
  });

  // Tooling ledger 1696: the general Hidden, used only for privacy-held
  // figures (Pulse weeks, attendance totals, goal breakdown rows), now reads
  // the website's "Oculto" too (2.11).
  it('keeps desk suppression and general Hidden identical to the website', () => {
    expect(nativeUiText('en')('staffDesk.hidden')).toBe('Hidden');
    expect(nativeUiText('es')('staffDesk.hidden')).toBe('Oculto');
    expect(nativeUiText('en')('Hidden')).toBe('Hidden');
    expect(nativeUiText('es')('Hidden')).toBe('Oculto');
  });

  it('keeps native connection copy in parity with the shared web namespace', () => {
    const keys = Object.keys(connectionSuggestionsCatalogue.en)
      .filter((key) => key.startsWith('connectionSuggestions.'))
      .map((key) => key.slice('connectionSuggestions.'.length));
    const languages: Array<'en' | 'es'> = ['en', 'es'];
    for (const language of languages) {
      const native: (key: string) => string = nativeSharedConnectionCopy(language);
      const web: (key: string) => string = webConnectionCopy(language);
      for (const key of keys) expect(native(key), `${language}:${key}`).toBe(web(key));
    }
  });

  it('keeps bounded native Home copy equal to the existing area locales', () => {
    const pairs: Array<{ native: Record<'en' | 'es', Record<string, string>>; source: Record<'en' | 'es', Record<string, string>> }> = [
      { native: nativeHomeAttentionCopy, source: whatMattersNowCatalogue },
      { native: nativeHomeWelcomeCopy, source: welcomeBackCatalogue },
      { native: nativeCaseDeadlineCopy, source: caseSignalsCatalogue },
      { native: nativeSafetyCopy, source: caseworkUlpCatalogue },
    ];
    const languages: Array<'en' | 'es'> = ['en', 'es'];
    for (const { native, source } of pairs) {
      expect(Object.keys(native.en).sort()).toEqual(Object.keys(native.es).sort());
      for (const language of languages) for (const [key, text] of Object.entries(native[language])) {
        if (native === nativeHomeAttentionCopy && (key === 'whatMatters.reasonNoticeOne' || key === 'whatMatters.reasonNotice')) {
          expect(text, key).toContain(language === 'en' ? 'latest twenty' : 'tus veinte avisos más recientes');
          continue;
        }
        expect(text, key).toBe(source[language][key]);
      }
    }
  });
  it('covers every entry and preserves interpolation fields', () => {
    for (const [english, spanish] of Object.entries(nativeUiSpanish)) {
      expect(spanish.trim(), english).not.toBe('');
      expect(spanish, english).not.toBe(english);
      expect(spanish.match(/\{\w+\}/g)?.sort() ?? [], english).toEqual(english.match(/\{\w+\}/g)?.sort() ?? []);
    }
  });
  // BUG-UG-NATIVE-IOS-TASK-DISCUSSION-HAS-NO-REPLY-FIELD-20261117
  //: the task conversation's reply
  // composer has Spanish for every word it shows or announces.
  it('covers the task conversation reply composer', () => {
    const t = nativeUiText('es');
    const keys: NativeUiKey[] = ['Reply in this task', 'Write a private update about this task…', 'Send message', 'Sending message', 'Reply sent.', 'That message could not be sent. Your draft is still here.'];
    for (const key of keys) {
      expect(t(key), key).not.toBe(key);
    }
  });
  it('uses informal Spanish in both private message send notices', () => {
    const t = nativeUiText('es');
    expect(t('That message could not be sent. Your draft is still here.'))
      .toBe('No se pudo enviar ese mensaje. Tu borrador sigue aquí.');
    expect(t('We could not confirm that your message was sent. Check the conversation before sending again.'))
      .toBe('No pudimos confirmar que se envió tu mensaje. Revisa la conversación antes de volver a enviarlo.');
  });
  it('covers worker navigation and every feature title', () => {
    const labels = [...Object.values(FEATURE_TITLES), ...MEMBER_FEATURE_GROUPS.flatMap((group) => [group.label, ...group.items.map((item) => item.label)])];
    for (const label of labels) expect(nativeCatalogLabel('es', label), label).not.toBe(label);
    expect(nativeCatalogLabel('en', 'Organizing rights')).toBe('Organizing rights');
    expect(nativeCatalogLabel('es', 'Organization-authored title')).toBe('Organization-authored title');
  });

  it('finds a Spanish label shared by two English labels under either, whatever the catalogue order', () => {
    // "Equipo" is the Spanish label of both Team and Equipment.
    expect(nativeUiSpanish.Team).toBe('Equipo');
    expect(nativeUiSpanish.Equipment).toBe('Equipo');
    const item = { ...MEMBER_FEATURE_GROUPS[0]!.items[0]!, label: 'Equipo' };
    expect(nativeFeatureMatches(item, 'team')).toBe(true);
    expect(nativeFeatureMatches(item, 'equipment')).toBe(true);
    expect(nativeFeatureMatches(item, 'equipo')).toBe(true);
  });

  it('looks up the English labels of a Spanish label exactly as a scan of the whole table would, in key order', () => {
    // The lookup replaced a scan of the table for each drawer item on every
    // keystroke; it must return the same labels in the same order.
    const entries = Object.entries(nativeUiSpanish);
    const spanishLabels = [...new Set(entries.map(([, spanish]) => spanish))];
    for (const spanish of spanishLabels) {
      const scanned = entries.filter(([, value]) => value === spanish).map(([english]) => english);
      expect(englishLabelsSharingSpanish(spanish), spanish).toEqual(scanned);
    }
    expect(englishLabelsSharingSpanish('Equipo')).toEqual(entries.filter(([, value]) => value === 'Equipo').map(([english]) => english));
    expect(englishLabelsSharingSpanish('Equipo')).toEqual(expect.arrayContaining(['Team', 'Equipment']));
    expect(englishLabelsSharingSpanish('Civic action')).toEqual([]);
    expect(englishLabelsSharingSpanish('Organization-authored title')).toEqual([]);
  });
  it('keeps navigation identity and permission-filtered catalogues unchanged', () => {
    const original = JSON.stringify({ MEMBER_FEATURE_GROUPS, STAFF_HAT_FUNCTIONS });
    const matches = MEMBER_FEATURE_GROUPS.flatMap((group) => group.items).filter((item) => nativeFeatureMatches(item, 'derechos'));
    // The guide first; the emergency rights checklist is in Member support (#16176).
    expect(matches.map((item) => item.key)).toEqual(['rights', 'member-support']);
    expect(matches.every((item) => nativeFeatureMatches({ ...item, label: nativeCatalogLabel('es', item.label) }, 'rights'))).toBe(true);
    expect(MEMBER_FEATURE_GROUPS.flatMap((group) => group.items).filter((item) => nativeFeatureMatches(item, 'tasks'))).toEqual([]);
    expect(JSON.stringify({ MEMBER_FEATURE_GROUPS, STAFF_HAT_FUNCTIONS })).toBe(original);
    expect(nativeUiText('es')('Reminder from {author} · #{space}', { author: 'Robin', space: 'General' })).toBe('Recordatorio de Robin · #General');
  });
  it('uses existing Spanish home copy and preserves authored content', () => {
    const notice = { kind: 'unread_notice', urgency: 'info', notice: { id: 'n', title: 'Original campaign title' }, unread: 2, action: { kind: 'open_notices' } } satisfies Parameters<typeof whatMattersCopy>[0];
    expect(whatMattersCopy(notice, 'es')).toMatchObject({ reason: 'Tienes 2 avisos sin leer entre tus veinte avisos más recientes', line: 'Original campaign title', action: 'Abrir avisos' });
    expect(whatMattersCopy({ kind: 'caught_up', urgency: 'calm', action: null }, 'es').line).toBe('Nada necesita tu atención en este momento.');
    expect(welcomeBackStepCopy({ kind: 'poll', id: 'p', title: 'Original vote title' }, 'es')).toMatchObject({ label: 'Votar en la encuesta abierta', detail: 'Original vote title' });
  });
  // UX-UG-NATIVE-STAFF-DESKS-POLISH-BATCH-20261111 .
  const roles: LiveStaffRole[] = ['steward', 'coordinator', 'advisor', 'admin', 'vp'];
  it('covers every staff desk row, blurb, desk line, role and desk number', () => {
    const copy = [
      ...Object.values(STAFF_HAT_FUNCTIONS).flat().flatMap((item) => [item.label, ...(item.blurb ? [item.blurb] : [])]),
      ...Object.values(LIVE_STAFF_DESK_LINES), ...Object.values(LIVE_STAFF_ROLE_LABELS),
      ...roles.flatMap((role) => staffDeskNumberLabels(role).flatMap((label) => [label, ...[staffDeskNumberDestination(role, label).name ?? []].flat()])),
    ];
    for (const text of copy) expect(nativeCatalogLabel('es', text), text).not.toBe(text);
  });
  it('keeps shared desk wording and the native plain-language roles label in both languages', () => {
    const web: Record<string, string> = {
      'Open requests': 'steward.kpiOpen', 'Awaiting reply': 'steward.kpiAwaiting', 'Open issues': 'coordinator.kpiOpen', 'Due this week': 'coordinator.kpiDueWeek',
      'In arbitration': 'coordinator.kpiArb', 'Workers covered': 'advisor.kpiMembers',
      'Campaign workers': 'vp.kpiMembers',
      'Upcoming deadlines': 'coordinator.deadlinesTitle', 'Escalation funnel': 'coordinator.funnelTitle', 'Leadership team': 'vp.rosterTitle', 'Participation trend': 'vp.trendTitle',
    };
    const english: Record<string, string> = { ...webStewardEnglish, ...webHomeEnglish, ...webAdminEnglish, ...webAnalyticsEnglish };
    const spanish: Record<string, string> = { ...webStewardSpanish, ...webHomeSpanish, ...webAdminSpanish, ...webAnalyticsSpanish };
    // Native names the messages counted separately from Steward requests
    // (#9336). The Coordinator, Advisor and Admin Home show the website's
    // period figures instead of desk numbers (#14120; their words are pinned
    // to the website's in staffDeskTrends.test.ts).
    const nativeLabels = ['Worker conversations awaiting a reply'];
    for (const role of roles) for (const label of staffDeskNumberLabels(role)) expect([...Object.keys(web), ...nativeLabels], label).toContain(label);
    for (const [label, key] of Object.entries(web)) {
      expect(english[key], key).toBe(label);
      expect(nativeCatalogLabel('es', label), key).toBe(spanish[key]);
    }
  });
  // UX-UG-NATIVE-ACCOUNT-SECURITY-SETTINGS-POLISH-BATCH-20261111 .
  it('covers every Account security message that arrives from a helper', () => {
    const kinds: Array<'transport' | 'service' | 'denied'> = ['transport', 'service', 'denied'];
    // deletionIssueCopy's own messages, read from its source (the component imports react-native).
    const deletion = readFileSync(new URL('../features/NativeAccountDeletion.tsx', import.meta.url), 'utf8');
    const issueBody = deletion.slice(deletion.indexOf('export function deletionIssueCopy'), deletion.indexOf('const styles'));
    const issueCopy = [...issueBody.matchAll(/'((?:[^'\\]|\\.)*)'/g)].map((match) => (match[1] ?? "").replace(/\\'/g, "'")).filter((text) => text.includes(' '));
    expect(issueCopy).toHaveLength(7);
    const copy = [
      ...Object.values(MEMBER_SESSIONS_COPY),
      ...kinds.map((kind) => memberSessionsFailureMessage(kind)),
      ...issueCopy,
      supportAccountBody,
    ];
    for (const text of copy) expect(nativeCatalogLabel('es', text), text).not.toBe(text);
    expect(memberSessionsCopy('en')).toEqual(MEMBER_SESSIONS_COPY);
    expect(memberSessionsFailureMessage('denied', 'es')).toMatch(/^No se pudieron cargar tus sesiones/);
  });
});

const mobile = new URL('../../', import.meta.url);
const read = (path: string) => readFileSync(new URL(path, mobile), 'utf8');
type CopyPair = [string, string];
const replacements: [CopyPair, CopyPair, CopyPair, CopyPair, CopyPair, CopyPair, CopyPair, CopyPair] = [
  ['Optional connections your campaign can set up, each with its status.', 'Conexiones opcionales que tu campaña puede configurar y el estado de cada una.'],
  ['Create meetings and check-in codes.', 'Crea reuniones y códigos de registro.'],
  ['Campaign and organization totals', 'Totales de la campaña y de la organización'],
  ["To remind this channel's staff, type /remind here, a time like tomorrow 9am, then your note.", 'Para recordarle algo al equipo de este canal, escribe “/remind here”, una hora como “tomorrow 9am” y tu nota.'],
  ['The channels you see depend on your current role and campaign.', 'Los canales que ves dependen de tu rol y tu campaña actuales.'],
  ['Assigned roles', 'Roles asignados'],
  ['Campaign agreements', 'Acuerdos entre campañas'],
  ['Integrations', 'Integraciones'],
];

//  / screenshot defect 13: scan actual literals and JSX text, excluding
// comments and tests. Match the reported phrases, not unrelated legal copy or
// RPC identifiers containing words such as aggregates or grants.
const developerTerms = /optional campaign connections and their setup status|separate desk row|campaign and local aggregates|staff tip:|live campaign channels honor|role grants|campaign handshakes|integration controls|controles de integraci[oó]n|consejo para el personal|fila de [aá]rea aparte|roles otorgados|(?<![\w-])handshake(?![\w-])|partners & handshakes|privacy-safe aggregates|aggregate only|integration credentials|solo (?:datos )?agregados (?:seguros|con privacidad)/i;
function interfaceStrings(source: ts.SourceFile): string[] {
  const strings: string[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node) || ts.isJsxText(node)
      || ts.isTemplateHead(node) || ts.isTemplateMiddle(node) || ts.isTemplateTail(node)) strings.push(node.text);
    ts.forEachChild(node, visit);
  };
  visit(source);
  return strings;
}
describe('plain native staff copy (#9336)', () => {
  it('checks Spanish phrases and every interpolated template part without treating identifiers as copy', () => {
    const source = ts.createSourceFile('copy.ts', 'const handshakeOperations = `Controles de integración ${name} Handshake title ${name} Roles otorgados`;', ts.ScriptTarget.Latest, true);
    expect(interfaceStrings(source).filter((text) => developerTerms.test(text))).toEqual(['Controles de integración ', ' Handshake title ', ' Roles otorgados']);
    expect(interfaceStrings(ts.createSourceFile('ids.ts', 'const handshakeOperations = "connection-handshake:id";', ts.ScriptTarget.Latest, true)).some((text) => developerTerms.test(text))).toBe(false);
  });
  it.each(replacements)('provides English and Spanish for %s', (english, spanish) => {
    expect(nativeCatalogLabel('en', english)).toBe(english);
    expect(nativeCatalogLabel('es', english)).toBe(spanish);
  });
  it('uses the new channel hints with translation and keeps the reminder command', () => {
    const channel = read('app/channel/[id].tsx');
    expect(channel).toContain(`t("${replacements[3][0]}")`);
    expect(channel).toContain(`t('${replacements[4][0]}')`);
    expect(channel).toContain('remindHereOn && !closed');
    expect(channel).toMatch(/if\s*\(remindCommand\)\s*\{\s*await remindHere\(remindCommand\b[^;]*\);\s*return;/);
    expect(replacements[3][1]).toContain('“/remind here”');
    expect(replacements[3][1]).toContain('“tomorrow 9am”');
  });
  it('translates the Pulse subtitle instead of leaving it in JSX text', () => {
    expect(read('src/features/LeadershipPulseScreen.tsx')).toContain(`catalogLabel('${replacements[2][0]}')`);
  });
  it('keeps feature identities and destinations while naming agreements and services consistently', () => {
    expect(FEATURE_TITLES.partners).toBe('Campaign agreements');
    expect(FEATURE_TITLES.integrations).toBe('Connected services');
    for (const row of Object.values(STAFF_HAT_FUNCTIONS).flat()) {
      if (row.key === 'partners') expect(row).toMatchObject({ label: FEATURE_TITLES.partners, href: '/feature/partners' });
      if (row.key === 'integrations') expect(row).toMatchObject({ label: FEATURE_TITLES.integrations, href: '/feature/integrations' });
    }
    expect(chapterLifecycleCopy.en.title).toBe(FEATURE_TITLES.partners);
    expect(chapterLifecycleCopy.es.title).toBe(replacements[6][1]);
    expect(read('src/features/mi1/IntegrationControlsScreen.tsx')).toContain("catalogLabel('Integrations')");
  });
  it('uses agreements and privacy-safe totals throughout the same flow in both languages', () => {
    expect(chapterLifecycleCopy.en.startRequest).toBe('Start agreement request');
    expect(chapterLifecycleCopy.en.requestTitleA11y).toBe('Agreement request title');
    expect(chapterLifecycleCopy.en.purposeA11y).toBe('Agreement request purpose');
    expect(nativeConnectionCopy('en')('requestHandshake')).toBe('Request agreement');
    expect(nativeConnectionCopy('es')('requestHandshake')).toBe('Solicitar acuerdo');
    for (const language of ['en', 'es'] satisfies Array<'en' | 'es'>) {
      const expected = language === 'en' ? 'Privacy-safe totals only' : 'Solo totales que protegen la privacidad';
      expect(chapterLifecycleCopy[language].scopes.aggregate_only).toBe(expected);
      expect(nativeConnectionCopy(language)('aggregate_only')).toBe(expected);
    }
  });
  it.each([
    ['Find sister campaigns, request an agreement, and follow your partnerships.', 'Busca conexiones con otras campañas, solicita un acuerdo y sigue tus alianzas.'],
    ['Only organization Admins and the campaign chair set up connected services. This role cannot start a connection.', 'Solo quienes son Administradores/as de la organización y la presidencia configuran los servicios conectados. Este rol no puede iniciar una conexión.'],
    ['Staff with access in this organization now', 'Personal con acceso en esta organización ahora'],
  ])('translates the remaining same-flow copy: %s', (english, spanish) => {
    expect(nativeCatalogLabel('es', english)).toBe(spanish);
  });
});

describe('native member-support campaign terms', () => {
  it('keeps onboarding copy on the separate member-configuration gate seam', () => {
    const screen = read('src/features/MemberSupportScreen.tsx');
    expect(screen).toContain("const chapterTerm = useMemberChapterLabel(tab === 'onboarding');");
    expect(screen).toContain('const catalogLabel = (text: string): string => nativeChapterText(nativeUi.catalogLabel(text), chapterTerm, language);');
    expect(screen).toContain('<Body muted>{catalogLabel(DEFAULT_ONBOARDING_NOTE)}</Body>');
    expect(screen).toContain('<Body>{catalogLabel(description)}</Body>');
    expect(screen).toContain('<Body muted>{catalogLabel(DEFAULT_ONBOARDING_STAFF_NOTE)}</Body>');
  });

  it('uses the saved term without inventing a Spanish plural or article', () => {
    expect(nativeChapterText('Your campaign is ready.', 'unit', 'en')).toBe('Your unit is ready.');
    expect(nativeChapterText('Tu campaña está listo.', 'unidad', 'es')).toBe('Tu unidad está listo.');
  });

  it('uses only the configured forms and never renames the replacement itself', () => {
    expect(nativeChapterText('Campaigns and campaign roles', 'Branch', 'en')).toBe('Campaigns and branch roles');
    expect(nativeChapterText('Campaign and campaigns', undefined, 'en', 'Branches')).toBe('Campaign and branches');
    expect(nativeChapterText('Campaign and campaigns', 'Campaigns', 'en', 'Branches')).toBe('Campaigns and branches');
  });
});

// Tooling ledger 1857: every app-owned Pulse card label, heading, period,
// message, waiting line and goal measure that reaches catalogLabel /
// staffPulseHeading / pulseGoalMeasure must have a Spanish entry.
function collectStringLiterals(node: ts.Node, out: string[]): void {
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
    if (node.text) out.push(node.text);
    return;
  }
  if (ts.isConditionalExpression(node)) {
    collectStringLiterals(node.whenTrue, out);
    collectStringLiterals(node.whenFalse, out);
    return;
  }
  if (ts.isBinaryExpression(node) && (node.operatorToken.kind === ts.SyntaxKind.BarBarToken || node.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken)) {
    collectStringLiterals(node.left, out);
    collectStringLiterals(node.right, out);
  }
}

function stewardPulseCatalogCopy(source: ts.SourceFile): { catalog: string[]; goalMeasures: string[] } {
  const catalog: string[] = [];
  const goalMeasures: string[] = [];
  const cardFields = new Set(['title', 'period', 'countedFrom', 'notCounted', 'privacy', 'message']);
  const visit = (node: ts.Node) => {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.name.text === 'quorumMessage' && node.initializer) {
      collectStringLiterals(node.initializer, catalog);
    }
    if (ts.isPropertyAssignment(node) && ts.isIdentifier(node.name)) {
      const prop = node.name.text;
      if (cardFields.has(prop)) {
        collectStringLiterals(node.initializer, catalog);
      } else if (prop === 'measure') {
        collectStringLiterals(node.initializer, goalMeasures);
      } else if (prop === 'label' && !ts.isCallExpression(node.initializer)) {
        collectStringLiterals(node.initializer, catalog);
      }
    }
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === 'counts') {
      const arg = node.arguments[0];
      if (arg && ts.isArrayLiteralExpression(arg)) {
        for (const pair of arg.elements) {
          if (ts.isArrayLiteralExpression(pair) && pair.elements[0]) {
            collectStringLiterals(pair.elements[0], catalog);
          }
        }
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return { catalog: [...new Set(catalog)], goalMeasures: [...new Set(goalMeasures)] };
}

function chapterCopyLiterals(source: ts.SourceFile): string[] {
  const found: string[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === 'chapterCopy' && node.arguments[0]) {
      collectStringLiterals(node.arguments[0], found);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return [...new Set(found)];
}

describe('Pulse Spanish label completeness (ledger 1857)', () => {
  it('translates every Leadership Pulse card label, heading, period, message, waiting line and goal measure', () => {
    const hats: readonly LeadershipHat[] = ['president', 'vp', 'advisor', 'coordinator', 'admin'];
    const cases = Array.from({ length: 60 }, (_, index) => ({
      status: index < 30 ? 'active' : 'resolved',
      user_id: `fixture-member-${index}`,
      chapter_id: 'chapter-a',
      steward_user_id: null,
    }));
    const populated: LeadershipInput = {
      floors: { privacy: 25, chapterHealth: 25 },
      overview: { error: null, data: { memberCount: 120, newThisYear: 35, turnout: { totalVotes: 40, quorumTarget: 30 } } },
      events: { error: null, data: [{ id: 'e1', title: 'Campaign meeting' }] },
      quorum: { error: null, data: [{ eventId: 'e1', checkedIn: 30, quorum: 25 }] },
      notices: { error: null, data: [{ id: 'n1', title: 'Bargaining update' }] },
      receipts: { error: null, data: [{ id: 'n1', readCount: 30, audienceCount: 60 }] },
      health: { error: null, data: [
        { chapterName: 'Harbor campaign', memberCount: 50, cohortProtected: false, measuredOn: '2026-10-31', score: 72 },
        { chapterName: 'Hidden campaign', memberCount: 10, cohortProtected: true, measuredOn: '2026-10-31', score: 60 },
      ] },
      workload: { error: null, data: {
        enoughData: true,
        submittersBand: '25-49',
        period: '2026-Q3',
        categories: Object.keys(PULSE_WORKLOAD_LABELS).map((key) => ({ key, avg: 4, p90: 12 })),
      } },
      cases: { error: null, data: cases },
      mfa: { error: null, data: { staffTotal: 60, staffEnrolled: 30 } },
      logins: { error: null, data: { openCount: 40, verifiedSubjects: 30 } },
      forms: { error: null, data: { withheld: false, privacyFloor: 25, states: [{ status: 'submitted', count: 30 }] } },
    };
    const edgeInputs: readonly LeadershipInput[] = [
      populated,
      { floors: { privacy: 25, chapterHealth: 25 }, workload: { error: null, data: { locked: true, enoughData: false, categories: [] } } },
      {},
    ];
    const missingCatalog: string[] = [];
    const missingGoals: string[] = [];
    const checkCatalog = (text: string | undefined) => {
      if (!text || /^\d{4}-Q[1-4]$/.test(text)) return;
      if (nativeCatalogLabel('es', text) === text) missingCatalog.push(text);
    };
    for (const input of edgeInputs) {
      for (const hat of hats) {
        const result = leadershipPulse(hat, input, new Date('2026-11-01T12:00:00-05:00'));
        for (const card of result.cards) {
          checkCatalog(card.title);
          checkCatalog(card.period);
          checkCatalog(card.privacy);
          checkCatalog(card.message);
          checkCatalog(card.waiting?.words);
          if (card.id === 'flow' || card.id === 'unassigned' || card.id === 'health') {
            checkCatalog(card.countedFrom);
          }
          if (card.id === 'flow' || card.id === 'unassigned') {
            checkCatalog(card.notCounted);
          }
          for (const row of card.rows) {
            if (card.goals) {
              if (row.measure && pulseGoalMeasure(row.measure, 'es') === row.measure) missingGoals.push(row.measure);
            } else if (card.id !== 'health' && card.id !== 'flow' && card.id !== 'forms') {
              checkCatalog(row.label);
            }
          }
        }
      }
    }
    expect([...new Set(missingCatalog)]).toEqual([]);
    expect([...new Set(missingGoals)]).toEqual([]);
    // Ballot quorum target stays in PULSE_GOAL_MEASURES rather than the generic catalogue (pulseCatalogShared.test.ts).
    expect(pulseGoalMeasure('Vote quorum target', 'es')).toBe('Quórum requerido de la votación');
  });

  it('translates every committee member Pulse, workload, and worker case-outcome label reaching catalogLabel', () => {
    const stewardSource = ts.createSourceFile('stewardPulse.ts', read('src/services/stewardPulse.ts'), ts.ScriptTarget.Latest, true);
    const screenSource = ts.createSourceFile('StewardPulseScreen.tsx', read('src/features/StewardPulseScreen.tsx'), ts.ScriptTarget.Latest, true);
    const { catalog, goalMeasures } = stewardPulseCatalogCopy(stewardSource);
    const screenLiterals = chapterCopyLiterals(screenSource);
    const outcomes = ['upheld', 'settled', 'withdrawn', 'denied', 'other'].map((kind) => caseOutcomeLabel(kind));
    const allCatalog = [...new Set([...catalog, ...screenLiterals, ...Object.values(PULSE_WORKLOAD_LABELS), 'Other workload', ...outcomes])];
    expect(catalog.length).toBeGreaterThanOrEqual(20);
    expect(screenLiterals.length).toBeGreaterThanOrEqual(3);
    const missingCatalog = allCatalog.filter((text) => nativeCatalogLabel('es', text) === text);
    const missingGoals = goalMeasures.filter((measure) => pulseGoalMeasure(measure, 'es') === measure);
    expect(missingCatalog).toEqual([]);
    expect(missingGoals).toEqual([]);
  });
});

// Binding Spanish register standard
// (docs/contracts/standards/spanish-register.md): Union Ground speaks to
// members and staff in tú.
describe('phone Spanish tú register guard', () => {
  // Deferred gate-path string pinned by DuesScreen.errorCopy.test.ts (a gate path
  // under apps/mobile/src/features/DuesScreen*); keep this list shrinking to empty.
  const GATE_DEFERRED_USTED_KEYS = new Set<string>([
    'The preview sets which workers this assessment applies to. No balance changes until you issue it.',
  ]);

  it('keeps nativeUiSpanish free of usted/ustedes outside gate-deferred keys', () => {
    const violations = Object.entries(nativeUiSpanish)
      .filter(([english, spanish]) => !GATE_DEFERRED_USTED_KEYS.has(english) && /\busted(es)?\b/iu.test(spanish))
      .map(([english]) => english);
    expect(violations).toEqual([]);
  });

  it('uses tú across Mentions, task discussions, rights resume, campaign memberships, and sign-out failures', () => {
    expect(nativeCatalogLabel('es', 'You')).toBe('Tú');
    expect(nativeCatalogLabel('es', 'You: {body}')).toBe('Tú: {body}');
    expect(nativeCatalogLabel('es', 'Loading your mentions')).toBe('Cargando tus menciones');
    expect(nativeCatalogLabel('es', 'Checking your campaign channels.')).toBe('Consultando los canales de tu campaña.');
    expect(nativeCatalogLabel('es', 'No calendar app on this phone could take that one-on-one.'))
      .toBe('Ninguna aplicación de calendario de este teléfono pudo añadir la reunión individual.');
    expect(nativeCatalogLabel('es', 'Leadership')).toBe('Liderazgo');
    expect(nativeCatalogLabel('es', 'Units')).toBe('Unidades');

    const signOutEntries = Object.entries(nativeUiSpanish)
      .filter(([english]) => english.startsWith('Sign out everywhere is incomplete') || /^(You are still signed in on this phone\. )?Sign-out is incomplete/u.test(english));
    const signOutMap = new Map<string, string>(signOutEntries);
    const requiredSignOutVariants: string[] = [GLOBAL_SIGN_OUT_INCOMPLETE_MESSAGE];
    for (const scope of ['local', 'global'] as SignOutScope[]) {
      for (const kind of ['transport', 'service', 'local'] as SignOutFailureKind[]) {
        for (const serverSignOutPrepared of [true, false]) {
          requiredSignOutVariants.push(signOutFailureMessage(kind, { serverSignOutPrepared, scope }));
        }
      }
    }
    expect(new Set(requiredSignOutVariants).size).toBe(13);
    expect(signOutEntries.length).toBeGreaterThanOrEqual(requiredSignOutVariants.length);
    for (const variant of requiredSignOutVariants) {
      expect(signOutMap.has(variant), variant).toBe(true);
    }
    for (const [english, spanish] of signOutEntries) {
      expect(spanish, english).not.toMatch(/\b(usted|ustedes|vuelva|avise|use|su|sus)\b/iu);
    }

    const mentionsSource = read('app/mentions.tsx');
    const mentionsEs = mentionsSource.slice(mentionsSource.indexOf('  es: {'), mentionsSource.indexOf('};'));
    expect(mentionsEs).not.toMatch(/\b(usted|ustedes|inicie|su|sus|le)\b/iu);

    const membershipLines = [
      chapterMembershipCopy.es.subtitle,
      chapterMembershipCopy.es.loadingTitle,
      chapterMembershipCopy.es.loadingBody,
      chapterMembershipCopy.es.scopeError,
      chapterMembershipCopy.es.searchError,
      chapterMembershipCopy.es.searchTooShort,
      chapterMembershipCopy.es.staleDirectory,
      chapterMembershipCopy.es.refreshFailed,
      chapterMembershipCopy.es.resultsFor('Ada'),
      chapterMembershipCopy.es.membersTruncated,
      chapterMembershipCopy.es.directoryLimit,
      chapterMembershipCopy.es.chapterScopeBoundary,
      chapterMembershipCopy.es.chaptersEmpty,
      chapterMembershipCopy.es.chooseMemberFirst,
      chapterMembershipCopy.es.membershipGranted('Ada'),
      chapterMembershipCopy.es.membershipRevoked('Ada'),
      chapterMembershipCopy.es.membershipError,
      chapterMembershipCopy.es.membershipUnconfirmed('Ada'),
      chapterMembershipCopy.es.roleUnconfirmed('Ada'),
    ];
    for (const line of membershipLines) {
      expect(line).not.toMatch(/\b(usted|ustedes|escriba|busque|pulse|cargue|elija|confirme|revise)\b/iu);
    }
  });
});

// Replacing record 14689 area 4 and record 14723: a role name keeps its capital
// inside a sentence too, in both languages, and any other value passed as the
// role stays as written.
describe('a role name inside a Spanish sentence', () => {
  const es = nativeUiText('es');
  const en = nativeUiText('en');
  it('keeps the role title, capital included, wherever it sits in the sentence', () => {
    expect(es('Working as {role}', { role: 'Líder de campaña' })).toBe('Trabajando como Líder de campaña');
    expect(es('Opening the {role} view…', { role: 'Comité' })).toBe('Abriendo la vista de Comité…');
    expect(es('Working as {role}', { role: 'Presidencia de campaña' })).toBe('Trabajando como Presidencia de campaña');
    expect(en('Working as {role}', { role: 'Campaign lead' })).toBe('Working as Campaign lead');
  });
  it('leaves any other value passed as the role untouched', () => {
    expect(es('Working as {role}', { role: 'MFA' })).toBe('Trabajando como MFA');
    expect(es('Working as {role}', { role: 'Tesorera Regional' })).toBe('Trabajando como Tesorera Regional');
    expect(es('Working as {role}', { role: 'María' })).toBe('Trabajando como María');
  });
});

// Record #14646 area 3: a desk is an Escritorio in Spanish; the
// Admin and Regional desks no longer say Mesa.
describe('Spanish desk names', () => {
  it('names the Admin and Regional desks Escritorio, like the Advisor and Issue work desks', () => {
    expect(nativeCatalogLabel('es', 'Admin desk')).toBe('Escritorio de administración');
    expect(nativeCatalogLabel('es', 'Regional desk')).toBe('Escritorio regional');
    for (const label of ['Admin desk', 'Regional desk', 'Advisor desk', 'Committee desk']) {
      expect(nativeCatalogLabel('es', label), label).toMatch(/^Escritorio\b/u);
    }
  });

  // #15991: the invitation screens said sección where every other screen says campaña (standards index, 2.3).
  it('calls a campaign a campaña on the Spanish invitation screens', () => {
    const invitations = Object.entries(nativeUiSpanish).filter(([english]) => /invit/iu.test(english) && /\bcampaign\b/iu.test(english));
    expect(invitations.length).toBeGreaterThan(4);
    expect(invitations.filter(([, spanish]) => /\bsecci[oó]n\b/iu.test(spanish)).map(([english]) => english)).toEqual([]);
  });
});

it('asks before declining or closing a campaign request without its title', () => {
  expect([chapterLifecycleCopy.en.confirmAnnouncement('decline'), chapterLifecycleCopy.en.confirmAnnouncement('close')])
    .toEqual(['Decline this request? Confirmation required.', 'Close this agreement? Confirmation required.']);
  expect([chapterLifecycleCopy.es.confirmAnnouncement('decline'), chapterLifecycleCopy.es.confirmAnnouncement('close')])
    .toEqual(['¿Rechazar esta solicitud? Se requiere confirmación.', '¿Cerrar este acuerdo? Se requiere confirmación.']);
});
