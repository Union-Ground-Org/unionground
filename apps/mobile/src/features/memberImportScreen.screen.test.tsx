// @vitest-environment jsdom
import { act, createElement as h } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { Alert, getExposed, press, render, type Rendered } from '../testing/reactNativeStandIn';
import { stubSessionWriter } from '../testing/stubSessionWriter';

// Record #16162: an Admin of the organization imports member contacts on the
// phone: nothing is sent before the file is right, every row is checked by the
// server, and nothing changes before the Admin confirms it.
type Reply = { data?: unknown; error?: unknown };
const port = vi.hoisted(() => ({
  language: 'en' as 'en' | 'es', organizationRoles: ['admin'], demo: false, signedIn: true,
  pick: vi.fn<() => Promise<{ filename: string; text: string } | null>>(),
  rpc: vi.fn<(name: string, args: Record<string, unknown>) => Reply | Promise<Reply>>(),
}));
vi.mock('react-native', () => import('../testing/reactNativeStandIn'));
vi.mock('../components/ui', () => import('../testing/uiStandIn'));
vi.mock('expo-router', () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock('./AdvisorLocal', () => ({
  AdvisorChoice: ({ label, value, options, choose }: { label: string; value: string; options: { id: string; name: string }[]; choose: (id: string) => void }) =>
    h('div', null, `${label}: ${options.find((option) => option.id === value)?.name}`, options.map((option) =>
      h('button', { key: option.id, 'aria-label': `${label} > ${option.name}`, onClick: () => choose(option.id) }))),
}));
vi.mock('../services/attachments', () => ({ pickImportCsv: port.pick, registerProtectedExportCleanup: () => () => undefined }));
vi.mock('../services/haptics', () => ({ haptics: { success: vi.fn() } }));
vi.mock('../services/memberSwitches', () => ({ useMemberNavigationLabels: () => ({}) }));
vi.mock('../services/supabase', () => ({
  captureSessionWriter: () => stubSessionWriter(() => ({ rpc: async (name: string, args: Record<string, unknown>) => ({ data: null, error: null, status: 200, ...await port.rpc(name, args) }) }), 'admin-a'),
}));
vi.mock('../state/AppProvider', () => ({ useApp: () => ({
  mode: 'authenticated', session: { user: { id: 'admin-a' }, access_token: 'fixture' }, organizationID: 'org-a', memberLanguage: port.language,
  organizationRoles: port.organizationRoles, chapterRoles: ['admin'], authorizedRoles: ['admin'], sampleHat: port.demo ? 'admin' : null,
  dashboard: { member: { id: 'admin-a', chapterID: 'chapter-a', language: port.language } }, chapterMemberships: [{ chapterID: 'chapter-a', selected: true }],
  resumeDraftReads: { dashboard: true, memberships: true, staff: true }, captureAccountSessionGuard: () => () => port.signedIn,
}) }));

import { discardImportRun } from '../services/memberImport';
import { MemberImportScreen } from './MemberImportScreen';

const FILE = 'Email,Cell phone,Phone sharing,Job\nada@example.org,617-555-0100,shared,Custodian\nbea@example.org,617-555-0101,,';
const batch = (fields: Record<string, unknown> = {}) => ({ id: 'b1', kind: 'member', state: 'uploaded', filename: 'members.csv', rowCount: 2, validCount: 0, errorCount: 0, errors: [], ...fields });
let batches: ReturnType<typeof batch>[] = [];
let checked: Record<string, unknown> = { state: 'validated', validCount: 2 };
let view: Rendered;
const text = () => (view.container.textContent ?? '').replaceAll('\u2060', '');
const tap = (label: string | RegExp) => press(getExposed(view.container, label));
const sent = (name: string) => port.rpc.mock.calls.filter(([called]) => called === name);
const settle = async () => { for (let round = 0; round < 8; round += 1) await act(async () => { await Promise.resolve(); }); };
async function open() { view = await render(h(MemberImportScreen)); await settle(); }
async function choose(file = FILE) {
  port.pick.mockResolvedValue({ filename: 'members.csv', text: file });
  await tap(/^(Choose|Elegir)/); await vi.waitFor(() => expect(text()).not.toMatch(/Reading|Leyendo/)); await settle();
}
async function confirm(label: string | RegExp): Promise<[string, string, { onPress?: () => void }[]]> {
  let shown: [string, string, { onPress?: () => void }[]] = ['', '', []];
  const alert = vi.spyOn(Alert, 'alert').mockImplementation((title = '', message = '', buttons: { onPress?: () => void }[] = []) => {
    shown = [title, message, buttons];
  });
  try {
    await tap(label);
    await act(async () => { shown[2][1]?.onPress?.(); });
    await settle();
    return shown;
  } finally {
    alert.mockRestore();
  }
}

beforeEach(() => {
  discardImportRun();
  Object.assign(port, { language: 'en', organizationRoles: ['admin'], demo: false, signedIn: true });
  batches = []; checked = { state: 'validated', validCount: 2 };
  port.rpc.mockReset().mockImplementation((name) => {
    if (name === 'list_member_import_batches') return { data: { items: batches, nextCursor: null } };
    if (name === 'stage_member_operations_import') { batches = [batch()]; return { data: { id: 'b1' } }; }
    if (name === 'validate_member_operations_import') { batches = [batch(checked)]; return { data: { id: 'b1' } }; }
    if (name === 'commit_member_operations_import') { batches = [batch({ ...checked, state: 'committed' })]; return { data: { state: 'committed' } }; }
    if (name === 'archive_member_operations_import') { batches = []; return { data: { state: 'archived' } }; }
    return { data: null };
  });
});
afterEach(async () => { await view.unmount(); vi.restoreAllMocks(); });

it.each<['en' | 'es', string, string]>([['en', 'Import opens for an organization Admin', 'Choose a CSV file'], ['es', 'La importación es para quien administra la organización', 'Elegir un archivo CSV']])(
  'is not offered to a campaign Admin, and reads nothing for them (%s)', async (language, denied, chooseLabel) => {
    port.language = language; port.organizationRoles = [];
    await open();
    expect(text()).toContain(denied);
    expect(() => getExposed(view.container, chooseLabel)).toThrow();
    expect(port.rpc).not.toHaveBeenCalled();
  });

it('shows the columns, the first rows and the phones before anything is sent, then checks and imports', async () => {
  await open();
  expect(text()).toContain('up to 2 MB and 6,000 rows');
  await choose();
  // The website's own matching knows "Cell phone"; "Job" can mean more than one thing.
  expect(text()).toContain('Column Cell phone: Phone');
  expect(text()).toContain('Column Job: Ignore');
  expect(text()).toContain('This column is not imported: Job.');
  await tap('Column Job > Job title');
  expect(text()).not.toContain('not imported');
  expect(text()).toContain('Row 1 · Email: ada@example.org · Phone: 617-555-0100 · Phone sharing: shared · Job title: Custodian');
  expect(text()).toContain('With a phone: 2. Requests to share: 1. No sharing requested: 1.');
  expect(text()).toContain('A private phone stays private until the worker shares it.');
  expect(text()).toContain('Your campaign’s Admins and the worker’s campaign chair and Secretary-Treasurer see shared phones');
  await tap('Show each phone and its sharing request');
  expect(text()).toContain('Row 1 · ada@example.org · 617-555-0100 · Request to share with Admins and campaign officers');
  expect(text()).toContain('Row 2 · bea@example.org · 617-555-0101 · Private');
  expect(sent('stage_member_operations_import')).toHaveLength(0);
  await tap('Upload 2 rows for checking'); await settle();
  // The blank sharing cell is omitted, not an instruction to share.
  expect(sent('stage_member_operations_import')[0]![1].p_rows).toEqual([
    { email: 'ada@example.org', phone: '617-555-0100', phone_sharing: 'shared', job_title: 'Custodian' },
    { email: 'bea@example.org', phone: '617-555-0101' },
  ]);
  expect(sent('validate_member_operations_import')).toHaveLength(1);
  expect(sent('commit_member_operations_import')).toHaveLength(0);
  expect(text()).toContain('2 valid · 0 errors');
  const [title, body] = await confirm(/^Import 2 rows$/);
  expect(title).toBe('Import 2 rows?');
  expect(body).toContain('except in the phone sharing column, where it means private for the phone in that row. A row without a phone changes no sharing.');
  expect(sent('commit_member_operations_import')).toHaveLength(1);
  expect(text()).toContain('Import complete. Imports keep numbers that workers saved or changed and never share private numbers.');
  expect(text()).toContain('Only the worker can share a private number.');
  expect(() => getExposed(view.container, /^Import 2 rows$/)).toThrow();
});

it('warns once when phone sharing is unmapped, not when its cells are blank', async () => {
  await open(); await choose('Email,Cell phone,Extra\nada@example.org,617-555-0100,\nbea@example.org,617-555-0101,');
  const warning = 'Without a phone sharing column, numbers this import adds, corrects or repeats from an earlier import become private. Only the worker can share them again. A number the worker shared themselves stays as they chose.';
  expect(text().split(warning)).toHaveLength(2);
  await tap('Column Extra > Phone sharing');
  expect(text()).not.toContain(warning);
  expect(text()).toContain('A private phone stays private until the worker shares it.');
  await tap('Column Extra > Ignore');
  expect(text().split(warning)).toHaveLength(2);
  expect(sent('stage_member_operations_import')).toHaveLength(0);
});

it('warns in Spanish that a repeated imported number becomes private too, but not one the worker shared', async () => {
  port.language = 'es';
  await open(); await choose('Email,Cell phone\nada@example.org,617-555-0100');
  expect(text()).toContain('Sin una columna para compartir el teléfono, los números que esta importación agregue, corrija o repita de una importación anterior quedarán privados. Solo el trabajador puede volver a compartirlos. Si el propio trabajador compartió su número, se respeta su elección.');
});

it('describes requests and private numbers in Spanish before and after import', async () => {
  port.language = 'es';
  await open(); await choose(FILE.replace('shared', 'compartido'));
  expect(text()).toContain('Solicitudes para compartir: 1. Sin solicitud para compartir: 1.');
  expect(text()).toContain('Un teléfono privado sigue siendo privado hasta que el trabajador lo comparta.');
  await tap('Mostrar cada teléfono y su solicitud para compartir');
  expect(text()).toContain('Fila 1 · ada@example.org · 617-555-0100 · Solicitud para compartir con Administradores/as y dirigentes de la campaña');
  await tap('Subir 2 filas para revisar'); await settle();
  const [, body] = await confirm(/^Importar 2 filas$/);
  expect(body).toContain('excepto en la columna para compartir el teléfono, donde significa privado para el teléfono de esa fila. Una fila sin teléfono no cambia cómo se comparte.');
  expect(text()).toContain('Importación completada. Las importaciones conservan los números que los trabajadores guardaron o cambiaron y nunca comparten números privados.');
  expect(text()).toContain('Solo el trabajador puede compartir un número privado.');
});

// The server reads the sharing choice only together with a phone (#15979, #16739).
it.each<['en' | 'es', string, string, string, string, string, string, string]>([
  ['en', 'private', 'Show each phone and its sharing request', 'Row 2 · bare@example.org · Phone sharing: Private · Not used: this row has no phone.', 'Row 1 · ada@example.org · 617-555-0100 · Private',
    '1 row has a sharing choice but no phone. The choice is not used, and nothing changes for a number that is already saved.', '60 rows have a sharing choice but no phone.', 'Showing 50 of 61 rows with a phone or a sharing choice.'],
  ['es', 'privado', 'Mostrar cada teléfono y su solicitud para compartir', 'Fila 2 · bare@example.org · Compartir teléfono: Privado · No se usa: esta fila no tiene teléfono.', 'Fila 1 · ada@example.org · 617-555-0100 · Privado',
    '1 fila indica cómo compartir el teléfono, pero no trae ninguno. La indicación no se usa y nada cambia para un número ya guardado.', '60 filas indican cómo compartir el teléfono, pero no traen ninguno.', 'Se muestran 50 de 61 filas con teléfono o con una opción para compartirlo.'],
])('says that a sharing choice without a phone is not used, and still lets the file go (%s)', async (language, word, show, unused, ready, one, many, limited) => {
  port.language = language;
  await open(); await choose(`Email,Cell phone,Phone sharing\nada@example.org,617-555-0100,${word}\nbare@example.org,,${word}\nempty@example.org,,`);
  // Said before the list is opened.
  expect(text()).toContain(one);
  await tap(show);
  expect(text()).toContain(unused);
  expect(text()).toContain(ready);
  expect(text()).not.toMatch(/No phone · Private|Sin teléfono · Privado/);
  expect(getExposed(view.container, /^(Upload|Subir) 3/).getAttribute('aria-disabled')).not.toBe('true');
  // The list holds 50 rows: the phone to check stays in it, however many rows have none.
  await choose(`Email,Cell phone,Phone sharing\n${Array.from({ length: 60 }, (_, n) => `bare${n}@example.org,,${word}`).join('\n')}\nlast@example.org,617-555-0109,${word}`);
  expect(text()).toContain(many);
  expect(text()).toContain('last@example.org · 617-555-0109');
  expect(text()).toContain(limited);
  expect(sent('stage_member_operations_import')).toHaveLength(0);
});

it('names each row to fix and offers no import of them', async () => {
  checked = { state: 'validated', validCount: 1, errorCount: 1, errors: [{ rowNumber: 2, field: 'member', code: 'member_not_found', message: 'Existing active member not found' }] };
  await open(); await choose();
  await tap('Upload 2 rows for checking'); await settle();
  expect(text()).toContain('Row 2, Worker: No active worker matches this row.');
  expect(text()).not.toContain('Existing active worker');
  expect(() => getExposed(view.container, /^Import 2 rows$/)).toThrow();
  await confirm(/^Archive/);
  expect(text()).toContain('Import archived. Archived uploads can be restored on the website');
});

it('says what a file or a phone needs, and holds the upload', async () => {
  port.language = 'es';
  await open(); await choose('Persona,Número\nada@example.org,1');
  expect(text()).toContain('Columna Persona: Ignorar');
  const upload = () => getExposed(view.container, /^Subir/);
  expect(upload().getAttribute('aria-description')).toContain('Asigna una columna a');
  await tap('Columna Persona > Correo'); await tap('Columna Número > Teléfono');
  expect(text()).toContain('Fila 1 · ada@example.org · 1 · Usa de 7 a 40 dígitos');
  expect(upload().getAttribute('aria-description')).toContain('1 fila necesita una corrección');
  await press(upload());
  expect(sent('stage_member_operations_import')).toHaveLength(0);
  await choose('Correo\nAdministraci\uFFFDn');
  expect(text()).toContain('Guárdalo como CSV UTF-8');
  await choose('Email\n');
  expect(text()).toContain('El CSV necesita una fila de encabezados');
});

it('reads the list after a lost answer and says that the import went through', async () => {
  batches = [batch({ state: 'validated', validCount: 2 })];
  await open();
  port.rpc.mockImplementation((name) => {
    if (name === 'commit_member_operations_import') { batches = [batch({ state: 'committed', validCount: 2 })]; return { error: { code: '', message: 'Failed to fetch' } }; }
    return { data: { items: batches, nextCursor: null } };
  });
  await confirm(/^Import 2 rows$/);
  expect(text()).toContain('Import complete. Imports keep numbers that workers saved or changed and never share private numbers.');
  expect(text()).not.toContain('couldn’t confirm');
});

it('does not claim an import it cannot read, nor one that changed nothing', async () => {
  batches = [batch({ state: 'validated', validCount: 2 })];
  await open();
  const lost = { error: { code: '', message: 'Failed to fetch' } };
  port.rpc.mockImplementation(() => lost);
  await confirm(/^Import 2 rows$/);
  expect(text()).toContain('We couldn’t confirm this. Refresh the list');
  port.rpc.mockImplementation((name) => (name === 'commit_member_operations_import' ? lost : { data: { items: batches, nextCursor: null } }));
  await confirm(/^Import 2 rows$/);
  expect(text()).toContain('We couldn’t confirm this. Refresh the list');
  expect(text()).not.toContain('Nothing has changed.');
  port.rpc.mockImplementation((name) => (name === 'commit_member_operations_import' ? { error: { code: '55000', message: 'batch must be validated' } } : { data: { items: batches, nextCursor: null } }));
  await confirm(/^Import 2 rows$/);
  expect(text()).toContain('The import did not go through. Nothing has changed.');
});

it('keeps the file and an unfinished upload when the page is mounted again, and holds the other uploads meanwhile', async () => {
  batches = [batch({ id: 'old', filename: 'old.csv' })];
  await open(); await choose();
  port.rpc.mockImplementation((name) => (name === 'list_member_import_batches' ? { data: { items: batches, nextCursor: null } } : { error: { code: '', message: 'Failed to fetch' } }));
  await tap('Upload 2 rows for checking'); await settle();
  expect(text()).toContain('The server could not confirm this upload.');
  await view.unmount(); await open();
  expect(text()).toContain('0 of 2 rows are with the server.');
  expect(getExposed(view.container, 'Check and retry upload')).toBeTruthy();
  expect(getExposed(view.container, 'Check the rows').getAttribute('aria-description')).toContain('Finish the upload above');
  expect(getExposed(view.container, 'Start over').getAttribute('aria-disabled')).toBe('true');
});

it('shows an upload that still runs when the page is mounted again, and its rows when it ends', async () => {
  await open(); await choose();
  let finish!: () => void;
  const usual = port.rpc.getMockImplementation()!;
  port.rpc.mockImplementation((name, args) => (name === 'stage_member_operations_import'
    ? new Promise<Reply>((resolve) => { finish = () => { void Promise.resolve(usual(name, args)).then(resolve); }; }) : usual(name, args)));
  await tap('Upload 2 rows for checking'); await settle();
  await view.unmount(); await open();
  expect(getExposed(view.container, 'Uploading…').getAttribute('aria-disabled')).toBe('true');
  expect(getExposed(view.container, 'Start over').getAttribute('aria-disabled')).toBe('true');
  finish(); await settle();
  expect(text()).toContain('members.csv');
  expect(text()).not.toContain('No imports yet.');
  expect(sent('stage_member_operations_import')).toHaveLength(1);
});

it('acts honestly on an older batch loaded through Load older import batches', async () => {
  const page1 = [batch({ id: 'newer', filename: 'newer.csv', state: 'committed', validCount: 1 })];
  let older = batch({ id: 'older', filename: 'older.csv', state: 'uploaded', rowCount: 3 });
  const cursor = { createdAt: '2026-12-20T00:00:00Z', id: 'newer' };
  const listPage = (args: Record<string, unknown>) => (args.p_before_id === 'newer'
    ? { data: { items: older ? [older] : [], nextCursor: null } }
    : { data: { items: page1, nextCursor: cursor } });
  port.rpc.mockImplementation((name, args) => {
    if (name === 'list_member_import_batches') return listPage(args);
    if (name === 'validate_member_operations_import') {
      older = batch({ id: 'older', filename: 'older.csv', state: 'validated', rowCount: 3, validCount: 2, errorCount: 1 });
      return { data: { id: 'older', state: 'validated', errorCount: 1 } };
    }
    if (name === 'commit_member_operations_import') {
      older = batch({ id: 'older', filename: 'older.csv', state: 'committed', rowCount: 3, validCount: 3, errorCount: 0 });
      return { data: { id: 'older', state: 'committed' } };
    }
    if (name === 'archive_member_operations_import') return { error: { code: '', message: 'Failed to fetch' } };
    return { data: {} };
  });
  await open();
  await tap('Load older import batches');
  expect(text()).toContain('older.csv');
  await tap('Check the rows');
  expect(text()).toContain('Some rows need a fix.');
  expect(text()).not.toContain('Every row is ready.');
  // A failed archive never claims archived even if the older batch is not on page 1.
  await confirm('Archive: older.csv');
  expect(text()).not.toContain('Import archived.');
  // Commit on an older batch reports imported (and keeps the older card visible).
  older = batch({ id: 'older', filename: 'older.csv', state: 'validated', rowCount: 3, validCount: 3, errorCount: 0 });
  await tap('Refresh');
  await tap('Load older import batches');
  await confirm(/^Import 3 rows$/);
  expect(text()).toContain('Import complete. Imports keep numbers that workers saved or changed and never share private numbers.');
  expect(text()).not.toContain('The import did not go through.');
  expect(text()).toContain('older.csv');
});

it('refreshes a remounted screen after automatic post-upload checks finish', async () => {
  await open(); await choose();
  let finishStage!: () => void, finishCheck!: () => void;
  let state: 'uploaded' | 'validated' = 'uploaded';
  port.rpc.mockImplementation((name) => {
    if (name === 'stage_member_operations_import') return new Promise<Reply>((resolve) => {
      finishStage = () => { batches = [batch({ state })]; resolve({ data: { id: 'b1' } }); };
    });
    if (name === 'validate_member_operations_import') return new Promise<Reply>((resolve) => {
      finishCheck = () => { state = 'validated'; batches = [batch({ state: 'validated', validCount: 2 })]; resolve({ data: { id: 'b1', state: 'validated', errorCount: 0 } }); };
    });
    return { data: { items: batches, nextCursor: null } };
  });
  await tap('Upload 2 rows for checking'); await settle();
  await view.unmount(); await open();
  finishStage(); await settle();
  expect(text()).toContain('Uploaded');
  finishCheck(); await settle();
  expect(text()).toContain('Checked');
  expect(text()).toContain('Import 2 rows');
});

it('sends nothing from the shared demo', async () => {
  port.demo = true;
  await open(); await choose();
  await tap('Upload 2 rows for checking');
  expect(text()).toContain('Practice complete. The demo did not keep your file.');
  expect(sent('stage_member_operations_import')).toHaveLength(0);
});
