// @vitest-environment jsdom
import { act, createElement as h, type PropsWithChildren } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { OfflineAvailabilityScreen } from './OfflineAvailabilityScreen';
import { storageSize } from '../lib/storageSize';

const app = vi.hoisted(() => ({ language: 'en' as 'en' | 'es' }));
const downloads = vi.hoisted(() => ({ read: vi.fn(), clear: vi.fn(), enable: vi.fn(), download: vi.fn() }));
const announce = vi.hoisted(() => vi.fn((_message: string) => () => {}));
const notes = vi.hoisted(() => ({ read: vi.fn(), save: vi.fn(), change: vi.fn(), enable: vi.fn() }));
vi.mock('../services/publicLearningDownloads', () => ({ readPublicLearningLibrary: downloads.read,
  clearPublicLearningDownloads: downloads.clear, setPublicLearningEnabled: downloads.enable, downloadPublicLearningGuide: downloads.download }));
vi.mock('../services/offlineAvailability', () => ({ readOfflineAvailability: notes.read,
  setOfflineAvailability: notes.enable, saveOfflineLearningDraft: notes.save, changeOfflineLearningDraft: notes.change }));
vi.mock('../state/AppProvider', () => ({ useApp: () => ({ mode: 'authenticated', session: { user: { id: 'member' } },
  dashboard: {}, memberLanguage: app.language, organizationID: 'chapter', locked: false, privacyCovered: false, offlineDraftsReady: true }) }));
vi.mock('../lib/announce', () => ({ useAccessibilityAnnouncementQueue: () => announce }));
vi.mock('../state/useLowData', () => ({ useLowData: () => ({ signals: { connected: true } }) }));
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => ({}) }));
vi.mock('@expo/vector-icons', () => ({ Ionicons: ({ name }: { name: string }) => h('i', { 'data-icon': name }) }));
vi.mock('../components/PressableScale', () => ({
  PressableScale: ({ children, accessibilityLabel, accessibilityHint, accessibilityState, disabled, onPress }: PropsWithChildren<{ accessibilityLabel: string; accessibilityHint?: string; accessibilityState?: { expanded?: boolean }; disabled?: boolean; onPress: () => void }>) =>
    h('button', { 'aria-label': accessibilityLabel, 'aria-description': accessibilityHint, 'aria-expanded': accessibilityState?.expanded, disabled, onClick: onPress, 'data-row': '' }, children),
}));
vi.mock('../components/DisabledStateBoundary', () => ({ DisabledStateBoundary: ({ children }: PropsWithChildren) => h('div', null, children) }));
vi.mock('../components/PinnedHeader', () => ({ PinnedHeaderScreen: ({ title, children }: PropsWithChildren<{ title: string }>) => h('main', null, h('h1', null, title), children) }));
vi.mock('../components/ui', () => {
  const Text = ({ children }: PropsWithChildren) => h('p', null, children);
  return { Body: Text, Card: ({ children }: PropsWithChildren) => h('section', null, children), Heading: Text, Notice: Text, Screen: ({ children }: PropsWithChildren) => h('div', null, children),
    Button: ({ label, disabled, busy, disabledReason, onPress }: { label: string; disabled?: boolean; busy?: boolean; disabledReason?: string; onPress: () => void }) => h('button', { disabled: disabled || busy, 'aria-description': disabledReason, onClick: onPress }, label) };
});
vi.mock('react-native', () => ({
  AppState: { addEventListener: () => ({ remove: vi.fn() }) }, StyleSheet: { create: <T,>(styles: T) => styles },
  // The screen measures its window for the signed-out column.
  useWindowDimensions: () => ({ width: 390, height: 844, scale: 3, fontScale: 1 }),
  Platform: { OS: 'ios' }, ActivityIndicator: () => h('span', null, 'working'),
  View: ({ children, accessibilityLiveRegion }: PropsWithChildren<{ accessibilityLiveRegion?: string }>) => h('div', { 'aria-live': accessibilityLiveRegion }, children),
  Text: ({ children, accessibilityRole }: PropsWithChildren<{ accessibilityRole?: string }>) => h('span', { role: accessibilityRole }, children),
  TextInput: ({ value, onChangeText, accessibilityLabel, accessibilityHint, maxLength }: {
    value?: string; onChangeText?: (text: string) => void; accessibilityLabel?: string; accessibilityHint?: string; maxLength?: number;
  }) => h('textarea', { value, 'aria-label': accessibilityLabel, 'aria-description': accessibilityHint, maxLength,
    onChange: (event: { target: { value: string } }) => onChangeText?.(event.target.value) }),
}));
vi.mock('../components/SwitchControl', () => ({
  SwitchControl: ({ accessibilityLabel, value, disabled }: { accessibilityLabel: string; value: boolean; disabled?: boolean }) =>
    h('input', { type: 'checkbox', 'aria-label': accessibilityLabel, checked: value, disabled, readOnly: true }),
}));

