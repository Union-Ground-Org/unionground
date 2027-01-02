import { createRoot } from 'react-dom/client';
import { PayToolsView } from '../../src/views/PayToolsView.jsx';
import { buildPayActor } from '../../src/lib/mi1PayWiring.js';
import { createMemoryPayCatalog } from '../../src/features/pay/index.js';
import { LanguageProvider } from '../../src/lib/LanguageContext.jsx';
import { OrganizationCurrencyProvider } from '../../src/lib/organizationCurrency.js';
// Layout proof uses the real, already registered translations; it does not test the chunk deadline.
import '../../src/lib/i18n/allLanguages.js';
import '../../src/sg-tokens.css';
import '../../src/styles.css';
const params = new URLSearchParams(location.search);
const lang = params.get('lang') || 'en';
const role = params.get('role') || 'admin';
const organizationId = '11111111-1111-4111-8111-111111111111';
const actor = buildPayActor({ userId: 'fixture-user', organizationId, membershipStatus: 'active', roles: [role], organizationRoles: [role], selectedHat: role, mfaSatisfied: true });
const catalog = createMemoryPayCatalog([
  { kind: 'grade', organizationId, grade: 'EX-1', title: 'Fixture grade', stepCount: 2 },
  ...[1, 2].map(stepNumber => ({ kind: 'step', organizationId, grade: 'EX-1', stepNumber, effectiveOn: '2026-07-01', hourlyRateCents: 2500 + stepNumber * 100 })),
]);
const api = { loadCatalog: async () => ({ ok: true, catalog }), upsertGrade: async () => ({ ok: true }), upsertStep: async () => ({ ok: true }) };
createRoot(document.getElementById('root')).render(<LanguageProvider lang={lang}><OrganizationCurrencyProvider value="USD"><div className="sg-app" data-workspace-theme="union-ground" data-fern-layout="" style={{ minHeight: '100vh', padding: '16px' }}><PayToolsView actor={actor} api={api} /></div></OrganizationCurrencyProvider></LanguageProvider>);
