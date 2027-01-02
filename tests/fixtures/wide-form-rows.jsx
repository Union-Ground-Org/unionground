import { createRoot } from 'react-dom/client';
import { PayToolsView } from '../../src/views/PayToolsView.jsx';
import { StewardCaseIntake } from '../../src/features/caseIntake/StewardCaseIntake.jsx';
import { buildPayActor } from '../../src/lib/mi1PayWiring.js';
import { createMemoryPayCatalog } from '../../src/features/pay/index.js';
import { LanguageProvider } from '../../src/lib/LanguageContext.jsx';
import { OrganizationCurrencyProvider } from '../../src/lib/organizationCurrency.js';
// Layout proof uses the real, already registered translations; it does not test the chunk deadline.
import '../../src/lib/i18n/allLanguages.js';
import '../../src/lib/i18n/features/caseIntakeStrings.js';
import '../../src/sg-tokens.css';
import '../../src/styles.css';
const params = new URLSearchParams(location.search);
const lang = params.get('lang') || 'en';
document.documentElement.lang = lang;
const organizationId = '11111111-1111-4111-8111-111111111111';
const actor = buildPayActor({ userId: 'fixture-user', organizationId, membershipStatus: 'active' });
const catalog = createMemoryPayCatalog([
  { kind: 'grade', organizationId, grade: 'A', title: 'Fixture grade', stepCount: 2 },
  ...[1, 2].map(stepNumber => ({ kind: 'step', organizationId, grade: 'A', stepNumber, effectiveOn: '2026-07-01', hourlyRateCents: 2500 + stepNumber * 100 })),
]);
const payApi = { loadCatalog: async () => ({ ok: true, catalog }) };
// All writes are confined to this fixture's memory; there is no backend client.
window.fixtureWrites = [];
window.fixtureFailNext = true;
const caseApi = {
  caseIntakeScope: { organizationId, chapterId: 'fixture-chapter' },
  listUnassignedCases: async () => ({ state: 'ready', rows: [] }),
  searchCaseMembers: async () => [{ userId: 'fixture-member', fullName: 'Example Person', chapterId: 'fixture-chapter', chapterName: 'Example chapter' }],
  listProcedures: async () => ({
    procedures: [{ organization_id: organizationId, chapter_id: 'fixture-chapter', active: true, name: 'Example procedure',
      steps: [{ position: 0, label: 'First step', deadline_rule: { kind: 'business_days', count: 2, from: 'incident' } }] }],
    holidays: [{ organization_id: organizationId, holiday_date: '2026-12-02', label: 'Chapter holiday' }],
  }),
  searchClauses: async () => ({ clauses: [
    { id: 'example-citation', organizationId, status: 'published', article: '9', section: '2', title: 'Overtime and changes to previously agreed work schedules', keywords: ['premium'] },
  ] }),
  openCaseForMember: async values => {
    if (window.fixtureFailNext) { window.fixtureFailNext = false; throw new Error('Fixture save unavailable'); }
    window.fixtureWrites.push(values);
    return { caseId: 'fixture-case', reference: 'EX-2026-001', assigned: true };
  },
  claimCase: async () => ({}),
};
createRoot(document.getElementById('root')).render(<LanguageProvider lang={lang} regionalFormats={{ weekendDays: [6, 7] }}><OrganizationCurrencyProvider value="USD"><div className="sg-app" data-workspace-theme="union-ground" data-fern-layout="" style={{ minHeight: '100vh', padding: '16px' }}>
  {params.get('surface') === 'case' ? <div className="screen" style={{ display: 'grid', gap: '16px' }}><StewardCaseIntake api={caseApi} timeZone="America/Los_Angeles" /></div> : <PayToolsView actor={actor} api={payApi} />}
</div></OrganizationCurrencyProvider></LanguageProvider>);
