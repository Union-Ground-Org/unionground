// @vitest-environment jsdom
// REQ-UNIONGROUND-STEWARD-MEMBER-CONTACT-LOG-PHONES-20261219 (#14782): the
// website's member contact log (#14668) on the phone case screen. The stand-in
// backend answers list_member_contact_log and save_chapter_contact_log; the card
// lists entries with who logged them, logs a contact with contact kind member,
// says when the reader may only read, says a refusal and the shared demo's
// practice answer in plain words, and never logs twice after a lost answer.
// #14894 line 3: the save waits for its answer (no read deadline), and the
// form's date and zone follow the group clock until the steward edits them.
import { act, createElement as h } from 'react';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AccessibilityInfo, exposedNames, getExposed, press, render, type, type Rendered } from '../testing/reactNativeStandIn';
import { stubSessionWriter } from '../testing/stubSessionWriter';
import { nativeUiText } from '../lib/nativeUiCopy';

type Answer = { data: unknown; error: unknown; status?: number };
const backend = vi.hoisted(() => ({
  language: 'en' as 'en' | 'es',
  calls: [] as { name: string; args: Record<string, unknown> }[],
  answers: new Map<string, (args: Record<string, unknown>) => Answer | Promise<Answer>>(),
  // The form's date field and zone picker as last drawn.
  field: null as null | { value: Date; timeZone: string; onChange: (value: Date) => void },
  picker: null as null | { value: string; onChange: (value: string) => void },
}));
// The reader's group clock: Eastern until the group's own zone arrives.
const clock = vi.hoisted(() => {
  const listeners = new Set<() => void>();
  const store = {
    zone: 'America/New_York',
    get: () => store.zone,
    subscribe: (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
    set: (zone: string) => { store.zone = zone; listeners.forEach((listener) => listener()); },
  };
  return store;
});

vi.mock('react-native', () => import('../testing/reactNativeStandIn'));
vi.mock('expo-crypto', () => ({ randomUUID: () => 'key-1' }));
vi.mock('../state/AppProvider', () => ({ useApp: () => ({}) }));
vi.mock('../components/Text', () => import('../testing/reactNativeStandIn'));
vi.mock('../components/ui', () => import('../testing/uiStandIn'));
vi.mock('../components/LengthCounter', () => ({ LengthCounter: () => null }));
vi.mock('../components/DateTimeField', () => ({
  DateTimeField: (props: { label: string; value: Date; timeZone: string; onChange: (value: Date) => void }) => {
    backend.field = props;
    return h('span', null, props.label);
  },
}));
vi.mock('./NativeGroupTimeZones', () => ({
  ZonePicker: (props: { pickerLabel: string; value: string; onChange: (value: string) => void }) => {
    backend.picker = props;
    return h('span', null, props.pickerLabel);
  },
}));
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => new Proxy({}, { get: () => '#123456' }) }));
vi.mock('../lib/useSessionViewerTimeZone', async () => {
  const { useSyncExternalStore } = await import('react');
  return { useSessionViewerTimeZone: () => ({ viewerZone: useSyncExternalStore(clock.subscribe, clock.get) }) };
});
vi.mock('../lib/useNativeUi', async () => {
  const { nativeUiText: text } = await import('../lib/nativeUiCopy');
  return { useNativeUi: () => ({ language: backend.language, t: text(backend.language) }) };
});
vi.mock('../lib/useBusinessWriter', () => {
  const client = {
    rpc: (name: string, args: Record<string, unknown> = {}) => {
      backend.calls.push({ name, args });
      const answer = backend.answers.get(name);
      return Promise.resolve(answer ? answer(args) : { data: null, error: { code: 'XX000', message: 'not answered' } });
    },
  };
  const writer = stubSessionWriter(() => client, 'steward-1');
  return { useBusinessWriter: () => writer };
});
import { contactWords, MemberContactLogCard } from './MemberContactLogCard';

