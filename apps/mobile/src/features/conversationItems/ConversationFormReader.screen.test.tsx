// @vitest-environment jsdom
import { act, createElement as h, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// #15990: Read submitted form says that the form was signed and when, and
// writes its dates as the review step does.
const port = vi.hoisted(() => ({ language: 'en' as 'en' | 'es', read: vi.fn(), typedName: vi.fn() }));
vi.mock('react-native', () => import('../../testing/reactNativeStandIn'));
vi.mock('../../components/ui', () => import('../../testing/uiStandIn'));
vi.mock('../../components/Text', async () => ({ Text: (await import('../../testing/reactNativeStandIn')).Text }));
vi.mock('../../components/BottomSheet', () => ({ BottomSheet: ({ children }: { children: ReactNode }) => h('div', { role: 'dialog' }, children) }));
vi.mock('../../state/AppProvider', () => ({ useApp: () => ({ session: { user: { id: 'member-a' } }, memberLanguage: port.language }) }));
vi.mock('../../theme/ThemeProvider', () => ({ useTheme: () => ({ destructive: '#990000', foreground: '#111111', mutedForeground: '#555555' }) }));
vi.mock('../../services/supabase', () => ({ getSupabaseClient: () => null, createCapturedSessionRpcClient: () => null }));
vi.mock('../../services/memberForms', async (original) => ({
  ...(await original() as typeof import('../../services/memberForms')),
  loadSharedFormForReading: port.read, loadTypedSignatureName: port.typedName,
}));

import { groupMoment } from '../../lib/evidenceTimestamp';
import { nativeUiText } from '../../lib/nativeUiCopy';
import { MemberFileOpeningError } from '../../../../../src/lib/memberFileOpening.js';
import { getExposed, press, render, type Rendered } from '../../testing/reactNativeStandIn';
import { formTemplateFromRow } from '../../services/memberForms';
import { ConversationFormReader } from './ConversationFormReader';

const AT = '2026-12-24T12:12:00Z';
const template = formTemplateFromRow({
  key: 'grievance', version: 1, label_en: 'Issue', active: true, available_to_start: true, is_platform_seed: true, organization_id: null,
  field_schema: { steps: [{ title: 'What happened', fields: [{ key: 'day', type: 'date', label: 'Day' }, { key: 'note', type: 'text', label: 'Note' }] }] },
});
let screen: Rendered | null = null;
beforeEach(() => { port.read.mockReset(); port.typedName.mockReset(); });
afterEach(async () => { await screen?.unmount(); screen = null; });

async function settle() {
  await act(async () => { await Promise.resolve(); await Promise.resolve(); });
}

async function open(form: Record<string, unknown>, own = true, day = '2026-12-22'): Promise<string> {
  port.read.mockResolvedValue({ form: { id: 'form-1', status: 'submitted', ...form }, template, answers: { day, note: '2026-12-22' } });
  screen = await render(h(ConversationFormReader, { formID: 'form-1', own, onClose: () => {} }));
  await settle();
  return screen.container.textContent ?? '';
}

describe.each(['en', 'es'] as const)('a sent form, read again in %s', (language: 'en' | 'es') => {
  const t = nativeUiText(language);
  const when = groupMoment(AT, 'America/New_York', language === 'es' ? 'es-US' : 'en-US') ?? '';
  const UNREAD = t('Whether the signature was drawn or typed could not be checked right now.');
  beforeEach(() => { port.language = language; });

  it('says Signed with date, time and zone for a drawn signature', async () => {
    port.typedName.mockResolvedValue(null);
    const text = await open({ signedAt: AT });
    expect(text).toContain(t('Signed {when}', { when }));
    expect(text).not.toContain(t('Signed {when}. Typed name: “{name}”.', { when, name: '' }).slice(0, -4));
    expect(text).not.toContain(UNREAD);
    expect(port.typedName).toHaveBeenCalledWith('form-1', 'member-a');
  });

  it('adds the name the worker typed', async () => {
    port.typedName.mockResolvedValue('Hoa Dinh');
    expect(await open({ signedAt: AT })).toContain(t('Signed {when}. Typed name: “{name}”.', { when, name: 'Hoa Dinh' }));
  });

  it.each<[string, () => Promise<undefined>]>([
    ['gives no answer', () => Promise.reject(new Error('offline'))],
    ['does not name the signature', () => Promise.resolve(undefined)],
  ])('keeps Signed and says so when the server %s', async (_case: string, answer: () => Promise<undefined>) => {
    port.typedName.mockImplementation(answer);
    const text = await open({ signedAt: AT });
    expect(text).toContain(t('Signed {when}', { when }));
    expect(text).toContain(UNREAD);
  });

  it('says nothing about a signature the form does not have, nor to another reader', async () => {
    const signed = language === 'es' ? 'Firmado' : 'Signed';
    expect(await open({})).not.toContain(signed);
    await screen?.unmount();
    expect(await open({ signedAt: AT }, false)).not.toContain(signed);
    expect(port.typedName).not.toHaveBeenCalled();
  });

  it('writes a date answer as the review step does, and leaves text and an unreadable date as they are', async () => {
    const text = await open({});
    expect(text).toContain(language === 'es' ? '22 dic 2026' : 'Dec 22, 2026');
    // The note is text, although it looks like a date.
    expect(text.split('2026-12-22')).toHaveLength(2);
    await screen?.unmount();
    expect(await open({}, true, 'next week')).toContain('next week');
  });

  // #15959: read by somebody else, the form's member gets an entry first.
  it('says when the opening could not be written, with Retry, and when it was refused, without', async () => {
    port.read.mockRejectedValueOnce(new MemberFileOpeningError('unrecorded')).mockRejectedValueOnce(new MemberFileOpeningError('refused'));
    screen = await render(h(ConversationFormReader, { formID: 'form-1', onClose: () => {} }));
    await settle();
    expect(port.read).toHaveBeenLastCalledWith('form-1', 'member-a', language, false);
    expect(screen.container.textContent).toContain(t('This form did not open, because the opening could not be written to the worker’s access history. Try again.'));
    await press(getExposed(screen.container, t('Retry')));
    await settle();
    expect(screen.container.textContent).toContain(t('This form did not open, because you do not have access to it.'));
    expect(screen.container.textContent).not.toContain(t('Retry'));
  });

  it('says that the form has no union yet and where a co-signer can read it, without Retry', async () => {
    port.read.mockRejectedValueOnce(new MemberFileOpeningError('unionless'));
    screen = await render(h(ConversationFormReader, { formID: 'form-1', onClose: () => {} }));
    await settle();
    expect(screen.container.textContent).toContain(t('This form did not open, because no union is recorded for it. If the worker has not sent it yet, that happens when they send it. If you co-signed it, you can read it under Forms.'));
    expect(screen.container.textContent).not.toContain(t('Retry'));
  });
});