let root: Root;
let container: HTMLDivElement;
beforeEach(() => {
  app.language = 'en';
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  container = document.createElement('div'); document.body.append(container); root = createRoot(container);
  downloads.read.mockReset().mockResolvedValue({ enabled: true, downloads: [{ id: 'getting-started', downloadedAt: Date.now(), bytes: 2_100_000 }], bytes: 2_100_000 });
  notes.read.mockResolvedValue({ enabled: false, drafts: [], bytes: 2_400 });
  downloads.clear.mockResolvedValue(undefined);
  downloads.enable.mockResolvedValue({ enabled: false, downloads: [], bytes: 0 });
});
const findButton = (label: string) => [...container.querySelectorAll('button')]
  .find((button) => button.getAttribute('aria-label') === label || (!button.hasAttribute('data-row') && button.textContent === label));
afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.clearAllMocks(); notes.read.mockReset(); });

describe('saved guides and notes copy', () => {
  // #12816 (ios-member-216): every Download button was disabled with nothing saying why.
  // #12776: the reason is said once above the guides, and each row's download
  // icon is disabled with its full name; with nothing saved the store says so.
  it.each<['en' | 'es', string, string, string, string]>([
    ['en', 'Turn on Save guides on this phone to download a guide.', 'Clear downloads', 'Download', 'No guides saved yet'],
    ['es', 'Activa Guardar guías en este teléfono para descargar una guía.', 'Borrar descargas', 'Descargar', 'Todavía no hay guías guardadas'],
  ])('says why Download is unavailable while guides are off, and offers no Clear with nothing saved, in %s', async (language, reason, clear, download, empty) => {
    app.language = language;
    downloads.read.mockResolvedValue({ enabled: false, downloads: [], bytes: 0 });
    await act(async () => root.render(h(OfflineAvailabilityScreen)));
    const buttons = [...container.querySelectorAll('button')];
    const icons = buttons.filter((button) => button.getAttribute('aria-label')?.startsWith(download));
    expect(icons).toHaveLength(3);
    expect(icons.every((button) => button.disabled)).toBe(true);
    // #13155: each blocked icon also says why to a screen reader.
    expect(icons.map((button) => button.getAttribute('aria-description'))).toEqual([reason, reason, reason]);
    expect(container.textContent?.split(reason)).toHaveLength(2);
    expect(container.textContent).toContain(empty);
    expect(container.textContent).not.toMatch(/0 (guides|guías) ·/);
    expect(buttons.map((button) => button.textContent)).not.toContain(clear);
  });

  it('draws each guide as one row with a trailing download icon, and opens a saved guide in place', async () => {
    await act(async () => root.render(h(OfflineAvailabilityScreen)));
    // No full-width button repeats a guide's title; the icon carries the full name.
    expect([...container.querySelectorAll('button')].filter((button) => /^(Download|Update) /.test(button.textContent ?? ''))).toEqual([]);
    expect(findButton('Download Prepare for a conversation')?.querySelector('[data-icon="arrow-down-circle-outline"]')).not.toBeNull();
    expect(findButton('Update Find your way around')?.querySelector('[data-icon="refresh"]')).not.toBeNull();
    // A saved guide shows its saved mark and size on one line, and its provenance only when opened.
    const read = findButton('Read Find your way around')!;
    expect(read.textContent).toContain('Saved just now · 2.1 MB');
    // #13155: the button's name hides the row's words, so the status is its hint.
    expect(read.getAttribute('aria-label')).toBe('Read Find your way around');
    expect(read.getAttribute('aria-description')).toBe('Saved just now · 2.1 MB');
    // A ready download icon carries no blocked reason.
    expect(findButton('Download Prepare for a conversation')?.getAttribute('aria-description')).toBeNull();
    expect(read.querySelector('[data-icon="checkmark-circle"]')).not.toBeNull();
    expect(container.textContent).not.toContain('Public app guide · revision');
    await act(async () => read.click());
    expect(findButton('Close guide')?.getAttribute('aria-expanded')).toBe('true');
    expect(container.textContent).toContain('Public app guide · revision');
    // #12825: the review day in the app's date form, never ISO.
    // Getting started was reviewed again on January 1, 2027 (the drawer it described is gone).
    expect(container.textContent).toContain('reviewed Jan 1, 2027');
    expect(container.textContent).not.toContain('2027-01-01');
    // One name: no second name for the same page.
    expect(container.textContent).not.toMatch(/Public learning downloads|Read public downloads/);
    await act(async () => findButton('Download Prepare for a conversation')!.click());
    expect(downloads.download).toHaveBeenCalledWith('prepare-for-a-conversation');
  });
  it('renders readable storage totals, individual sizes and the clear-download interaction', async () => {
    await act(async () => root.render(h(OfflineAvailabilityScreen)));
    expect(container.textContent).toContain('Saved guides and notes');
    expect(container.textContent).toContain('1 guide · 2.1 MB stored');
    expect(container.textContent).toContain('Saved just now · 2.1 MB');
    expect(container.textContent).toContain('0 notes · 2.4 KB stored');
    expect(container.textContent).not.toMatch(/Offline availability|\d+ bytes/);
    expect(container.querySelector('[aria-label="Save public guides on this phone"]')).not.toBeNull();
    const click = async (label: string) => act(async () => findButton(label)!.click());
    await click('Clear downloads');
    expect(container.textContent).toContain('Remove every public guide');
    await click('Remove downloads');
    expect(downloads.clear).toHaveBeenCalledOnce();
    expect(container.textContent).toContain('No guides saved yet');
  });

  it.each<{ language: 'en' | 'es'; failure: string; retry: string; stored: string; clear: string }>([
    { language: 'en', failure: 'Saved guides could not be loaded from this phone.', retry: 'Try again', stored: '1 guide · 2.1 MB stored', clear: 'Clear downloads' },
    { language: 'es', failure: 'No se pudieron cargar las guías guardadas en este teléfono.', retry: 'Reintentar', stored: '1 guía · 2.1 MB de almacenamiento', clear: 'Borrar descargas' },
  ])('retries a failed saved-guide read and restores download controls in $language', async ({ language, failure, retry, stored, clear }) => {
    app.language = language;
    downloads.read.mockRejectedValueOnce(new Error('local storage read failed'));
    downloads.read.mockRejectedValueOnce(new Error('local storage still unavailable'));
    const button = (label: string) => [...container.querySelectorAll('button')].find((item) => item.textContent === label);
    const retryRead = async () => act(async () => button(retry)!.click());
    await act(async () => root.render(h(OfflineAvailabilityScreen)));
    expect(container.textContent).toContain(failure);
    expect(container.textContent).not.toMatch(/0 (guides|guías)/);
    expect(button(clear)?.disabled).not.toBe(false);
    await retryRead();
    expect(container.textContent).toContain(failure);
    await retryRead();
    expect(downloads.read).toHaveBeenCalledTimes(3);
    expect(container.textContent).not.toContain(failure);
    expect(container.textContent).toContain(stored);
    expect(button(retry)).toBeUndefined();
    expect(button(clear)?.disabled).toBe(false);
    expect(downloads.clear).not.toHaveBeenCalled();
    expect(downloads.enable).not.toHaveBeenCalled();
  });

  it('renders the saved guide, download controls and offline instructions in Spanish', async () => {
    app.language = 'es';
    downloads.read.mockResolvedValue({ enabled: true, downloads: [
      { id: 'getting-started', downloadedAt: Date.now(), bytes: 785 },
      { id: 'data-and-offline', downloadedAt: Date.now(), bytes: 880 },
    ], bytes: 1665 });
    await act(async () => root.render(h(OfflineAvailabilityScreen)));
    const click = async (label: string) => act(async () => findButton(label)!.click());
    for (const copy of ['Guías y notas guardadas', 'Guías', 'Oriéntate en la aplicación',
      'Guardada hace un momento', 'Notas personales de aprendizaje', '¿Qué necesita conexión?']) {
      expect(container.textContent).toContain(copy);
    }
    expect(container.querySelector('[aria-label="Guardar guías públicas en este teléfono"]')).not.toBeNull();
    await click('Leer «Oriéntate en la aplicación»');
    expect(container.textContent).toContain('Inicio reúne el trabajo de tu campaña.');
    expect(container.textContent).not.toMatch(/Saved guides and notes|Public learning downloads|Find your way around|What needs a connection|Home brings your campaign work together/);
    await click('Leer «Usa la aplicación con menos datos»');
    expect(container.textContent).toContain('Las guías guardadas y las notas se gestionan por separado.');
    await click('Borrar descargas');
    expect(container.textContent).toContain('¿Quieres borrar todas las guías públicas y desactivar las descargas en este teléfono?');
  });

  it.each<['en' | 'es', string, string, string, string]>([
    ['en', 'Loading…', 'Notes are locked or unavailable.', 'Try again', '0 notes · 0 B stored'],
    ['es', 'Cargando…', 'Las notas están bloqueadas o no están disponibles.', 'Reintentar', '0 notas · 0 B de almacenamiento'],
  ])('distinguishes unread and empty local notes in %s', async (language, loading, failure, retry, noteCount) => {
    app.language = language;
    let fail!: (error: Error) => void;
    notes.read.mockReturnValueOnce(new Promise((_resolve, reject) => { fail = reject; }))
      .mockResolvedValueOnce({ enabled: false, drafts: [], bytes: 0 });
    await act(async () => root.render(h(OfflineAvailabilityScreen)));
    expect(container.textContent).toContain(loading);
    expect(container.textContent).not.toMatch(/0 (notes|notas) ·/);
    await act(async () => fail(new Error('disk read')));
    expect(container.textContent).toContain(failure);
    expect(container.textContent).not.toMatch(/0 (notes|notas) ·/);
    const button = [...container.querySelectorAll('button')].find((node) => node.textContent === retry)!;
    await act(async () => button.click());
    expect(container.textContent).toContain(noteCount);
    expect(container.textContent).not.toContain(loading);
    expect(container.textContent).not.toContain(failure);
  });

  const FULL = 'This phone can hold 4 active learning notes. Archive one to save another.';
  const draft = (id: string) => ({ id, body: 'A note', createdAt: Date.now(), revision: 1 });
  const region = () => [...container.querySelectorAll('[aria-live="polite"]')].find((node) => node.textContent === FULL);
  const press = (label: string) => act(async () => {
    [...container.querySelectorAll('button')].find((element) => element.textContent === label)!.click();
  });

  it.each<{ language: 'en' | 'es'; label: string; hint: string; near: string; full: string }>([
    { language: 'en', label: 'Personal learning note', hint: 'Up to 500 characters. Pasted text beyond the limit is cut.',
      near: '400 of 500 characters', full: 'Limit reached: 500 characters.' },
    { language: 'es', label: 'Nota personal de aprendizaje', hint: 'Hasta 500 caracteres. Si pegas más, se recorta lo que sobra.',
      near: '400 de 500 caracteres', full: 'Llegó al límite de 500 caracteres.' },
  ])('explains the learning note text limit before typing in $language', async ({ language, label, hint, near, full }) => {
    app.language = language;
    notes.read.mockResolvedValue({ enabled: true, drafts: [], bytes: 0 });
    await act(async () => root.render(h(OfflineAvailabilityScreen)));
    const box = container.querySelector(`textarea[aria-label="${label}"]`)!;
    expect(box.getAttribute('aria-description')).toBe(hint);
    expect(container.textContent).toContain(hint);
    expect(box.getAttribute('maxlength')).toBe('500');
    expect(container.textContent).not.toContain(near);
    const enter = (value: string) => act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(box, value);
      box.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await enter('a'.repeat(400));
    expect(container.textContent).toContain(near);
    await enter('a'.repeat(500));
    expect(container.querySelector('[role="alert"]')?.textContent).toBe(full);
    expect(notes.save).not.toHaveBeenCalled();
  });

  it.each([
    { language: 'en', button: 'Archive note', confirm: 'Confirm archive', notice: 'The change may have been applied. Refresh and check your notes.' },
    { language: 'es', button: 'Archivar nota', confirm: 'Confirmar archivo', notice: 'Es posible que el cambio se haya aplicado. Actualiza la pantalla y revisa tus notas.' },
  ] satisfies { language: typeof app.language; button: string; confirm: string; notice: string }[])('shows a refresh warning in $language after a successful archive', async ({ language, button, confirm, notice }) => {
    app.language = language;
    notes.read.mockResolvedValueOnce({ enabled: true, drafts: [draft('saved-note')], bytes: 32 })
      .mockRejectedValueOnce(new Error('Note refresh failed'));
    notes.change.mockResolvedValueOnce(undefined);
    await act(async () => root.render(h(OfflineAvailabilityScreen)));

    await press(button);
    expect(notes.change).not.toHaveBeenCalled();
    await press(confirm);

    expect(notes.change).toHaveBeenCalledExactlyOnceWith({ accountID: 'member', organizationID: 'chapter' }, 'archive', 'saved-note', 1);
    expect(notes.read).toHaveBeenCalledTimes(2);
    expect(container.textContent).toContain(notice);
    expect(container.textContent).not.toMatch(/Your text is still here|Tu texto sigue aquí/);
  });

  it.each([
    ['en', 'Archive note', 'Confirm archive', 'Show archived learning notes', 'Restore note', 'Learning note restored.'],
    ['es', 'Archivar nota', 'Confirmar archivo', 'Mostrar notas de aprendizaje archivadas', 'Restaurar nota', 'Nota de aprendizaje restaurada.'],
  ] satisfies [typeof app.language, string, string, string, string, string][])('archives, hides, and restores a saved note in %s', async (language, archive, confirm, show, restore, restored) => {
    app.language = language;
    const note = draft('saved-note');
    notes.read.mockResolvedValueOnce({ enabled: true, drafts: [note], archived: [], bytes: 32 })
      .mockResolvedValueOnce({ enabled: true, drafts: [], archived: [{ ...note, revision: 2, archivedAt: Date.now() }], bytes: 48 })
      .mockResolvedValueOnce({ enabled: true, drafts: [{ ...note, revision: 3 }], archived: [], bytes: 32 });
    notes.change.mockResolvedValue(undefined);
    await act(async () => root.render(h(OfflineAvailabilityScreen)));
    expect(container.textContent).toContain(note.body);
    await press(archive);
    await press(confirm);
    expect(container.textContent).not.toContain(note.body);
    await press(show);
    expect(container.textContent).toContain(note.body);
    await press(restore);
    expect(notes.change).toHaveBeenLastCalledWith({ accountID: 'member', organizationID: 'chapter' }, 'restore', 'saved-note', 2);
    expect(container.textContent).toContain(restored);
    expect(container.textContent?.split(note.body)).toHaveLength(2);
  });

  it('only permanently erases an archived note after confirmation', async () => {
    const note = { ...draft('saved-note'), revision: 2, archivedAt: Date.now() };
    notes.read.mockResolvedValueOnce({ enabled: true, drafts: [], archived: [note], bytes: 48 })
      .mockResolvedValueOnce({ enabled: true, drafts: [], archived: [], bytes: 0 });
    notes.change.mockResolvedValueOnce(undefined);
    await act(async () => root.render(h(OfflineAvailabilityScreen)));
    await press('Show archived learning notes');
    await press('Erase archived note');
    await press('Cancel');
    expect(notes.change).not.toHaveBeenCalled();
    expect(container.textContent).toContain(note.body);
    await press('Erase archived note');
    await press('Erase note permanently');
    expect(notes.change).toHaveBeenCalledExactlyOnceWith({ accountID: 'member', organizationID: 'chapter' }, 'erase', 'saved-note', 2);
    expect(container.textContent).toContain('Archived note erased.');
    expect(container.textContent).not.toContain(note.body);
  });

  it('M2-13 (#9460): at the cap on load, the notice is in a polite region and nothing is announced', async () => {
    notes.read.mockResolvedValue({ enabled: true, drafts: ['a', 'b', 'c', 'd'].map(draft), bytes: 400 });
    await act(async () => root.render(h(OfflineAvailabilityScreen)));
    expect(region()).toBeDefined();
    expect(announce).not.toHaveBeenCalled();
  });

  it('M2-13 (#9460): saving the fourth note fills the region and announces the sentence once', async () => {
    notes.read.mockResolvedValueOnce({ enabled: true, drafts: ['a', 'b', 'c'].map(draft), bytes: 300 })
      .mockResolvedValue({ enabled: true, drafts: ['a', 'b', 'c', 'd'].map(draft), bytes: 400 });
    notes.save.mockResolvedValue(undefined);
    await act(async () => root.render(h(OfflineAvailabilityScreen)));
    expect(region()).toBeUndefined();
    const box = container.querySelector('textarea')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(box, 'A fourth note');
      box.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => { [...container.querySelectorAll('button')].find((button) => button.textContent === 'Save note on this phone')!.click(); });
    expect(region()).toBeDefined();
    await act(async () => root.render(h(OfflineAvailabilityScreen)));
    expect(announce).toHaveBeenCalledTimes(1);
    expect(announce).toHaveBeenCalledWith(FULL);
  });

  it.each([[0, '0 B'], [512, '512 B'], [1_000, '1.0 KB'], [2_100_000, '2.1 MB'], [3_000_000_000, '3.0 GB'], [NaN, '0 B']])('formats %s as %s', (bytes, expected) => {
    expect(storageSize(bytes as number)).toBe(expected);
  });

  it('keeps the named internal terms out of member-facing source', () => {
    for (const path of ['../../app/sign-in.tsx', '../components/EmailAuthScreen.tsx',
      '../../app/mfa-challenge.tsx', '../../app/(tabs)/account.tsx', './OfflineAvailabilityScreen.tsx']) {
      const source = readFileSync(new URL(path, import.meta.url), 'utf8');
      expect(source).not.toMatch(/provisioned account|instruments are not operative|Authenticator setup key|authentication level|current RLS checks|E\.164|Offline availability|\} bytes/);
    }
  });
});
