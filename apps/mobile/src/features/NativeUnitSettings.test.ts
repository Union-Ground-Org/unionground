import { stubSessionWriter } from '../testing/stubSessionWriter';
vi.mock('../services/supabase', () => ({ getSupabaseClient: () => null, createCapturedSessionRpcClient: () => ({ rpc: mocks.configuration }), captureSessionWriter: () => ({ ...stubSessionWriter(() => null), isCurrent: async () => { if (mocks.proof) { const proof = mocks.proof; mocks.proof = null; await proof; } return true; } }) }));
// @vitest-environment jsdom
import { act, createElement, StrictMode, useState, type ReactNode } from 'react';
import { focusField, keyboardActionDock, lastRevealedBlock, liftLeavesCovered, resetKeyboardReveal, RevealPage } from '../testing/keyboardRevealStandIn';
import { getExposed, press, setPlatform } from '../testing/reactNativeStandIn';
import { nativeUiText } from '../lib/nativeUiCopy';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  // The signed-in session the provider holds ( pull request D: the
  // editors' unsent work waits on the shared draft hook, keyed to it).
  app: { mode: 'authenticated', session: { access_token: 'fixture-token', user: { id: 'actor' } }, organizationID: 'org', chosenStaffRole: 'steward', dashboard: { member: { id: 'actor', chapterID: 'chapter' } } },
  load: vi.fn(), editor: vi.fn(), workload: vi.fn(), unit: vi.fn(), chapter: vi.fn(), orgLoad: vi.fn(), orgSave: vi.fn(),
  configuration: vi.fn(),
  language: { member: 'en' },
  proof: null as Promise<void> | null,
}));
// The provider syncs the draft holder before its children render.
vi.mock('../lib/useNativeGroupClock', () => ({ useNativeGroupClock: () => ({ viewerZone: 'America/New_York', zones: { released: false } }) }));
vi.mock('../state/AppProvider', async () => {
  const { syncResumeDraftContext } = await import('../lib/resumeDraftHolder');
  return { useApp: () => { const app = Object.assign(mocks.app, { memberLanguage: mocks.language.member }); syncResumeDraftContext(app); return app; } };
});
vi.mock('expo-crypto', () => ({ randomUUID: () => 'attempt-key' }));
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => ({}) }));
vi.mock('../lib/announce', () => ({ queueAccessibilityAnnouncement: vi.fn(), useAccessibilityAnnouncementQueue: () => () => undefined }));
vi.mock('../services/unitSettings', () => ({ loadNativeUnitSettings: mocks.load, loadNativeUnitEditor: mocks.editor,
  saveNativeUnitWorkload: mocks.workload, saveNativeUnitOverrides: mocks.unit, saveNativeChapterUnitSettings: mocks.chapter,
  loadNativeOrganizationWorkload: mocks.orgLoad, saveNativeOrganizationWorkload: mocks.orgSave,
  newestOwnWorkloadTime: async () => null, findOwnWorkloadEntry: async () => null }));
vi.mock('react-native', async () => (await import('../testing/keyboardRevealStandIn')).reactNativeWithRevealBlocks);
vi.mock('../components/ScreenKeyboardReveal', async () => (await import('../testing/keyboardRevealStandIn')).screenKeyboardRevealStandIn);
vi.mock('../components/ui', () => ({
  Body: ({ children, accessibilityRole }: { children?: ReactNode; accessibilityRole?: string }) => createElement('p', { role: accessibilityRole }, children),
  Heading: ({ children }: { children?: ReactNode }) => createElement('h2', null, children),
  Card: ({ children }: { children?: ReactNode }) => createElement('section', null, children),
  Button: ({ label, onPress, disabled, disabledReason, busy }: { label: string; onPress: () => void; disabled?: boolean; disabledReason?: string; busy?: boolean }) => createElement('button', { onClick: onPress, disabled: disabled || busy, 'aria-busy': busy, 'data-disabled-reason': disabledReason }, label),
}));
import { NativeUnitSettingsEditor, NativeUnitWorkloadEntry } from './NativeUnitSettings';
import { queueAccessibilityAnnouncement } from '../lib/announce';
import { syncResumeDraftContext } from '../lib/resumeDraftHolder';
import { attachBusinessRpcProvenance } from '../services/businessWriters';
import { refreshMemberConfiguration } from '../services/memberSwitches';

const units = [{ id: 'north', name: 'North' }, { id: 'south', name: 'South' }];
const base = { workload: [{ key: 'cases', label: 'Issues', visible: true }], forms: ['grievance'], templates: [], capabilities: {} };
const context = (unitId: string | null) => ({ actorId: 'actor', chapterId: 'chapter', organizationId: 'org', units, unitId,
  needsChoice: !unitId, canManage: true, effective: unitId ? { ...base, configuration: { actorId: 'actor', chapterId: 'chapter', organizationId: 'org', unitId,
    unitName: unitId, version: 1, settingsRevision: unitId, definition: { title: 'Issues', period: 'week', statuses: ['logged'], fields: [
      { key: 'cases', label: 'Issues', kind: 'category', type: 'number', visible: true, required: false, retired: false, summary: 'sum', unit: '', options: [] },
    ] } } } : null });
const workspace = (unitId: string | null, canSetChapter = false) => ({ actorId: 'actor', chapterId: 'chapter', units, unitId, canSetChapter,
  defaults: base, organizationDefaults: base, chapterOverrides: {}, effective: base, overrides: {}, allowed: { forms: true },
  chapterVersion: 0, unitVersion: 0, formChoices: [{ key: 'grievance', labelEn: 'Issue', labelEs: 'Asunto' }], templateChoices: [], audit: [] });