const NOW = new Date('2026-12-19T15:00:00Z');
const ENTRY = { id: 'c1', purpose: 'Schedule question', summary: 'Asked about the swap rule.', channel: 'phone', occurredAt: '2026-12-18T14:30:00Z', byYou: false, authorName: 'Jordan Rivera', caseReference: 'GR-2026-1' };
let contacts: Record<string, unknown>[] = [];
let canLog = true;
let view: Rendered | null = null;
const settle = () => act(async () => { for (let i = 0; i < 6; i += 1) await Promise.resolve(); });
const text = () => view?.container.textContent ?? '';
const callsTo = (name: string) => backend.calls.filter((call) => call.name === name);
const show = async () => {
  view = await render(h(MemberContactLogCard, { memberID: 'member-9', caseID: 'case-1', caseReference: 'GR-2026-1', now: () => NOW }));
  await settle();
};

beforeEach(() => {
  contacts = [ENTRY];
  canLog = true;
  backend.answers.set('list_member_contact_log', () => ({ data: { canLog, contacts }, error: null }));
  backend.answers.set('save_chapter_contact_log', (args) => {
    contacts = [{ id: 'c2', purpose: args.p_purpose, summary: args.p_summary, channel: args.p_channel, occurredAt: args.p_occurred_at, byYou: true, authorName: '', caseReference: args.p_case_id ? 'GR-2026-1' : '' }, ...contacts];
    return { data: { id: 'c2' }, error: null };
  });
});
afterEach(async () => {
  await view?.unmount();
  view = null;
  backend.calls.length = 0;
  backend.answers.clear();
  backend.language = 'en';
  backend.field = null;
  backend.picker = null;
  clock.zone = 'America/New_York';
  vi.useRealTimers();
});

