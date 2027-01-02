// @vitest-environment jsdom
// #15639: a Steward sees the open reports of the members they cover on the
// phone and turns one into a case; a refusal says why and keeps the report.
import { act, createElement as h, type ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import * as standIn from '../testing/reactNativeStandIn';
import { StaffCaseReadError, type StaffCaseWrite, type StewardReport } from '../services/staffCaseIntake';

const wire = vi.hoisted(() => ({
  language: 'en', practice: false, access: true, list: vi.fn(), convert: vi.fn(), push: vi.fn(),
}));
vi.mock('react-native', () => import('../testing/reactNativeStandIn'));
vi.mock('expo-router', () => ({ useRouter: () => ({ push: wire.push }) }));
vi.mock('../components/ui', () => ({
  Body: ({ children }: { children: ReactNode }) => h('p', {}, children),
  Heading: ({ children }: { children: ReactNode }) => h('h2', {}, children),
  Card: ({ children }: { children: ReactNode }) => h('section', {}, children),
  Button: ({ label, accessibilityLabel, onPress, disabled, busy }: { label: string; accessibilityLabel?: string; onPress: () => void; disabled?: boolean; busy?: boolean }) =>
    h('button', { onClick: onPress, disabled: disabled || busy, 'aria-label': accessibilityLabel }, label),
}));
vi.mock('../lib/useNativeUi', async () => {
  const { nativeCatalogLabel } = await import('../lib/nativeUiCopy');
  return { useNativeUi: () => ({ language: wire.language, regionalFormats: null, catalogLabel: (key: string) => nativeCatalogLabel(wire.language as 'en' | 'es', key) }) };
});
vi.mock('../lib/useSessionViewerTimeZone', () => ({ useSessionViewerTimeZone: () => ({
  viewerZone: 'America/Denver', zones: { released: true, organizationTimeZone: 'America/Denver', chapters: [{ chapterId: 'chapter', timeZone: 'America/Denver' }], units: [] },
}) }));
vi.mock('../lib/useAlertAnnouncement', () => ({ useAlertAnnouncement: vi.fn() }));
vi.mock('./useStaffCaseAccess', () => ({ useStaffCaseAccess: () => ({
  practice: wire.practice, access: wire.access ? { key: 'k', practice: wire.practice, capture: () => ({ chapter: 'chapter', current: () => true }) } : null,
}) }));
vi.mock('../services/stewardFormReview', async () => {
  const { formatZoneInstant } = await import('../../../../src/lib/zoneTime.js');
  return { formatFormSubmittedAt: (value: string, language: string, zone: string) => String(formatZoneInstant(value, language, zone)) };
});
vi.mock('../services/beHeard', () => ({ beHeardCategoryLabel: (key: string) => (key === 'safety' ? 'Safety' : 'Worksite issue') }));
vi.mock(import('../services/staffCaseIntake'), async (original) => ({
  ...await original(), listStewardReports: wire.list, convertStewardReport: wire.convert,
}));

const { StewardOpenReports } = await import('./StewardOpenReports');
const { useAlertAnnouncement } = await import('../lib/useAlertAnnouncement');
const { press, render } = standIn;
const REPORTS: StewardReport[] = [
  { id: 'r1', category: 'safety', title: 'Loose cable', status: 'new', createdAt: '2026-12-22T15:30:00Z' },
  { id: 'r2', category: 'workplace_issue', title: 'Late pay', status: 'triaged', createdAt: '2026-12-21T15:30:00Z' },
];
let view: Awaited<ReturnType<typeof render>>;
const text = () => view.container.textContent ?? '';
const button = (name: RegExp) => [...view.container.querySelectorAll('button')].find((item) => name.test(item.getAttribute('aria-label') ?? item.textContent ?? ''));
const tap = async (name: RegExp) => { const target = button(name); if (!target) throw new Error(`no ${name}`); await press(target); };

beforeEach(() => {
  vi.clearAllMocks();
  Object.assign(wire, { language: 'en', practice: false, access: true });
  wire.list.mockResolvedValue({ rows: REPORTS, capped: false });
});
afterEach(async () => { await view.unmount(); });

it.each([
  ['en', 'Open reports from your workers', 'Safety · New · Dec 22, 2026, 8:30 AM MST', 'Convert to issue'],
  ['es', 'Informes abiertos de los trabajadores de tu alcance', 'Seguridad · Nuevo · 22 dic 2026, 8:30 a. m. MST', 'Convertir en asunto'],
])('lists the open reports on the campaign clock (%s)', async (language, title, line, action) => {
  wire.language = language;
  view = await render(h(StewardOpenReports));
  expect(text()).toContain(title);
  expect(text()).toContain(line);
  expect(button(new RegExp(`${action}: Late pay`))).toBeDefined();
});

it('turns a report into an issue once, takes it off the list and offers the issue', async () => {
  let finish: (value: StaffCaseWrite) => void = () => undefined;
  wire.convert.mockImplementation(() => new Promise<StaffCaseWrite>((resolve) => { finish = resolve; }));
  view = await render(h(StewardOpenReports));
  await tap(/Convert to issue: Loose cable/);
  await tap(/Convert to issue: Late pay/);
  expect(wire.convert).toHaveBeenCalledTimes(1);
  expect(wire.convert.mock.calls[0]?.[1]).toBe('r1');
  expect(text()).toContain('Loose cable');
  wire.list.mockResolvedValue({ rows: [REPORTS[1]], capped: false });
  await act(async () => { finish({ kind: 'confirmed', id: 'case-9', number: null, assigned: false }); });
  expect(text()).toContain('Intake converted to an issue');
  expect(text()).not.toContain('Loose cable');
  await tap(/View issue/);
  expect(wire.push).toHaveBeenCalledWith('/issue/case-9');
});

it.each<[string, StaffCaseWrite, string]>([
  ['en', { kind: 'refused', cause: 'changed' }, '“Loose cable”: This report was not converted. Someone may have handled it already'],
  ['en', { kind: 'refused', cause: 'linked' }, 'The source already has a linked record'],
  ['es', { kind: 'unconfirmed' }, 'nunca se abre un segundo asunto'],
  ['es', { kind: 'stale' }, 'nunca se abre un segundo asunto'],
])('says why a report was not converted and keeps it open (%s)', async (language, result, reason) => {
  wire.language = language;
  wire.convert.mockResolvedValue(result);
  view = await render(h(StewardOpenReports));
  await tap(/Loose cable/);
  expect(text()).toContain(reason);
  // The title the member typed is drawn, never said by itself.
  const said = vi.mocked(useAlertAnnouncement).mock.calls.map(([words]) => words ?? '');
  expect(said.some((words) => words.includes(reason.replace('“Loose cable”: ', '')))).toBe(true);
  expect(said.filter((words) => words.includes('Loose cable'))).toEqual([]);
  expect(wire.list).toHaveBeenCalledTimes(2);
  await tap(/Loose cable/);
  expect(wire.convert).toHaveBeenCalledTimes(2);
});

it('shows nothing where the list is not there, for a practice visit, or before the first answer', async () => {
  wire.list.mockRejectedValue(new StaffCaseReadError('unavailable', true));
  view = await render(h(StewardOpenReports));
  expect(wire.list).toHaveBeenCalled();
  expect(text()).toBe('');
  await view.unmount();
  wire.practice = true;
  wire.list.mockClear();
  view = await render(h(StewardOpenReports));
  expect(wire.list).not.toHaveBeenCalled();
  expect(text()).toBe('');
});

it('names a report without a readable title by its type', async () => {
  wire.list.mockResolvedValue({ rows: [{ ...REPORTS[0], title: '' }, REPORTS[1]], capped: false });
  view = await render(h(StewardOpenReports));
  expect(button(/Convert to issue: Safety, /)).toBeDefined();
  expect(text()).toContain('Late pay');
});

it('says when the list failed, and reads it again', async () => {
  wire.list.mockRejectedValueOnce(new StaffCaseReadError('timeout')).mockResolvedValue({ rows: [], capped: false });
  view = await render(h(StewardOpenReports));
  expect(text()).toContain('The request timed out. Try again.');
  await tap(/Refresh/);
  expect(text()).toContain('No open reports from the workers you cover.');
});