// The organization's default form (version 0) as get_organization_workload_configuration returns it, trimmed.
const number = (key: string, label: string, kind: 'category' | 'field' = 'category') => ({ key, label, kind, type: 'number', visible: true, required: false, retired: false, summary: kind === 'category' ? 'sum' : 'none', unit: '', options: [] as string[] });
const organizationForm = { organizationId: 'org', version: 0, definition: { title: 'Workplace log', period: 'month', statuses: ['logged'], fields: [
  number('pending', 'workload.cat.pending'), number('todos', 'workload.cat.todos'), number('weeklyAssigned', 'workload.weeklyAssigned', 'field'),
  { key: 'employment', label: 'Employment', kind: 'field', type: 'select', visible: true, required: false, retired: false, summary: 'none', unit: '', options: ['full_time', 'part_time'] },
  { key: 'otWorked', label: 'workload.otWorked', kind: 'field', type: 'boolean', visible: true, required: false, retired: false, summary: 'none', unit: '', options: [] },
  number('otHours', 'workload.otHours', 'field'),
  { key: 'note', label: 'Note', kind: 'field', type: 'text', visible: true, required: false, retired: false, summary: 'none', unit: '', options: [] },
  { ...number('aged_cases', 'workload.cat.aged_cases'), visible: false },
] } };
const held = () => mocks.load.mockResolvedValue({ ...context(null), legacy: true });
// The note is a multiline box (#12809), so a field may be a textarea.
const fieldFor = (label: string) => host.querySelector<HTMLInputElement | HTMLTextAreaElement>(`input[aria-label="${label}"], textarea[aria-label="${label}"]`);
const type = async (label: string, value: string) => {
  const input = fieldFor(label);
  expect(input, label).toBeTruthy();
  const setter = Object.getOwnPropertyDescriptor(input instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype, 'value')?.set;
  await act(async () => { setter?.call(input, value); input!.dispatchEvent(new Event('input', { bubbles: true })); });
};
let root: Root; let host: HTMLDivElement;
const click = async (label: string) => {
  const button = [...host.querySelectorAll('button')].find((node) => node.textContent === label);
  expect(button, label).toBeTruthy(); await act(async () => { button!.click(); });
};
// #12809: a yes-or-no question is a switch named by its own label.
const toggle = async (label: string) => {
  const control = host.querySelector<HTMLElement>(`[role="switch"][aria-label="${label}"]`);
  expect(control, label).toBeTruthy(); await act(async () => { control!.click(); });
};
beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  // No draft carries over from another case: sign out, then the actor's session.
  syncResumeDraftContext({ mode: 'signedOut', session: null, organizationID: null });
  vi.resetAllMocks(); mocks.proof = null; mocks.app.dashboard.member = { id: 'actor', chapterID: 'chapter' }; mocks.app.chosenStaffRole = 'steward'; mocks.language.member = 'en';
  refreshMemberConfiguration();
  mocks.configuration.mockResolvedValue({ data: { organizationId: 'org' }, error: null });
  mocks.orgLoad.mockResolvedValue(organizationForm); mocks.orgSave.mockResolvedValue(undefined);
  mocks.load.mockImplementation(async (unitId: string | null) => context(unitId));
  mocks.editor.mockImplementation(async (_chapter: string, unitId: string | null) => workspace(unitId));
  mocks.workload.mockResolvedValue(undefined); mocks.unit.mockImplementation(async () => workspace('south'));
  host = document.createElement('div'); document.body.append(host); root = createRoot(host);
});
afterEach(() => { act(() => root.unmount()); host.remove(); setPlatform('ios'); resetKeyboardReveal(); });

const unitKeyboardPlatforms: ('ios' | 'android')[] = ['ios', 'android'];
async function pressFromDock(fieldLabel: string, buttonLabel: string) {
  const field = getExposed(host, fieldLabel);
  await focusField(field);
  const block = lastRevealedBlock();
  expect(block.contains(field)).toBe(true);
  expect(block.contains(getExposed(host, buttonLabel))).toBe(true);
  await liftLeavesCovered();
  const button = getExposed(keyboardActionDock(host)!, buttonLabel);
  expect(getExposed(host, buttonLabel)).toBe(button);
  await press(button);
}

describe.each(unitKeyboardPlatforms)('unit actions above the %s keyboard', (platform) => {


  it.each<'en' | 'es'>(['en', 'es'])('saves a workload entry from its dock in %s', async (language) => {
    setPlatform(platform);
    mocks.language.member = language;
    held();
    await act(async () => { root.render(createElement(RevealPage, null, createElement(NativeUnitWorkloadEntry))); });
    const field = language === 'en' ? 'Pending' : 'Pendientes';
    await type(field, '2');
    await pressFromDock(field, nativeUiText(language)('Save workload'));
    expect(mocks.orgSave).toHaveBeenCalledTimes(1);
  });

  it.each<'en' | 'es'>(['en', 'es'])('saves edited campaign workload categories from the dock in %s', async (language) => {
    setPlatform(platform);
    mocks.language.member = language;
    mocks.editor.mockResolvedValue(workspace(null, true));
    mocks.chapter.mockResolvedValue(workspace(null, true));
    await act(async () => { root.render(createElement(RevealPage, null, createElement(NativeUnitSettingsEditor))); });
    await type('Issues category name', 'Issue logs');
    await pressFromDock('Issue logs category name', nativeUiText(language)('Save unit settings'));
    expect(mocks.chapter).toHaveBeenCalledTimes(1);
  });

  it.each<'en' | 'es'>(['en', 'es'])('shows an unconfirmed workload save beside the action in %s', async (language) => {
    setPlatform(platform);
    mocks.language.member = language;
    held();
    mocks.orgSave.mockRejectedValueOnce(new TypeError('Network request failed'));
    await act(async () => { root.render(createElement(RevealPage, null, createElement(NativeUnitWorkloadEntry))); });
    const field = language === 'en' ? 'Pending' : 'Pendientes';
    await type(field, '2');
    const t = nativeUiText(language);
    await pressFromDock(field, t('Save workload'));
    const message = t('We could not confirm this entry was saved. We read your workload log again and it is not there. Save workload again looks once more before it saves.');
    expect(keyboardActionDock(host)?.querySelector('[data-testid="keyboard-action-dock-notice"]')?.textContent).toBe(message);
    expect(host.textContent?.split(message)).toHaveLength(2);
    expect(getExposed(host, field)).toHaveProperty('value', '2');
  });

  it.each<'en' | 'es'>(['en', 'es'])('keeps an unsuccessful unit settings save in the dock in %s', async (language) => {
    setPlatform(platform);
    mocks.language.member = language;
    mocks.editor.mockResolvedValue(workspace(null, true));
    mocks.chapter.mockRejectedValueOnce(new TypeError('Network request failed'));
    await act(async () => { root.render(createElement(RevealPage, null, createElement(NativeUnitSettingsEditor))); });
    const t = nativeUiText(language);
    await type('Issues category name', 'Issue logs');
    await pressFromDock('Issue logs category name', t('Save unit settings'));
    const message = t('Unit settings could not be confirmed. Check your connection and save again. Your changes are still here.');
    expect(keyboardActionDock(host)?.querySelector('[data-testid="keyboard-action-dock-notice"]')?.textContent).toBe(message);
    expect(host.textContent?.split(message)).toHaveLength(2);
    expect(getExposed(host, 'Issue logs category name')).toHaveProperty('value', 'Issue logs');
  });

  // #13635: the apps' fetch is Expo's, which throws a plain Error with the
  // device's words (seen on Dec 9, 2026), not React Native's TypeError. A
  // refused redirect is the server's side and keeps the plain retry line.
  it.each([
    ['fetch failed: java.net.ConnectException: Failed to connect to /10.0.2.2:1', 'Unit settings could not be confirmed. Check your connection and save again. Your changes are still here.'],
    ['fetch failed: UnexpectedException: Could not connect to the server. (at ExpoModulesCore/Promise.swift:56)', 'Unit settings could not be confirmed. Check your connection and save again. Your changes are still here.'],
    ["fetch failed: Redirect is not allowed when redirect mode is 'error'", 'Unit settings could not be confirmed. Your changes are still here. Try saving again.'],
  ])('reads an unsuccessful unit settings save that threw %s', async (words, message) => {
    setPlatform(platform);
    mocks.language.member = 'en';
    mocks.editor.mockResolvedValue(workspace(null, true));
    mocks.chapter.mockRejectedValueOnce(new Error(words));
    await act(async () => { root.render(createElement(RevealPage, null, createElement(NativeUnitSettingsEditor))); });
    await type('Issues category name', 'Issue logs');
    await pressFromDock('Issue logs category name', 'Save unit settings');
    expect(keyboardActionDock(host)?.querySelector('[data-testid="keyboard-action-dock-notice"]')?.textContent).toBe(message);
  });
});