describe.each<'en' | 'es'>(['en', 'es'])('the worker contact log on the phone issue screen, in %s', (language) => {
  const t = nativeUiText(language);
  const w = (key: string, values?: Record<string, string | number>) => contactWords(language, key, values);
  const fill = async () => {
    await type(getExposed(view!.container, w('purpose')), 'Overtime follow-up');
    await type(getExposed(view!.container, w('note')), 'Called back about the overtime list.');
  };

  // Record 15752: the server sends no words for a case this reader cannot open.
  it.each<['en' | 'es', string, string]>([
    ['en', 'Contact about an issue', 'The text of this entry is not shown, because you cannot open the issue it is about.'],
    ['es', 'Contacto sobre un asunto', 'El texto de esta entrada no se muestra, porque no puedes abrir el asunto al que se refiere.'],
  ])('says why the words of a contact about a closed-off issue are missing, beside an entry that has its words, in %s', async (language, title, why) => {
    backend.language = language;
    contacts = [ENTRY, { ...ENTRY, id: 'c9', purpose: null, summary: null, outcome: null, textWithheld: true, caseReference: null }];
    await show();
    expect(text().split(title)).toHaveLength(2);
    expect(text().split(why)).toHaveLength(2);
    expect(text()).toContain('Schedule question');
    expect(text()).toContain('Asked about the swap rule.');
    expect(text().indexOf('Asked about the swap rule.')).toBeLessThan(text().indexOf(why));
  });

  it('lists the worker’s contacts with who logged them, then logs one with contact kind worker and the issue link', async () => {
    backend.language = language;
    await show();
    expect(callsTo('list_member_contact_log')[0]?.args).toEqual({ p_member_id: 'member-9' });
    expect(text()).toContain('Schedule question');
    expect(text()).toContain(w('method.phone'));
    expect(text()).toContain('Jordan Rivera');
    expect(text()).toContain(w('linkedCase', { reference: 'GR-2026-1' }));
    expect(text()).toContain(w('audience'));
    await press(getExposed(view!.container, w('method.in_person')));
    await fill();
    await press(getExposed(view!.container, w('save')));
    await settle();
    expect(callsTo('save_chapter_contact_log')[0]?.args).toMatchObject({
      p_contact_id: null, p_contact_kind: 'member', p_channel: 'in_person', p_purpose: 'Overtime follow-up',
      p_summary: 'Called back about the overtime list.', p_subject_user_id: 'member-9', p_case_id: 'case-1', p_archive: false,
    });
    expect(text()).toContain(w('saved'));
    expect(text()).toContain(w('byYou'));
    expect(callsTo('list_member_contact_log')).toHaveLength(2);
  });

  it('asks for a subject and a note before saving, and sends nothing', async () => {
    backend.language = language;
    await show();
    await press(getExposed(view!.container, w('save')));
    expect(text()).toContain(w('purposeRequired'));
    await type(getExposed(view!.container, w('purpose')), 'Subject');
    await press(getExposed(view!.container, w('save')));
    expect(text()).toContain(w('noteRequired'));
    expect(callsTo('save_chapter_contact_log')).toHaveLength(0);
  });

  it('says aloud why a contact was not logged', async () => {
    const said = vi.spyOn(AccessibilityInfo, 'announceForAccessibilityWithOptions');
    backend.language = language;
    await show();
    await press(getExposed(view!.container, w('save')));
    await act(async () => { await new Promise((resolve) => { setTimeout(resolve, 0); }); });
    expect(said.mock.calls.flat().join(' ')).toContain(w('purposeRequired'));
    said.mockRestore();
  });

  it('shows the log without the form to a reader who may not log, and says why', async () => {
    backend.language = language;
    canLog = false;
    await show();
    expect(text()).toContain('Schedule question');
    expect(text()).toContain(w('cannotLog'));
    expect(exposedNames(view!.container)).not.toContain(w('save'));
  });

  it('says a refusal in the committee member’s words and keeps what was typed', async () => {
    backend.language = language;
    backend.answers.set('save_chapter_contact_log', () => ({ data: null, error: { code: '42501', message: 'contact subject is outside this chapter' }, status: 403 }));
    await show();
    await fill();
    await press(getExposed(view!.container, w('save')));
    await settle();
    expect(text()).toContain(w('refusedChapter'));
    expect(getExposed(view!.container, w('purpose')).getAttribute('value') ?? (getExposed(view!.container, w('purpose')) as HTMLInputElement).value).toBe('Overtime follow-up');
  });

  it('says the shared demo only practises', async () => {
    backend.language = language;
    backend.answers.set('save_chapter_contact_log', () => ({ data: null, error: { code: '42501', message: 'shared demo', hint: 'shared-demo-practice-only' }, status: 403 }));
    await show();
    await fill();
    await press(getExposed(view!.container, w('save')));
    await settle();
    expect(text()).toContain(t('Practice only. The demo did not keep this.'));
  });

  it('reads the list again after a lost answer and offers Try again only when the contact is not there', async () => {
    backend.language = language;
    backend.answers.set('save_chapter_contact_log', () => { throw new TypeError('Network request failed'); });
    await show();
    await fill();
    await press(getExposed(view!.container, w('save')));
    await settle();
    expect(callsTo('list_member_contact_log')).toHaveLength(2);
    expect(text()).toContain(w('unconfirmed'));
    expect(exposedNames(view!.container)).toContain(w('retrySave'));
  });

  // #14980: the save's answer was lost and the list could not be read either,
  // so the contact may be saved: say so, keep the note, offer Check again,
  // never Try again, and refuse Save until the list has been read.
  it('says the contact may be saved and offers Check again when the check of the list also fails', async () => {
    backend.language = language;
    let saveCalls = 0;
    backend.answers.set('save_chapter_contact_log', (args) => {
      saveCalls += 1;
      contacts = [{ id: 'c2', purpose: args.p_purpose, summary: args.p_summary, channel: args.p_channel, occurredAt: args.p_occurred_at, byYou: true, authorName: '', caseReference: '' }, ...contacts];
      throw new TypeError('Network request failed');
    });
    await show();
    let listFails = true;
    backend.answers.set('list_member_contact_log', () => (listFails
      ? { data: null, error: { code: '', message: 'Network request failed' } }
      : { data: { canLog, contacts }, error: null }));
    await fill();
    await press(getExposed(view!.container, w('save')));
    await settle();
    expect(text()).toContain(w('uncheckable'));
    expect(exposedNames(view!.container)).toContain(w('checkAgain'));
    expect(exposedNames(view!.container)).not.toContain(w('retrySave'));
    expect((getExposed(view!.container, w('note')) as HTMLTextAreaElement).value).toBe('Called back about the overtime list.');
    await press(getExposed(view!.container, w('save')));
    await settle();
    expect(saveCalls).toBe(1);
    expect(text()).toContain(w('uncheckable'));
    // A note typed while the save was held belongs to a new contact.
    await type(getExposed(view!.container, w('note')), 'Next call, about the roster.');
    listFails = false;
    await press(getExposed(view!.container, w('checkAgain')));
    await settle();
    expect(text()).toContain(w('saved'));
    expect((getExposed(view!.container, w('note')) as HTMLTextAreaElement).value).toBe('Next call, about the roster.');
    expect((getExposed(view!.container, w('purpose')) as HTMLInputElement).value).toBe('');
    expect(exposedNames(view!.container)).not.toContain(w('checkAgain'));
    expect(saveCalls).toBe(1);
  });

  it('keeps the reason after an edit, keeps fields edited while held, and handles Check again failing or finding nothing', async () => {
    backend.language = language;
    backend.answers.set('save_chapter_contact_log', () => { throw new TypeError('Network request failed'); });
    await show();
    let listAnswer: 'fail' | 'ok' = 'fail';
    backend.answers.set('list_member_contact_log', () => (listAnswer === 'fail'
      ? { data: null, error: { code: '', message: 'Network request failed' } }
      : { data: { canLog, contacts }, error: null }));
    await fill();
    await press(getExposed(view!.container, w('save')));
    await settle();
    await type(getExposed(view!.container, w('note')), 'A second, different call.');
    expect(text()).toContain(w('uncheckable'));
    await press(getExposed(view!.container, w('checkAgain')));
    await settle();
    expect(text()).toContain(w('uncheckable'));
    expect(exposedNames(view!.container)).toContain(w('checkAgain'));
    listAnswer = 'ok';
    await press(getExposed(view!.container, w('checkAgain')));
    await settle();
    expect(text()).toContain(w('unconfirmed'));
    expect(exposedNames(view!.container)).toContain(w('retrySave'));
    expect(exposedNames(view!.container)).not.toContain(w('checkAgain'));
    expect((getExposed(view!.container, w('note')) as HTMLTextAreaElement).value).toBe('A second, different call.');
  });
});

