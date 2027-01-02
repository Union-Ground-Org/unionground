import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { createMemoryPayCatalog } from '../src/features/pay/index.js';
import { buildPayActor } from '../src/lib/mi1PayWiring.js';
import { LanguageProvider } from '../src/lib/LanguageContext.jsx';
import { t } from '../src/lib/i18n.js';
import { PayToolsView } from '../src/views/PayToolsView.jsx';

const organizationId = '11111111-1111-4111-8111-111111111111';
const catalog = createMemoryPayCatalog([
  { kind: 'grade', organizationId, grade: 'A', title: 'Fixture grade', stepCount: 1 },
  { kind: 'step', organizationId, grade: 'A', stepNumber: 1, effectiveOn: '2026-07-01', hourlyRateCents: 2500 },
]);

it.each(['advisor', 'admin', 'vp'].flatMap(role => ['en', 'es'].map(lang => [role, lang])))('holds a separate publishing card below the table for %s (%s), page 8 option 5A', async (role, lang) => {
  const actor = buildPayActor({ userId: 'fixture-user', organizationId, membershipStatus: 'active', roles: [role], organizationRoles: [role], selectedHat: role, mfaSatisfied: true });
  render(<LanguageProvider lang={lang}><PayToolsView actor={actor} api={{ loadCatalog: async () => ({ ok: true, catalog }), upsertGrade: vi.fn(), upsertStep: vi.fn() }} /></LanguageProvider>);
  fireEvent.click(screen.getByRole('button', { name: t(lang, 'pay.tablesTab') }));
  const heading = await screen.findByRole('heading', { name: t(lang, 'pay.publisherTitle') });
  const table = await screen.findByRole('table');
  const tableCard = table.closest('.plane-card');
  const publishingCard = heading.closest('.plane-card');
  expect(publishingCard).not.toBe(tableCard);
  expect(publishingCard.parentElement).toBe(tableCard.parentElement);
  expect(tableCard.compareDocumentPosition(publishingCard) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(publishingCard).toContainElement(screen.getByRole('button', { name: t(lang, 'pay.publishGrade') }));
  expect(tableCard.querySelector('form')).toBeNull();
});