describe('mounted native unit workflows', () => {
  it.each<['en' | 'es', string | null, string]>([
    ['en', null, 'Branch settings'],
    ['es', null, nativeUiText('es')('Campaign settings')],
    ['en', 'Campaign Annex', 'Campaign Annex'],
  ])('labels the unit chooser fallback without changing a stored name (%s, %s)', async (language, unitName, label) => {
    mocks.language.member = language;
    mocks.configuration.mockResolvedValue({ data: { organizationId: 'org', labelOverrides: { 'term.chapter': 'Branch' } }, error: null });
    mocks.load.mockResolvedValue({ ...context(unitName === null ? null : 'north'), units: [], unitName });
    await act(async () => { root.render(createElement(NativeUnitWorkloadEntry)); });
    expect(host.textContent).toContain(label);
    if (language === 'en' && unitName === null) expect(mocks.configuration).toHaveBeenCalledExactlyOnceWith('get_member_organization_configuration');
    else expect(mocks.configuration).not.toHaveBeenCalled();
  });

  it.each([
    ['en', 'Branch settings', 'Units inherit branch settings.', 'Use branch settings for Forms: On', 'Use branch settings for Forms: Off'],
    ['es', nativeUiText('es')('Campaign settings'), nativeUiText('es')('Units inherit campaign settings. Campaign leadership decides what unit committee members may customize.'),
      'Usar la configuración de la campaña para Formularios: Activado', 'Usar la configuración de la campaña para Formularios: Desactivado'],
  ])('uses the English override in settings controls and recent changes without rewriting names (%s)', async (lang, chapterSettings, intro, inherit, changed) => {
    mocks.language.member = lang;
    mocks.configuration.mockResolvedValue({ data: { organizationId: 'org', labelOverrides: { 'term.chapter': 'Branch' } }, error: null });
    const audit = [
      { id: 'chapter-setting', unitName: null, createdAt: '2026-11-24T00:30:45Z' },
      { id: 'unit-setting', unitName: 'Campaign Annex', createdAt: '2026-11-24T00:30:45Z' },
    ];
    mocks.editor.mockImplementation(async (_chapter: string, unitId: string | null) => ({ ...workspace(unitId, true), audit }));
    await act(async () => { root.render(createElement(NativeUnitSettingsEditor)); });
    expect(getExposed(host, chapterSettings)).toBeTruthy();
    expect(host.textContent).toContain(intro);
    expect(host.textContent).toContain(`${chapterSettings} ·`);
    expect(host.textContent).toContain('Campaign Annex ·');
    await click('South');
    await click(inherit);
    expect(getExposed(host, changed)).toBeTruthy();
    if (lang === 'en') expect(mocks.configuration).toHaveBeenCalledExactlyOnceWith('get_member_organization_configuration');
    else expect(mocks.configuration).not.toHaveBeenCalled();
  });

  it.each([
    ['en', 'Nov 23, 2026, 7:30 PM EST', 'Jul 12, 2026, 7:30 PM EDT', 'Settings saved', 'time unavailable'],
    ['es', '23 nov 2026, 7:30 p. m. EST', '12 jul 2026, 7:30 p. m. EDT', 'Configuración guardada', 'hora no disponible'],
  ])('shows one zone label and explains missing timestamps (%s)', async (lang, winter, summer, saved, unavailable) => {
    mocks.language.member = lang;
    const audit = [
      { id: 'winter', unitName: 'North', createdAt: '2026-11-24T00:30:45Z' },
      { id: 'summer', unitName: 'North', createdAt: '2026-07-12T23:30:45Z' },
      { id: 'missing', unitName: 'North', createdAt: null },
    ];
    mocks.editor.mockResolvedValue({ ...workspace(null), audit });
    await act(async () => { root.render(createElement(NativeUnitSettingsEditor)); });
    expect(host.textContent).toContain(`North · ${winter} · ${saved}`);
    expect(host.textContent).toContain(`North · ${summer} · ${saved}`);
    expect(host.textContent).toContain(`North · ${unavailable} · ${saved}`);
  });

  // #9529: officer permissions are named in words, never by their stored key.
  it.each<['en' | 'es', string[]]>([
    ['en', ['Treasurer · Financial records and requests: On', 'Records only · Campaign documents: Off', 'Permission unavailable: On', 'Treasurer · Publish financial reports and notices: On', 'Treasurer · Financial documents: On', 'Treasurer · Worker names for expense attribution: On']],
    ['es', ['Tesorero/a · Registros y solicitudes financieras: Activado', 'Solo registros · Documentos de la campaña: Desactivado', 'Permiso no disponible: Activado', 'Tesorero/a · Publicar informes y avisos financieros: Activado', 'Tesorero/a · Documentos financieros: Activado', 'Tesorero/a · Nombres para atribuir gastos: Activado']],
  ])('names each officer permission in the same words as the website in %s', async (lang, shown) => {
    mocks.language.member = lang;
    const capabilities = { 'treasurer:finance_records': true, 'records:documents': false, 'steward:mystery_power': true, 'treasurer:finance_publish': true, 'treasurer:finance_documents': true, 'treasurer:finance_roster': true };
    mocks.editor.mockImplementation(async (_chapter: string, unitId: string | null) => ({ ...workspace(unitId), allowed: { forms: true, capabilities: true },
      defaults: { ...base, capabilities }, organizationDefaults: { ...base, capabilities }, effective: { ...base, capabilities } }));
    await act(async () => { root.render(createElement(NativeUnitSettingsEditor)); });
    await click('South');
    const labels = [...host.querySelectorAll('button')].map((node) => node.textContent ?? '');
    for (const label of shown) expect(labels).toContain(label);
    expect(host.textContent).not.toMatch(/finance_|Finance_|mystery|Mystery|Records · Documents/);
    const chapterPermission = [...host.querySelectorAll('button')].find((node) => node.textContent === shown[1]);
    expect(chapterPermission?.disabled).toBe(true);
    expect(chapterPermission?.dataset.disabledReason).toBe(lang === 'es'
      ? 'Los cambios de cada unidad solo pueden reducir los permisos de los cargos de la campaña.'
      : "Unit overrides can only reduce the campaign's officer permissions.");
    const inheritedPermission = [...host.querySelectorAll('button')].find((node) => node.textContent === shown[0]);
    expect(inheritedPermission?.disabled).toBe(true);
    expect(inheritedPermission?.dataset.disabledReason).toMatch(lang === 'es' ? /Desactiva «Usar la configuración de la campaña»/ : /Turn off “Use campaign settings”/);
  });

  it('dims officer permission buttons during a save without giving them spinners', async () => {
    const capabilities = { 'treasurer:finance_documents': true };
    mocks.editor.mockImplementation(async (_chapter: string, unitId: string | null) => ({ ...workspace(unitId), allowed: { forms: true, capabilities: true },
      defaults: { ...base, capabilities }, effective: { ...base, capabilities } }));
    let rejectSave!: (error: Error) => void;
    mocks.unit.mockReturnValueOnce(new Promise((_resolve, reject) => { rejectSave = reject; }));
    await act(async () => { root.render(createElement(NativeUnitSettingsEditor)); });
    await click('South');
    await click('Use campaign settings for Officer permissions: On');
    await click('Treasurer · Financial documents: On');
    await click('Save unit settings');
    const permission = [...host.querySelectorAll('button')].find((node) => node.textContent === 'Treasurer · Financial documents: Off');
    expect(permission?.disabled).toBe(true);
    expect(permission?.getAttribute('aria-busy')).not.toBe('true');
    expect(permission?.dataset.disabledReason).toBe('Wait for the current action to finish.');
    await act(async () => { rejectSave(new TypeError('Network request failed')); });
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('Unit settings could not be confirmed.');
    expect(permission?.getAttribute('aria-busy')).not.toBe('true');
  });

  it.each<['en' | 'es', string, string, string]>([
    ['en', 'Save unit settings', 'Reload unit settings', 'Unit settings could not be confirmed. Check your connection and save again. Your changes are still here.'],
    ['es', 'Guardar la configuración de la unidad', 'Volver a cargar la configuración de la unidad', 'No se pudieron confirmar los ajustes de la unidad. Revisa tu conexión y vuelve a guardar. Tus cambios siguen aquí.'],
  ])('keeps the edited unit settings available to retry after connection failure (%s)', async (lang, save, reload, message) => {
    mocks.language.member = lang;
    // A lost connection in either form the apps see: a TypeError, or Expo's
    // plain "fetch failed:" Error (record 15068: the save no longer has a read
    // deadline, so it never ends in ReadDeadlineError).
    mocks.unit.mockRejectedValueOnce(lang === 'en' ? new TypeError('Network request failed') : new Error('fetch failed: java.net.ConnectException: Failed to connect'));
    await act(async () => { root.render(createElement(NativeUnitSettingsEditor)); });
    await click('South');
    await click(lang === 'es' ? 'Usar la configuración de la campaña para Formularios: Activado' : 'Use campaign settings for Forms: On');
    await click(lang === 'es' ? 'Asunto: Visible' : 'Issue: Shown');
    await click(save);
    expect(host.querySelector('[role="alert"]')?.textContent).toBe(message);
    expect([...host.querySelectorAll('button')].some((node) => node.textContent === reload)).toBe(false);
    expect(host.textContent).toContain(lang === 'es' ? 'Asunto: Oculta' : 'Issue: Hidden');
    await click(save);
    expect(mocks.unit).toHaveBeenCalledTimes(2);
    const writer: unknown = expect.objectContaining({ client: expect.any(Function) });
    const original: unknown = expect.objectContaining({ unitId: 'south', unitVersion: 0 });
    expect(mocks.unit).toHaveBeenNthCalledWith(1, writer, original, { forms: [] });
    expect(mocks.unit).toHaveBeenNthCalledWith(2, writer, original, { forms: [] });
    expect(host.querySelector('[role="alert"]')).toBeNull();
  });

  it.each<[string, number]>([['PT409', 409], ['42501', 403]])('keeps the existing Reload action after a confirmed %s refusal', async (code, status) => {
    mocks.unit.mockRejectedValueOnce(attachBusinessRpcProvenance({ code, message: 'Refused', details: null, hint: null }, status));
    await act(async () => { root.render(createElement(NativeUnitSettingsEditor)); });
    await click('South');
    await click('Use campaign settings for Forms: On');
    await click('Issue: Shown');
    await click('Save unit settings');
    expect(host.querySelector('[role="alert"]')?.textContent).toMatch(/Reload before saving again/);
    expect(host.textContent).toContain('Reload unit settings');
    expect(host.textContent).toContain('Issue: Hidden');
  });

  it('keeps a rejected value editable without blaming the connection', async () => {
    mocks.unit.mockRejectedValueOnce(attachBusinessRpcProvenance({ code: '22023', message: 'Invalid settings', details: null, hint: null }, 400));
    await act(async () => { root.render(createElement(NativeUnitSettingsEditor)); });
    await click('South');
    await click('Use campaign settings for Forms: On');
    await click('Issue: Shown');
    await click('Save unit settings');
    expect(host.querySelector('[role="alert"]')?.textContent).toBe('Some unit settings were refused. Review your changes and save again.');
    expect(host.textContent).not.toContain('Reload unit settings');
    expect(host.textContent).toContain('Issue: Hidden');
  });

  it.each<['en' | 'es', string, unknown, string]>([
    ['en', 'Save unit settings', attachBusinessRpcProvenance({ code: 'PT409', message: 'Gateway failure', details: null, hint: null }, 503),
      'Unit settings could not be confirmed. Your changes are still here. Try saving again.'],
    ['es', 'Guardar la configuración de la unidad', new TypeError('Invalid settings response'),
      'No se pudieron confirmar los ajustes de la unidad. Tus cambios siguen aquí. Intenta guardar de nuevo.'],
  ])('uses generic feedback when the connection is not known to have failed (%s)', async (lang, save, failure, message) => {
    mocks.language.member = lang;
    mocks.unit.mockRejectedValueOnce(failure);
    await act(async () => { root.render(createElement(NativeUnitSettingsEditor)); });
    await click('South');
    await click(lang === 'es' ? 'Usar la configuración de la campaña para Formularios: Activado' : 'Use campaign settings for Forms: On');
    await click(lang === 'es' ? 'Asunto: Visible' : 'Issue: Shown');
    await click(save);
    expect(host.querySelector('[role="alert"]')?.textContent).toBe(message);
    expect(host.textContent).toContain(lang === 'es' ? 'Asunto: Oculta' : 'Issue: Hidden');
    await click(save);
    expect(mocks.unit).toHaveBeenCalledTimes(2);
  });

  it('does not announce a settings save when its scope retires during the awaited proof', async () => {
    await act(async () => { root.render(createElement(NativeUnitSettingsEditor)); });
    await click('South');
    let release!: () => void;
    mocks.proof = new Promise<void>((resolve) => { release = resolve; });
    await click('Save unit settings');
    mocks.app.dashboard.member = { id: 'other', chapterID: 'chapter' };
    await act(async () => { root.render(createElement(NativeUnitSettingsEditor)); });
    await act(async () => { release(); });
    expect(queueAccessibilityAnnouncement).not.toHaveBeenCalledWith('Settings saved.');
  });

  it('requires an explicit choice and freezes it while saving, including StrictMode effect replay', async () => {
    let release: (() => void) | undefined;
    mocks.workload.mockImplementation(() => new Promise<void>((resolve) => { release = resolve; }));
    await act(async () => { root.render(createElement(StrictMode, null, createElement(NativeUnitWorkloadEntry))); });
    expect(host.querySelector('input')).toBeNull();
    await click('South'); expect(host.querySelector('input')).not.toBeNull();
    await click('Save workload');
    expect(mocks.workload).toHaveBeenCalledWith(expect.objectContaining({ client: expect.any(Function) }), expect.objectContaining({ unitId: 'south' }), {}, 'logged');
    expect([...host.querySelectorAll('button')].filter((button) => ['North', 'South'].includes(button.textContent ?? '')).every((button) => button.disabled)).toBe(true);
    await act(async () => { release?.(); });
    expect(host.textContent).toContain('Workload saved.');
    expect([...host.querySelectorAll('button')].find((button) => button.textContent === 'North')?.disabled).toBe(false);
  });
  it('keeps the loaded unit when the selected unit is pressed again', async () => {
    await act(async () => { root.render(createElement(NativeUnitWorkloadEntry)); });
    await click('South'); expect(host.querySelector('input')).not.toBeNull();
    const loads = mocks.load.mock.calls.length;
    await click('South');
    expect(host.querySelector('input')).not.toBeNull(); expect(mocks.load.mock.calls.length).toBe(loads);
  });
  it('draws nothing while loading, and nothing about units while the feature is held', async () => {
    let release: ((value: unknown) => void) | undefined;
    mocks.load.mockImplementation(() => new Promise((resolve) => { release = resolve; }));
    mocks.editor.mockRejectedValue(Object.assign(new Error('unit editor required'), { code: '42501' }));
    await act(async () => { root.render(createElement('div', null, createElement(NativeUnitWorkloadEntry), createElement(NativeUnitSettingsEditor))); });
    expect(host.textContent).toBe(''); expect(mocks.orgLoad).not.toHaveBeenCalled();
    await act(async () => { release?.({ ...context(null), legacy: true }); });
    expect(host.textContent).not.toMatch(/unit/i);
    expect(host.textContent).toContain('Workplace log');
  });
  it('does not publish a late previous account reply', async () => {
    let release: ((value: ReturnType<typeof context>) => void) | undefined;
    mocks.load.mockImplementation(() => new Promise((resolve) => { release = resolve; }));
    await act(async () => { root.render(createElement(NativeUnitWorkloadEntry)); });
    const old = release;
    mocks.app.dashboard.member = { id: 'other', chapterID: 'other-chapter' };
    await act(async () => { root.render(createElement(NativeUnitWorkloadEntry)); });
    await act(async () => { old?.(context('south')); });
    expect(host.querySelector('input')).toBeNull(); expect(mocks.workload).not.toHaveBeenCalled();
  });
  it('lets a unit committee member change only delegated choices for the explicit unit', async () => {
    await act(async () => { root.render(createElement(NativeUnitSettingsEditor)); });
    expect(host.textContent).not.toContain('Allow unit committee members');
    expect(host.textContent).not.toContain('Save unit settings');
    await click('South');
    await click('Use campaign settings for Forms: On'); await click('Issue: Shown'); await click('Save unit settings');
    expect(mocks.unit).toHaveBeenCalledWith(expect.objectContaining({ client: expect.any(Function) }), expect.objectContaining({ unitId: 'south' }), { forms: [] });
    expect(mocks.chapter).not.toHaveBeenCalled();
    expect([...host.querySelectorAll('button')].find((button) => button.textContent === 'Use campaign settings for Workload categories: On')?.disabled).toBe(true);
  });
  it('shows Spanish labels for unit setting controls', async () => {
    mocks.language.member = 'es';
    await act(async () => { root.render(createElement(NativeUnitSettingsEditor)); });
    await click('South');
    expect(host.textContent).toContain('Usar la configuración de la campaña para Formularios: Activado');
    expect(host.textContent).toContain('Asunto: Visible');
  });
  // The optional Spanish form/template name must fall back to that choice's
  // English name, so distinct custom choices never collapse to a group title.
  const platforms: ('ios' | 'android')[] = ['ios', 'android'];
  const scopes: ('chapter' | 'unit')[] = ['chapter', 'unit'];
  const languages: ('en' | 'es')[] = ['en', 'es'];
  for (const platform of platforms) {
    for (const scope of scopes) {
      it.each(['', '   ', null, undefined])(`${platform} ${scope}: retains custom English names with missing Spanish (%s)`, async (labelEs) => {
        setPlatform(platform); mocks.language.member = 'es';
        if (scope === 'chapter') mocks.app.chosenStaffRole = 'admin';
        mocks.editor.mockImplementation(async (_chapter: string, unitId: string | null) => {
          const defaults = { ...base, forms: ['custom-form'], templates: ['custom-task'] };
          return { ...workspace(unitId, scope === 'chapter'), defaults, organizationDefaults: defaults, effective: defaults,
            allowed: { forms: true, templates: true },
            formChoices: [{ key: 'custom-form', labelEn: 'Support request', labelEs }],
            templateChoices: [{ key: 'custom-task', labelEn: 'Safety follow-up', labelEs }] };
        });
        await act(async () => { root.render(createElement(NativeUnitSettingsEditor)); });
        if (scope === 'unit') await click('South');
        const buttons = [...host.querySelectorAll('button')].map((button) => button.textContent);
        expect(buttons).toContain('Support request: Visible');
        expect(buttons).toContain('Safety follow-up: Visible');
        expect(buttons).not.toContain('Formularios: Visible');
        expect(buttons).not.toContain('Plantillas de tareas: Visible');
      });
    }
    it.each(languages)(`${platform}: keeps an authored Spanish name and the English reader's original (%s)`, async (language) => {
      setPlatform(platform); mocks.language.member = language;
      mocks.editor.mockImplementation(async (_chapter: string, unitId: string | null) => ({ ...workspace(unitId),
        formChoices: [{ key: 'grievance', labelEn: 'Support request', labelEs: 'Solicitud de apoyo' }] }));
      await act(async () => { root.render(createElement(NativeUnitSettingsEditor)); });
      await click('South');
      const buttons = [...host.querySelectorAll('button')].map((button) => button.textContent);
      expect(buttons).toContain(language === 'es' ? 'Solicitud de apoyo: Visible' : 'Support request: Shown');
    });
    it.each(languages)(`${platform}: keeps the group fallback when no choice exists (%s)`, async (language) => {
      setPlatform(platform); mocks.language.member = language;
      mocks.editor.mockImplementation(async (_chapter: string, unitId: string | null) => ({ ...workspace(unitId), formChoices: [] }));
      await act(async () => { root.render(createElement(NativeUnitSettingsEditor)); });
      await click('South');
      const buttons = [...host.querySelectorAll('button')].map((button) => button.textContent);
      expect(buttons).toContain(language === 'es' ? 'Formularios: Visible' : 'Forms: Shown');
    });
  }
  it('loads a target campaign for an organization Admin without substituting the home campaign', async () => {
    mocks.app.chosenStaffRole = 'admin'; mocks.editor.mockResolvedValue({ ...workspace(null, true), chapterId: 'target' });
    await act(async () => { root.render(createElement(NativeUnitSettingsEditor, { chapterId: 'target' })); });
    expect(mocks.editor).toHaveBeenCalledWith('target', null);
    expect(host.textContent).toContain('Allow unit committee members');
  });
});