// #14894 line 3 (#14919): a save slower than the 20-second
// read deadline is still the save in flight. The card waits for its answer
// and never rereads the list or offers Try again while it may still land.
describe('a slow save', () => {
  it('waits past the read deadline for the answer, logs once and offers no Try again', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    let land: (() => void) | null = null;
    backend.answers.set('save_chapter_contact_log', (args) => new Promise<Answer>((resolve) => {
      land = () => {
        contacts = [{ id: 'c2', purpose: args.p_purpose, summary: args.p_summary, channel: args.p_channel, occurredAt: args.p_occurred_at, byYou: true, authorName: '', caseReference: '' }, ...contacts];
        resolve({ data: { id: 'c2' }, error: null });
      };
    }));
    const w = (key: string) => contactWords('en', key);
    await show();
    await type(getExposed(view!.container, w('purpose')), 'Overtime follow-up');
    await type(getExposed(view!.container, w('note')), 'Called back about the overtime list.');
    await press(getExposed(view!.container, w('save')));
    await settle();
    await act(async () => { vi.advanceTimersByTime(25_000); });
    await settle();
    expect(callsTo('list_member_contact_log')).toHaveLength(1);
    expect(text()).not.toContain(w('unconfirmed'));
    expect(exposedNames(view!.container)).not.toContain(w('retrySave'));
    expect(exposedNames(view!.container)).toContain(w('saving'));
    await act(async () => { land!(); });
    await settle();
    expect(text()).toContain(w('saved'));
    expect(exposedNames(view!.container)).not.toContain(w('retrySave'));
    expect(callsTo('save_chapter_contact_log')).toHaveLength(1);
    expect(callsTo('list_member_contact_log')).toHaveLength(2);
  });
});