describe('workload entry while units are held (BUG-UG-NATIVE-IOS-WORKLOAD-LOG-HAS-NO-ENTRY-20261117)', () => {
  it('records this week on the organization form through the website write and asks the history to refresh', async () => {
    held(); const onSaved = vi.fn();
    await act(async () => { root.render(createElement(NativeUnitWorkloadEntry, { onSaved })); });
    expect(mocks.orgLoad).toHaveBeenCalledTimes(1);
    expect(host.querySelector('input[aria-label="Aged issues"]')).toBeNull();
    await type('Pending', '4'); await type('To-dos', '2'); await type('New issues this week', '3'); await click('Full-time');
    await click('Save workload');
    expect(mocks.orgSave).toHaveBeenCalledWith(expect.objectContaining({ client: expect.any(Function) }), organizationForm, { pending: 4, todos: 2, weeklyAssigned: 3, employment: 'full_time', otWorked: false, otHours: 0 }, 'logged');
    expect(mocks.workload).not.toHaveBeenCalled();
    expect(host.textContent).toContain('Workload saved.');
    expect(onSaved).toHaveBeenCalledTimes(1);
    expect(host.querySelector<HTMLInputElement>('input[aria-label="Pending"]')?.value).toBe('');
  });
  it('refuses values the server would refuse, before any write, and says which field and why', async () => {
    held();
    await act(async () => { root.render(createElement(NativeUnitWorkloadEntry)); });
    await type('Pending', '2.5'); await click('Save workload');
    expect(mocks.orgSave).not.toHaveBeenCalled();
    expect(host.textContent).toContain('Check the marked fields: Pending.');
    expect(host.textContent).toContain('Enter a whole number from 0 to 300.');
    expect(host.querySelector<HTMLInputElement>('input[aria-label="Pending"]')?.value).toBe('2.5');
  });
  it('lets an optional choice be cleared by pressing it again', async () => {
    held();
    await act(async () => { root.render(createElement(NativeUnitWorkloadEntry)); });
    await click('Part-time'); await click('Part-time'); await click('Save workload');
    expect(mocks.orgSave).toHaveBeenCalledWith(expect.objectContaining({ client: expect.any(Function) }), organizationForm, { otWorked: false, otHours: 0 }, 'logged');
  });
  it('translates a retained refusal and its field hint when the worker switches to Spanish', async () => {
    held();
    await act(async () => { root.render(createElement(NativeUnitWorkloadEntry)); });
    await type('Pending', '2.5'); await click('Save workload');
    expect(host.textContent).toContain('Check the marked fields: Pending.');
    mocks.language.member = 'es';
    await act(async () => { root.render(createElement(NativeUnitWorkloadEntry)); });
    expect(host.textContent).toContain('Revisa los campos marcados: Pendientes.');
    expect(host.textContent).not.toContain('Check the marked fields');
    expect(host.textContent).toContain('Escribe un número entero de 0 a 300.');
    const pending = host.querySelector<HTMLInputElement>('input[aria-label="Pendientes"]');
    expect(pending?.value).toBe('2.5');
    expect(pending?.getAttribute('aria-description')).toBe('Escribe un número entero de 0 a 300.');
    expect(mocks.orgSave).not.toHaveBeenCalled();
    await type('Pendientes', '2');
    expect(pending?.getAttribute('aria-description')).toBeNull();
    await click('Guardar carga de trabajo');
    expect(mocks.orgSave).toHaveBeenCalledWith(expect.objectContaining({ client: expect.any(Function) }), organizationForm, { pending: 2, otWorked: false, otHours: 0 }, 'logged');
  });
  it('shows the form in Spanish for a Spanish-language worker', async () => {
    held(); mocks.language.member = 'es';
    await act(async () => { root.render(createElement(NativeUnitWorkloadEntry)); });
    for (const text of ['Registro del centro de trabajo', 'Pendientes', 'Asuntos nuevos esta semana', 'Empleo', 'Tiempo completo', 'Trabajé horas extra', 'Nota', 'Guardar carga de trabajo']) expect(host.textContent).toContain(text);
    // #12809: the switch carries the answer, and a form with one status shows no picker for it.
    expect(host.querySelector('[role="switch"][aria-label="Trabajé horas extra"]')?.getAttribute('aria-checked')).toBe('false');
    expect(host.textContent).not.toContain('Trabajé horas extra: No');
    expect(host.textContent).not.toContain('Estado');
    expect(host.querySelector('input[aria-label="Horas extra"]')).toBeNull();
    await type('Pendientes', '1'); await click('Guardar carga de trabajo');
    expect(host.textContent).toContain('Carga de trabajo guardada.');
  });
  it('keeps Admin-written labels and choices exactly as typed', async () => {
    held(); mocks.language.member = 'es';
    mocks.orgLoad.mockResolvedValue({ ...organizationForm, version: 3, definition: { ...organizationForm.definition, title: 'Weekly', fields: [
      { ...number('cases', 'Note'), key: 'cases' }, { key: 'shift', label: 'Shift', kind: 'field', type: 'select', visible: true, required: false, retired: false, summary: 'none', unit: '', options: ['full_time'] },
    ] } });
    await act(async () => { root.render(createElement(NativeUnitWorkloadEntry)); });
    expect(host.textContent).toContain('Weekly'); expect(host.textContent).toContain('Note'); expect(host.textContent).toContain('full time');
    expect(host.textContent).not.toContain('Nota'); expect(host.textContent).not.toContain('Tiempo completo');
  });
  // BUG-UG-WORKLOAD-EMPTY-CUSTOM-FIELD-NAMED-LIKE-AN-OBJECT-PROPERTY-BLOCKS-THE-SAVE-20261118 .
  it('saves with optional fields keyed constructor, valueOf and toString left empty, and shows them empty', async () => {
    held();
    const form = { ...organizationForm, version: 3, definition: { ...organizationForm.definition, title: 'Weekly', fields: [
      { key: 'constructor', label: 'Remarks', kind: 'field', type: 'text', visible: true, required: false, retired: false, summary: 'none', unit: '', options: [] as string[] },
      { ...number('valueOf', 'Calls', 'field') },
      { key: 'toString', label: 'Shift', kind: 'field', type: 'select', visible: true, required: false, retired: false, summary: 'none', unit: '', options: ['day'] },
      { ...number('visits', 'Visits', 'field') },
    ] } };
    mocks.orgLoad.mockResolvedValue(form);
    await act(async () => { root.render(createElement(NativeUnitWorkloadEntry)); });
    expect(host.querySelector<HTMLInputElement>('input[aria-label="Remarks"]')?.value).toBe('');
    expect(host.querySelector<HTMLInputElement>('input[aria-label="Calls"]')?.value).toBe('');
    expect(host.textContent).not.toContain('native code');
    await type('Visits', '3'); await click('Save workload');
    expect(mocks.orgSave).toHaveBeenCalledWith(expect.objectContaining({ client: expect.any(Function) }), form, { visits: 3 }, 'logged');
    expect(host.textContent).toContain('Workload saved.');
  });
  it('offers a retry when the form cannot load, and never shows another organization form', async () => {
    held(); mocks.orgLoad.mockRejectedValueOnce(new Error('offline'));
    await act(async () => { root.render(createElement(NativeUnitWorkloadEntry)); });
    expect(host.textContent).toContain('The workload form could not be loaded.');
    mocks.orgLoad.mockResolvedValueOnce({ ...organizationForm, organizationId: 'other-org' });
    await click('Retry workload form');
    expect(host.querySelector('input')).toBeNull(); expect(host.textContent).toContain('The workload form could not be loaded.');
    await click('Retry workload form');
    expect(host.querySelector('input[aria-label="Pending"]')).not.toBeNull();
  });
  it('tells the worker to reload when the server refuses the write', async () => {
    // The refusal as businessRpc throws it: PostgREST's 409 body with its status ( pull request D2).
    held(); mocks.orgSave.mockRejectedValue(attachBusinessRpcProvenance({ code: 'PT409', message: 'workload configuration changed; reload', details: 'workload_configuration_changed', hint: null }, 409));
    await act(async () => { root.render(createElement(NativeUnitWorkloadEntry)); });
    await type('Pending', '1'); await click('Save workload');
    expect(host.textContent).toContain('Your settings or access may have changed. Reload before saving again.');
    const loads = mocks.orgLoad.mock.calls.length;
    await click('Reload workload form');
    expect(mocks.orgLoad.mock.calls.length).toBe(loads + 1);
  });
});

// BUG-UG-NATIVE-WORKLOAD-LOG-SAVE-REFUSAL-NAMES-NO-FIELD-20261118:
// a Spanish-language member typed the week's 46 hours into the one-day Hours
// worked field, marked 6 overtime hours, wrote a note and left the worked day
// empty. The save was refused with "Revisa los campos antes de guardar." and
// nothing said which field. Each refused field now says what to change, in the
// member's language, what was typed stays, and the corrected save lands in
// History.
describe('a refused workload save names each field (#9101)', () => {
  const date = (key: string, label: string, required = false) => ({ key, label, kind: 'field', type: 'date', visible: true, required, retired: false, summary: 'none', unit: '', options: [] as string[] });
  const dayForm = (workedOnRequired: boolean) => ({ ...organizationForm, definition: { ...organizationForm.definition, fields: [
    ...organizationForm.definition.fields.filter((field) => field.key !== 'note'),
    date('workedOn', 'workload.workedOn', workedOnRequired), { ...number('hoursWorked', 'workload.hoursWorked', 'field'), unit: 'hours' },
    { key: 'note', label: 'Note', kind: 'field', type: 'text', visible: true, required: false, retired: false, summary: 'none', unit: '', options: [] },
  ] } });
  // The Workload log screen's History, reloaded by the entry's onSaved as
  // LiveWorkloadScreen reloads it (onSaved={retry}).
  const saved: Record<string, unknown>[] = [];
  function WorkloadLogWithHistory() {
    const [logs, setLogs] = useState<Record<string, unknown>[]>([]);
    return createElement('div', null,
      createElement(NativeUnitWorkloadEntry, { onSaved: () => setLogs([...saved]) }),
      createElement('h3', null, `HISTORY ${logs.length} logs`),
      ...logs.map((log, index) => createElement('p', { key: index }, `${String(log.hoursWorked)} h · ${String(log.note)}`)));
  }
  beforeEach(() => { saved.length = 0; mocks.orgSave.mockImplementation(async (_writer: unknown, _form: unknown, values: Record<string, unknown>) => { saved.push(values); }); });

  describe.each(unitKeyboardPlatforms)('the marked workload field above the %s keyboard', (platform) => {
    it.each<['en' | 'es', string]>([['en', 'Day worked'], ['es', 'Día trabajado']])('shows its date rule in the dock in %s', async (language, field) => {
      setPlatform(platform);
      mocks.language.member = language;
      held();
      mocks.orgLoad.mockResolvedValue(dayForm(true));
      await act(async () => { root.render(createElement(RevealPage, null, createElement(NativeUnitWorkloadEntry))); });
      const t = nativeUiText(language);
      await pressFromDock(field, t('Save workload'));
      const dockNotice = keyboardActionDock(host)?.querySelector('[data-testid="keyboard-action-dock-notice"]');
      const message = t('Required: enter a date as YYYY-MM-DD.');
      expect(dockNotice?.textContent).toContain(t('Check the marked fields: {fields}.', { fields: field }));
      expect(dockNotice?.textContent).toContain(message);
      expect(host.textContent?.split(message)).toHaveLength(2);
      expect(mocks.orgSave).not.toHaveBeenCalled();
      await type(field, '2026-11-16');
      expect(keyboardActionDock(host)?.querySelector('[data-testid="keyboard-action-dock-notice"]')).toBeNull();
    });
  });

  // Day worked is the form's first field, although the
  // organization's form lists it after the number fields.
  it.each<['en' | 'es', string, string, string]>([['en', 'Day worked', 'Pending', 'Note'], ['es', 'Día trabajado', 'Pendientes', 'Nota']])('puts the day worked first in %s', async (language, day, first, note) => {
    held(); mocks.language.member = language; mocks.orgLoad.mockResolvedValue(dayForm(false));
    await act(async () => { root.render(createElement(NativeUnitWorkloadEntry)); });
    const text = host.textContent ?? '';
    expect(text.indexOf(day)).toBeGreaterThan(-1);
    expect(text.indexOf(day)).toBeLessThan(text.indexOf(first));
    expect(text.indexOf(first)).toBeLessThan(text.lastIndexOf(note));
  });

  it('says beside each field what to change, keeps what was typed, then saves the corrected week into History', async () => {
    held(); mocks.language.member = 'es'; mocks.orgLoad.mockResolvedValue(dayForm(true));
    await act(async () => { root.render(createElement(WorkloadLogWithHistory)); });
    await type('Horas trabajadas', '46'); await toggle('Trabajé horas extra'); await type('Horas extra', '6');
    await type('Nota', 'Semana del 14 al 20 de septiembre');
    await click('Guardar carga de trabajo');
    expect(mocks.orgSave).not.toHaveBeenCalled();
    expect(host.textContent).toContain('Revisa los campos marcados: Día trabajado, Horas trabajadas.');
    expect(host.textContent).toContain('Obligatorio: escribe una fecha como AAAA-MM-DD.');
    expect(host.textContent).toContain('Escribe las horas de este único día: 24 o menos, en cuartos de hora, como 7,5. Registra cada día por separado.');
    expect(host.textContent).not.toContain('Revisa los campos antes de guardar.');
    expect(host.textContent).toContain('HISTORY 0 logs');
    for (const [label, value] of [['Horas trabajadas', '46'], ['Horas extra', '6'], ['Nota', 'Semana del 14 al 20 de septiembre']] satisfies [string, string][]) {
      expect(fieldFor(label)?.value).toBe(value);
    }
    // Each note leaves with its field's change; the comma decimal the Spanish
    // keypad types is the same number.
    await type('Horas trabajadas', '7,5');
    expect(host.textContent).not.toContain('Escribe las horas de este único día');
    expect(host.textContent).not.toContain('Revisa los campos marcados');
    await type('Día trabajado', '2026-11-16');
    await click('Guardar carga de trabajo');
    expect(mocks.orgSave).toHaveBeenCalledWith(expect.objectContaining({ client: expect.any(Function) }), dayForm(true), { otWorked: true, otHours: 6, workedOn: '2026-11-16', hoursWorked: 7.5, note: 'Semana del 14 al 20 de septiembre' }, 'logged');
    expect(host.textContent).toContain('Carga de trabajo guardada.');
    expect(host.textContent).toContain('HISTORY 1 logs');
    expect(host.textContent).toContain('7.5 h · Semana del 14 al 20 de septiembre');
  });

  it.each([
    ['Hours worked', '24.1', 'Enter the hours for this one day: 24 or fewer, in quarter hours, such as 7.5. Log each day on its own.'],
    ['New issues this week', '301', 'Enter a whole number from 0 to 300.'],
    ['Overtime hours', '100', 'Enter a whole number from 0 to 99.'],
    ['Day worked', '2026-13-01', 'Enter a date as YYYY-MM-DD, such as 2026-11-16.'],
    ['Day worked', '2999-01-01', 'Enter today or an earlier day.'],
  ])('states the limit when %s is %s', async (label, value, text) => {
    held(); mocks.orgLoad.mockResolvedValue(dayForm(false));
    await act(async () => { root.render(createElement(NativeUnitWorkloadEntry)); });
    // Overtime hours shows once overtime is switched on (#12809).
    if (label === 'Overtime hours') await toggle('Worked overtime');
    await type(label, value); await click('Save workload');
    expect(mocks.orgSave).not.toHaveBeenCalled();
    expect(host.textContent).toContain(text);
    expect(host.textContent).toContain(`Check the marked fields: ${label}.`);
  });

  it('names the overtime hours when overtime is marked without them', async () => {
    held();
    await act(async () => { root.render(createElement(NativeUnitWorkloadEntry)); });
    await toggle('Worked overtime'); await click('Save workload');
    expect(mocks.orgSave).not.toHaveBeenCalled();
    expect(host.textContent).toContain('You marked overtime: enter the overtime hours, 1 or more.');
    expect(host.textContent).toContain('Check the marked fields: Overtime hours.');
  });

  // Configured keys that name Object.prototype properties keep
  // valid answers valid and get no inherited limit or note.
  it('saves valid answers for constructor and toString keys and marks only the refused field', async () => {
    const field = (key: string, type: string, label: string) => ({ key, label, kind: 'field', type, visible: true, required: false, retired: false, summary: 'none', unit: '', options: [] as string[] });
    const customForm = { organizationId: 'org', version: 2, definition: { title: 'Tamarack visits', period: 'week', statuses: ['logged'], fields: [field('constructor', 'text', 'Task details'), field('toString', 'number', 'Visit hours'), field('valueOf', 'number', 'Visits')] } };
    held(); mocks.orgLoad.mockResolvedValue(customForm);
    await act(async () => { root.render(createElement(NativeUnitWorkloadEntry)); });
    await type('Task details', 'issue review'); await type('Visit hours', '7.5'); await type('Visits', '-1');
    await click('Save workload');
    expect(mocks.orgSave).not.toHaveBeenCalled();
    expect(host.textContent).toContain('Check the marked fields: Visits.');
    expect(host.textContent).toContain('Enter a number from 0 to 1,000,000.');
    expect(host.textContent).not.toContain('Required: fill this in before saving.');
    await type('Visits', '3'); await click('Save workload');
    expect(mocks.orgSave).toHaveBeenCalledWith(expect.objectContaining({ client: expect.any(Function) }), customForm, { constructor: 'issue review', toString: 7.5, valueOf: 3 }, 'logged');
    expect(host.textContent).toContain('Workload saved.');
  });
});