// #14894 line 3 (#14919): the group's own zone can arrive
// after the card first draws. The form follows it, as the website's does,
// until the steward edits the time or picks a zone; a picked zone stays
// picked after a save, and a save resets a chosen time.
describe('the form’s zone', () => {
  const w = (key: string) => contactWords('en', key);
  const fillAndSave = async () => {
    await type(getExposed(view!.container, w('purpose')), 'Overtime follow-up');
    await type(getExposed(view!.container, w('note')), 'Called back about the overtime list.');
    await press(getExposed(view!.container, w('save')));
    await settle();
  };

  it('moves to the group’s zone when it arrives after the card first draws', async () => {
    await show();
    expect(backend.field?.timeZone).toBe('America/New_York');
    expect(backend.picker?.value).toBe('America/New_York');
    await act(async () => { clock.set('America/Los_Angeles'); });
    await settle();
    expect(backend.field?.timeZone).toBe('America/Los_Angeles');
    expect(backend.picker?.value).toBe('America/Los_Angeles');
    expect(backend.field?.value.getTime()).toBe(NOW.getTime());
    await fillAndSave();
    expect(callsTo('save_chapter_contact_log')[0]?.args.p_occurred_at).toBe(NOW.toISOString());
    expect(backend.picker?.value).toBe('America/Los_Angeles');
  });

  it('keeps a zone the committee member picked, through a group zone arriving and a save', async () => {
    await show();
    await act(async () => { backend.picker!.onChange('America/Chicago'); });
    await act(async () => { clock.set('America/Los_Angeles'); });
    await settle();
    expect(backend.picker?.value).toBe('America/Chicago');
    expect(backend.field?.timeZone).toBe('America/Chicago');
    await fillAndSave();
    expect(text()).toContain(w('saved'));
    await act(async () => { clock.set('America/Denver'); });
    await settle();
    expect(backend.picker?.value).toBe('America/Chicago');
  });

  it('keeps a chosen time until a save, then follows the group clock again', async () => {
    const chosen = new Date('2026-12-19T13:15:00Z');
    await show();
    await act(async () => { backend.field!.onChange(chosen); });
    await act(async () => { clock.set('America/Los_Angeles'); });
    await settle();
    expect(backend.field?.timeZone).toBe('America/New_York');
    expect(backend.field?.value.getTime()).toBe(chosen.getTime());
    await fillAndSave();
    expect(callsTo('save_chapter_contact_log')[0]?.args.p_occurred_at).toBe(chosen.toISOString());
    expect(backend.field?.value.getTime()).toBe(NOW.getTime());
    await act(async () => { clock.set('America/Denver'); });
    await settle();
    expect(backend.field?.timeZone).toBe('America/Denver');
    expect(backend.picker?.value).toBe('America/Denver');
  });
});

describe('when the read is not installed on the server yet', () => {
  it('shows no card at all', async () => {
    backend.answers.set('list_member_contact_log', () => ({ data: null, error: { code: 'PGRST202', message: 'Could not find the function' } }));
    await show();
    expect(text()).toBe('');
  });
});

describe('who sees the card on the issue screen', () => {
  it('mounts only for the issue’s own committee member or a campaign lead, never on the reader’s own issue', () => {
    const screen = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), '../../app/issue/[id].tsx'), 'utf8');
    expect(screen).toContain("{(stewardTools || coordinatorAccess) && detail && item.ownerID && item.ownerID !== userID ? (");
    expect(screen).toContain('<MemberContactLogCard key={`contacts-${authorizationGeneration}`} memberID={item.ownerID} caseID={item.id} caseReference={item.reference} />');
  });
});
