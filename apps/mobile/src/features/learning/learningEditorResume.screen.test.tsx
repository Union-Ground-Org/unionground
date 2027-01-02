// @vitest-environment jsdom
import type { useSessionViewerTimeZone } from '../../lib/useSessionViewerTimeZone';
import { noteResumeDraftReadFailure } from '../../lib/resumeDraftHolder';
import { act, createElement as h } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Alert, exposedNames, getExposed, press, render, setPlatform, type, type Rendered } from '../../testing/reactNativeStandIn';
import {
  boot, harnessApp, leaveChapter, leaveOrganization, mfa, otherAccount, refuseRead, restore, signIn, signOut, unconfirmReads, type StaffKind,
} from '../../testing/retainedDraftHarness';

// #9240 pull request B (design R-9240D, row B): the phone's learning editor
// keeps unsent work through a session check on the shared draft hook
// (src/lib/retainedDraft.ts), as the quick capture and invitation adopters do
// (src/lib/retainedDraftAdopters.screen.test.tsx). The host unmounts the
// manager through the check, as both real hosts do (Account closes it while its
// administration read is pending; the Rights screen sits behind FeatureScreen's
// dashboard gate), so every return is a remount with fresh reads. Each case
// runs on iPhone and Android, for a chapter officer (chapter content) and a
// chapterless platform owner (platform content).

type Raw = Record<string, unknown>;
type SessionClock = ReturnType<typeof useSessionViewerTimeZone>;
// A named alias: the security scanner cannot parse `typeof import()` inside a call's type arguments.
type LearningContentModule = typeof import('../../services/learningContent');
type ReadDeadlineModule = typeof import('../../lib/readDeadline');
type Gate = { promise: Promise<void>; open: () => void };
const held: Gate[] = [];
const gate = (): Gate => {
  let open!: () => void;
  const promise = new Promise<void>((done) => { open = done; });
  const made = { promise, open };
  held.push(made);
  return made;
};

const server = vi.hoisted(() => ({
  staff: 'chapter' as 'chapter' | 'chapterless',
  items: [] as Raw[],
  policies: {} as Record<string, { quotesEnabled: boolean; lessonsEnabled: boolean; selectedIds: string[] | null; revision: number }>,
  readGate: null as Promise<void> | null,
  writeGate: null as Promise<void> | null,
  failNext: null as unknown,
  // What the next reads of the list answer instead of the list.
  listFails: null as unknown,
  loseNext: false,
  // #16114: the next create never reaches the server and is not answered.
  dropNext: false,
  contentWrites: [] as Raw[],
  policyWrites: [] as Raw[],
  transitions: 0,
  // What publishing and scheduling sent; the group clock when it is not the held one.
  windows: [] as { action: string; startsAt: Date | null; endsAt: Date | null }[],
  clock: null as SessionClock | null,
  clockAttempt: 0,
  language: 'en' as 'en' | 'es',
  created: 0,
  attempts: 0,
  // A shorter read deadline for the slow-save rows only (record 15068): the
  // saves no longer use it, so those rows would fail only on the old code.
  deadlineMs: null as number | null,
  setOptions: vi.fn<(options: { gestureEnabled: boolean }) => void>(),
}));

vi.mock('../../lib/useSessionViewerTimeZone', async () => {
  const { heldClock } = await import('../../testing/heldClock');
  return { useSessionViewerTimeZone: (attempt = 0) => { server.clockAttempt = attempt; return server.clock ?? heldClock; } };
});
vi.mock('react-native', () => import('../../testing/reactNativeStandIn'));
vi.mock('../../lib/readDeadline', async (original) => {
  const actual = await original<ReadDeadlineModule>();
  return { ...actual, withReadDeadline: <T,>(request: Promise<T>, ms?: number) => actual.withReadDeadline(request, server.deadlineMs ?? ms) };
});
// The shared StateMessage with its action (Try again), as the real one draws it.
vi.mock('../../components/ui', async () => {
  const standIn = await import('../../testing/uiStandIn');
  const { createElement, Fragment } = await import('react');
  return { ...standIn, StateMessage: (props: { title: string; body?: string; loading?: boolean; action?: unknown }) =>
    createElement(Fragment, null, createElement(standIn.StateMessage, props), props.action as never) };
});
vi.mock('../../state/AppProvider', async () => {
  const { appProviderStandIn } = await import('../../testing/retainedDraftHarness');
  return { useApp: () => (server.language === 'es' ? { ...appProviderStandIn.useApp(), memberLanguage: 'es' } : appProviderStandIn.useApp()) };
});
vi.mock('expo-router', () => ({ useIsFocused: () => true, useNavigation: () => ({ setOptions: server.setOptions }) }));
vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
// Attempt keys only need to differ from each other.
vi.mock('expo-crypto', () => ({ randomUUID: () => { server.attempts += 1; return `attempt-${server.attempts}`; } }));
vi.mock('expo-secure-store', () => ({ getItemAsync: vi.fn(async () => null), setItemAsync: vi.fn(async () => undefined), deleteItemAsync: vi.fn(async () => undefined) }));
vi.mock('../../theme/ThemeProvider', () => ({ useTheme: () => new Proxy({}, { get: () => '#123456' }) }));
vi.mock('../../services/haptics', () => ({ haptics: { success: vi.fn(async () => undefined), select: vi.fn(), warning: vi.fn(), impact: vi.fn() } }));
vi.mock('../../services/supabase', () => ({
  createCapturedSessionRpcClient: vi.fn(),
  getSupabaseClient: vi.fn(),
  captureSessionWriter: () => ({ client: async () => ({ rpc: async () => ({ data: { released: false } }) }) }),
}));
// The governed learning RPCs, answered as the server answers them: content and
// policy saves are revision-guarded, a content create is not keyed.
vi.mock('../../services/learningContent', async (original) => {
  const actual = await original<LearningContentModule>();
  const { normalizeLearningItem } = await import('../../lib/learningContentModel');
  const read = async () => { if (server.readGate) await server.readGate; };
  const write = async () => {
    if (server.writeGate) await server.writeGate;
    if (server.failNext) { const error = server.failNext; server.failNext = null; throw error; }
  };
  const lost = () => { if (server.loseNext) { server.loseNext = false; throw new TypeError('Network request failed'); } };
  const api = {
    getPolicy: async () => { await read(); return { canManage: server.staff === 'chapter', isPlatformOwner: server.staff === 'chapterless' }; },
    getWorkspace: async ({ scope }: { scope: string }) => {
      await read();
      if (server.listFails) throw server.listFails;
      return { items: server.items.filter((item) => item.scope === scope).map((item) => normalizeLearningItem(item)!), hasMore: false, policy: server.policies[scope] };
    },
    listChoices: async () => ({ items: [], hasMore: false }),
    getHistory: async () => ({ items: [], hasMore: false }),
    saveContent: async ({ form }: { form: Raw }) => {
      server.contentWrites.push(form);
      await write();
      if (server.dropNext) { server.dropNext = false; throw new TypeError('Network request failed'); }
      const current = form.id ? server.items.find((item) => item.id === form.id) : undefined;
      if (current && current.revision !== form.revision) throw new actual.LearningRequestError('conflict', 'save_learning_content_refused');
      server.created += current ? 0 : 1;
      const saved: Raw = {
        ...(current ?? { id: `a1b2c3d4-0000-4000-8000-0000000001${String(server.created).padStart(2, '0')}`, organization_id: form.scope === 'platform' ? null : 'org-a', chapter_id: form.scope === 'chapter' ? 'chapter-a' : null }),
        scope: form.scope, kind: form.kind, locale: form.locale, locale_state: form.locale_state, title: String(form.title).trim(), body: String(form.body).trim(),
        source: form.source, rights_note: form.rights_note, review_note: form.review_note, audience: form.audience, status: 'draft', priority: 0,
        revision: Number(current?.revision ?? 0) + 1,
      };
      server.items = [...server.items.filter((item) => item.id !== saved.id), saved];
      lost();
      return normalizeLearningItem(saved)!;
    },
    savePolicy: async (change: { scope: string; quotesEnabled: boolean; lessonsEnabled: boolean; selectedIds: string[] | null; expectedRevision: number }) => {
      server.policyWrites.push(change);
      await write();
      const current = server.policies[change.scope]!;
      if (current.revision !== change.expectedRevision) throw new actual.LearningRequestError('conflict', 'save_learning_policy_refused');
      server.policies[change.scope] = { quotesEnabled: change.quotesEnabled, lessonsEnabled: change.lessonsEnabled, selectedIds: change.selectedIds, revision: current.revision + 1 };
      lost();
      return server.policies[change.scope];
    },
    transition: async ({ action, startsAt, endsAt }: (typeof server.windows)[number]) => { server.transitions += 1; server.windows.push({ action, startsAt, endsAt }); await write(); throw new actual.LearningRequestError('conflict', 'transition_learning_content_refused'); },
    setHomeHidden: async () => false,
  };
  return { ...actual, learningApiForSession: () => api };
});

const { LearningContentManager } = await import('./LearningContentManager');
const { LearningRequestError } = await import('../../services/learningContent');
const { learningCopy } = await import('../../lib/learningContentCopy');
const { useApp } = await import('../../state/AppProvider');
const copy = learningCopy('en');

const HELD_LOADING = 'Loading your work';
const UNCERTAIN = 'We could not confirm this draft was saved.';
const ITEM_STALE = 'This item changed while you were away.';
const POLICY_STALE = 'These settings changed while you were away.';

function itemRow(scope: string, overrides: Raw = {}): Raw {
  return {
    id: `a1b2c3d4-0000-4000-8000-00000000000${scope === 'chapter' ? 'a' : scope === 'organization' ? 'b' : 'c'}`,
    scope, organization_id: scope === 'platform' ? null : 'org-a', chapter_id: scope === 'chapter' ? 'chapter-a' : null,
    kind: 'quote', locale: 'en', locale_state: 'reviewed', title: 'Reviewed writing', body: 'Original writing.', source: 'Original authored writing',
    rights_note: 'Author permits reuse.', review_note: 'Reviewed.', audience: 'all', status: 'draft', priority: 0, revision: 3, ...overrides,
  };
}

// The host closes the manager for any mode but signed in, as both real hosts do.
const onClose = vi.fn();
function Host() {
  const { mode, dashboard } = useApp();
  return mode === 'authenticated' && dashboard ? h(LearningContentManager, { onClose, origin: 'account' }) : null;
}

const UNCHECKED = 'Your saved work could not be checked. Check your connection and try again.';
let view: Rendered | null = null;
async function settle() {
  for (let round = 0; round < 16; round += 1) await act(async () => { await Promise.resolve(); await Promise.resolve(); });
}
async function show() { await view!.rerender(h(Host)); await settle(); }
async function check() { boot(); await show(); restore(); await show(); }
const control = (label: string) => view!.container.querySelector<HTMLElement>(`[aria-label="${label}"]`);
const input = (label: string) => view!.container.querySelector<HTMLInputElement | HTMLTextAreaElement>(`[aria-label="${label}"]`);
const text = () => view!.container.textContent ?? '';
const disabled = (label: string) => control(label)?.getAttribute('aria-disabled') === 'true';
const contentScope = (staff: StaffKind) => (staff === 'chapter' ? 'chapter' : 'platform');
type AlertButton = { text: string; onPress?: () => void };
const alertWith = (run: (buttons: AlertButton[]) => void) => vi.spyOn(Alert, 'alert')
  .mockImplementation(((...args: unknown[]) => { run((args[2] ?? []) as AlertButton[]); }) as typeof Alert.alert);
const alertDiscards = () => alertWith((buttons) => { buttons.find((button) => button.text === copy.discard)?.onPress?.(); });

beforeEach(() => {
  server.items = [itemRow('chapter'), itemRow('organization'), itemRow('platform')];
  server.policies = {
    chapter: { quotesEnabled: true, lessonsEnabled: true, selectedIds: null, revision: 1 },
    organization: { quotesEnabled: true, lessonsEnabled: true, selectedIds: null, revision: 1 },
    platform: { quotesEnabled: true, lessonsEnabled: true, selectedIds: null, revision: 1 },
  };
  server.readGate = null; server.writeGate = null; server.failNext = null; server.loseNext = false; server.dropNext = false; server.listFails = null;
  server.windows = []; server.clock = null; server.language = 'en';
  server.contentWrites = []; server.policyWrites = []; server.transitions = 0; server.created = 0; server.deadlineMs = null;
  vi.clearAllMocks();
});
afterEach(async () => {
  for (const left of held.splice(0)) left.open();
  await view?.unmount();
  view = null;
  vi.restoreAllMocks();
  setPlatform('ios');
});

type Editor = {
  name: string;
  open: () => Promise<void>;
  // The baseline the editor shows with nothing held.
  blank: string;
  // A content create is not keyed: its lost answer is an unknown outcome.
  create: boolean;
};
const EDITORS: Editor[] = [
  { name: 'a new quote', open: async () => { await press(getExposed(view!.container, copy.newQuote)); await settle(); }, blank: '', create: true },
  { name: 'a saved item', open: async () => { await press(getExposed(view!.container, copy.editLabel('Reviewed writing'))); await settle(); }, blank: 'Reviewed writing', create: false },
];
const TYPED = 'Unfinished quote / borrador ñ';
const TYPED_BODY = 'Every word typed by the editor.';

describe.each(EDITORS)('the learning editor keeps $name through a session check', (editor) => {
  describe.each<['ios' | 'android', StaffKind]>([['ios', 'chapter'], ['ios', 'chapterless'], ['android', 'chapter'], ['android', 'chapterless']])('on %s for a %s officer', (platform, staff) => {
    const title = () => input(copy.fields.title);
    beforeEach(async () => {
      setPlatform(platform);
      signIn(staff); server.staff = staff;
      view = await render(h(Host));
      await settle();
      await editor.open();
      await type(getExposed(view.container, copy.fields.title), TYPED);
      await type(getExposed(view.container, copy.quoteBodyLabel), TYPED_BODY);
      expect(title()?.value).toBe(TYPED);
    });

    it('1. reopens the same editor for the same person with the exact text, unsent', async () => {
      await check();
      expect(title()?.value).toBe(TYPED);
      expect(input(copy.quoteBodyLabel)?.value).toBe(TYPED_BODY);
      expect(title()?.disabled).toBe(false);
      expect(server.contentWrites).toHaveLength(0);
      expect(server.items.filter((item) => item.scope === contentScope(staff))).toHaveLength(1);
    });

    it('2. shows nothing held while the fresh reads are pending', async () => {
      boot(); await show();
      const read = gate(); server.readGate = read.promise;
      restore(); await show();
      expect(title()).toBeNull();
      expect(text()).not.toContain(TYPED);
      server.readGate = null; read.open(); await settle();
      expect(title()?.value).toBe(TYPED);
    });

    it('3. starts another account blank, and the first person blank after it', async () => {
      boot(); await show();
      otherAccount(); await show();
      expect(title()).toBeNull();
      expect(text()).not.toContain(TYPED);
      await editor.open();
      expect(title()?.value).toBe(editor.blank);
      boot(); await show();
      signIn(staff); await show();
      expect(text()).not.toContain(TYPED);
      await editor.open();
      expect(title()?.value).toBe(editor.blank);
    });

    it.each(['chapter', 'organization'])('4. starts blank after the officer leaves the %s', async (left) => {
      boot(); await show();
      if (left === 'chapter') leaveChapter(); else leaveOrganization();
      await show();
      restore(); await show();
      expect(text()).not.toContain(TYPED);
      await editor.open();
      expect(title()?.value).toBe(editor.blank);
    });

    it('5. retires the work after an authoritative refusal of the access reads', async () => {
      boot(); await show();
      refuseRead();
      restore(); await show();
      expect(text()).not.toContain(TYPED);
      await editor.open();
      expect(title()?.value).toBe(editor.blank);
    });

    it.each(['sign-out', 'MFA challenge'])('6. retires the work on a %s', async (change) => {
      if (change === 'sign-out') signOut(); else mfa();
      await show();
      restore(); await show();
      expect(text()).not.toContain(TYPED);
      await editor.open();
      expect(title()?.value).toBe(editor.blank);
    });

    it('7. keeps a save in flight locked through the check, written once; once it lands the list shows it', async () => {
      const write = gate(); server.writeGate = write.promise;
      await press(getExposed(view!.container, copy.saveDraft));
      expect(server.contentWrites).toHaveLength(1);
      await check();
      expect(title()?.value).toBe(TYPED);
      expect(title()?.disabled).toBe(true);
      expect(disabled(copy.saveDraft)).toBe(true);
      await press(getExposed(view!.container, copy.saveDraft));
      expect(server.contentWrites).toHaveLength(1);
      server.writeGate = null; write.open(); await settle();
      expect(title()).toBeNull();
      expect(control(copy.editLabel(TYPED))).not.toBeNull();
      await check();
      expect(title()).toBeNull();
      expect(server.contentWrites).toHaveLength(1);
    });

    it('8. returns a definite failure as editable, with its message, through the check', async () => {
      server.failNext = new LearningRequestError('invalid', 'save_learning_content_refused');
      await press(getExposed(view!.container, copy.saveDraft)); await settle();
      expect(text()).toContain(copy.invalid);
      await check();
      expect(title()?.value).toBe(TYPED);
      expect(title()?.disabled).toBe(false);
      expect(text()).toContain(copy.invalid);
      expect(server.contentWrites).toHaveLength(1);
    });

    it('8b. keeps the words when a demo visitor\'s save was practice (#16388)', async () => {
      server.failNext = new LearningRequestError('forbidden', 'save_learning_content_refused', { status: 403, cause: { code: '42501', message: 'Practice only', details: null, hint: 'shared-demo-practice-only' } });
      await press(getExposed(view!.container, copy.saveDraft)); await settle();
      expect(title()?.value).toBe(TYPED);
      expect(title()?.disabled).toBe(false);
      expect(text()).toContain('Practice only. The demo did not keep this.');
      await check();
      expect(title()?.value).toBe(TYPED);
    });

    it('9. never saves again on its own; a lost answer to a create stays locked with Discard until a deliberate Save again', async () => {
      server.loseNext = true;
      // The answer is lost while the manager is closed for the session check.
      const write = gate(); server.writeGate = write.promise;
      await press(getExposed(view!.container, copy.saveDraft));
      boot(); await show();
      server.writeGate = null; write.open(); await settle();
      restore(); await show();
      expect(title()?.value).toBe(TYPED);
      expect(server.contentWrites).toHaveLength(1);
      if (!editor.create) {
        // An update carries its revision, so it cannot make a copy. This one
        // landed: the fresh item carries the text, the editor follows it, and
        // there is nothing left to send.
        expect(title()?.disabled).toBe(false);
        expect(text()).not.toContain(copy.failed);
        expect(disabled(copy.saveDraft)).toBe(true);
        return;
      }
      expect(title()?.disabled).toBe(true);
      expect(text()).toContain(UNCERTAIN);
      expect(control(copy.discard)).not.toBeNull();
      // It had landed: Save again looks first, finds it and sends nothing (#16114).
      await press(getExposed(view!.container, 'Save again')); await settle();
      expect(server.contentWrites).toHaveLength(1);
      expect(server.created).toBe(1);
      expect(text()).toContain(copy.foundSaved(TYPED));
      expect(title()?.value).toBe(TYPED);
      expect(title()?.disabled).toBe(false);
    });

    it.each(['editing', 'failed', 'unknown'])('10. discards the work in the %s state', async (state) => {
      if (state === 'unknown' && !editor.create) return;
      if (state === 'failed') server.failNext = new LearningRequestError('invalid', 'save_learning_content_refused');
      if (state === 'unknown') server.dropNext = true;
      if (state !== 'editing') { await press(getExposed(view!.container, copy.saveDraft)); await settle(); }
      alertDiscards();
      if (state === 'unknown') await press(getExposed(view!.container, copy.discard));
      else await press(getExposed(view!.container, copy.backToList));
      await settle();
      expect(text()).not.toContain(TYPED);
      await check();
      if (state === 'unknown') {
        // That create never arrived: nothing is held, and the list has no copy.
        expect(title()).toBeNull();
        expect(control(copy.editLabel(TYPED))).toBeNull();
      } else {
        expect(text()).not.toContain(TYPED);
      }
      if (state !== 'unknown' || !control(copy.fields.title)) await editor.open();
      expect(title()?.value).toBe(editor.blank);
      expect(title()?.disabled).toBe(false);
    });

    it('11. keeps the back and edge guards: the swipe stays off and Back asks before discarding the restored work', async () => {
      const asked = alertWith(() => undefined);
      server.setOptions.mockClear();
      await check();
      expect(server.setOptions).toHaveBeenCalledWith({ gestureEnabled: false });
      await press(getExposed(view!.container, copy.backToList));
      expect(asked).toHaveBeenCalledWith(copy.discardTitle, undefined, expect.any(Array));
      expect(title()?.value).toBe(TYPED);
    });

    it('12. while the provider\'s reads are unconfirmed only the held text waits; the failure line and Back stay', async () => {
      server.failNext = new LearningRequestError('invalid', 'save_learning_content_refused');
      await press(getExposed(view!.container, copy.saveDraft)); await settle();
      unconfirmReads(); await show();
      expect(title()).toBeNull();
      expect(text()).not.toContain(TYPED);
      expect(text()).toContain(HELD_LOADING);
      expect(text()).toContain(copy.invalid);
      expect(control(copy.backToList)).not.toBeNull();
      await act(async () => { noteResumeDraftReadFailure({ status: 0 }); }); await show();
      expect(text()).toContain(UNCHECKED);
      expect(text()).not.toContain(HELD_LOADING);
      restore(); await show();
      expect(title()?.value).toBe(TYPED);
    });
  });
});

describe.each<'ios' | 'android'>(['ios', 'android'])('the learning editor\'s targets and live state on %s', (platform) => {
  const title = () => input(copy.fields.title);
  beforeEach(() => { setPlatform(platform); server.staff = 'chapter'; });

  it('explains the key-point and topic limits through the fifth entry', async () => {
    signIn('chapter');
    const language = platform === 'ios' ? 'en' : 'es';
    harnessApp().memberLanguage = language;
    const localized = learningCopy(language);
    view = await render(h(Host)); await settle();
    await press(getExposed(view.container, localized.newLesson)); await settle();
    for (const add of [localized.addBullet, localized.addTopic]) {
      expect(text()).toContain(language === 'en' ? 'Up to 5 entries.' : 'Hasta 5 elementos.');
      for (let count = 0; count < 5; count += 1) await press(getExposed(view.container, add));
      expect(text()).toContain(language === 'en' ? '5 of 5 entries added.' : '5 de 5 elementos agregados.');
      expect(exposedNames(view.container)).not.toContain(add);
    }
  });

  it('returns an organization draft to the organization scope and never shows it in the campaign scope', async () => {
    signIn('chapter', { organizationAdmin: true });
    view = await render(h(Host)); await settle();
    await press(getExposed(view.container, copy.scope.organization)); await settle();
    await press(getExposed(view.container, copy.newQuote)); await settle();
    await type(getExposed(view.container, copy.fields.title), TYPED);
    await check();
    expect(title()?.value).toBe(TYPED);
    expect(text()).toContain(copy.newItemTitle(copy.kind.quote));
    alertDiscards();
    // Leaving with Back keeps nothing behind for the chapter's own new quote.
    await press(getExposed(view.container, copy.backToList)); await settle();
    await press(getExposed(view.container, copy.scope.chapter)); await settle();
    await press(getExposed(view.container, copy.newQuote)); await settle();
    expect(title()?.value).toBe('');
  });

  it('keeps a held edit of an item that changed during the check, says so, and never saves over the newer revision', async () => {
    signIn('chapter');
    view = await render(h(Host)); await settle();
    await press(getExposed(view.container, copy.editLabel('Reviewed writing'))); await settle();
    await type(getExposed(view.container, copy.fields.title), TYPED);
    boot(); await show();
    server.items = server.items.map((item) => (item.scope === 'chapter' ? { ...item, title: 'Newer reviewed writing', revision: 4 } : item));
    restore(); await show();
    expect(title()?.value).toBe(TYPED);
    expect(text()).toContain(ITEM_STALE);
    await press(getExposed(view.container, copy.saveDraft)); await settle();
    expect(server.contentWrites.at(-1)).toEqual(expect.objectContaining({ revision: 3, title: TYPED }));
    expect(text()).toContain(copy.conflict);
    expect(server.items.find((item) => item.scope === 'chapter')?.title).toBe('Newer reviewed writing');
  });

  it('keeps the held text when Back is pressed while it waits, and shows it when the item is opened again', async () => {
    signIn('chapter');
    view = await render(h(Host)); await settle();
    await press(getExposed(view.container, copy.editLabel('Reviewed writing'))); await settle();
    await type(getExposed(view.container, copy.fields.title), TYPED);
    const asked = alertWith(() => undefined);
    unconfirmReads(); await show();
    await press(getExposed(view.container, copy.backToList)); await settle();
    expect(asked).not.toHaveBeenCalled();
    expect(title()).toBeNull();
    restore(); await show();
    expect(title()).toBeNull();
    await press(getExposed(view.container, copy.editLabel('Reviewed writing'))); await settle();
    expect(title()?.value).toBe(TYPED);
  });

  // The unconfirmed line sends the person to the
  // list, so the list is read again after a lost create answer.
  it.each(['while the editor is open', 'after the check'])('reads the list again after a create whose answer was lost %s', async (when) => {
    signIn('chapter');
    view = await render(h(Host)); await settle();
    await press(getExposed(view.container, copy.newQuote)); await settle();
    await type(getExposed(view.container, copy.fields.title), TYPED);
    await type(getExposed(view.container, copy.quoteBodyLabel), TYPED_BODY);
    server.loseNext = true;
    if (when === 'after the check') {
      const write = gate(); server.writeGate = write.promise;
      await press(getExposed(view.container, copy.saveDraft));
      await check();
      server.writeGate = null; write.open(); await settle();
    } else {
      await press(getExposed(view.container, copy.saveDraft)); await settle();
    }
    if (when === 'after the check') {
      expect(text()).toContain(UNCERTAIN);
      alertDiscards();
      await press(getExposed(view.container, copy.discard)); await settle();
    } else {
      expect(text()).toContain(copy.foundSaved(TYPED));
    }
    await press(getExposed(view.container, copy.backToList)); await settle();
    expect(title()).toBeNull();
    expect(control(copy.editLabel(TYPED))).not.toBeNull();
    expect(server.created).toBe(1);
  });

  // Record 16114: a new draft whose answer was lost is looked for in the
  // content list before it can be sent a second time.
  describe.each<['ios' | 'android', 'en' | 'es']>([['ios', 'en'], ['android', 'es']])('a new draft whose answer was lost on %s in %s', (platform, language) => {
    const words = learningCopy(language);
    const lose = async (arrange: () => void) => {
      setPlatform(platform);
      signIn('chapter'); harnessApp().memberLanguage = language;
      view = await render(h(Host)); await settle();
      await press(getExposed(view.container, words.newQuote)); await settle();
      await type(getExposed(view.container, words.fields.title), TYPED);
      await type(getExposed(view.container, words.quoteBodyLabel), TYPED_BODY);
      arrange();
      await press(getExposed(view.container, words.saveDraft)); await settle();
    };

    it('is found, named and never saved twice', async () => {
      await lose(() => { server.loseNext = true; });
      expect(text()).toContain(words.foundSaved(TYPED));
      expect(control(words.saveAgain)).toBeNull();
      expect(input(words.fields.title)?.disabled).toBe(false);
      expect(server.contentWrites).toHaveLength(1);
      // The editor is that item's now: a later save is an update, not a copy.
      await type(getExposed(view!.container, words.quoteBodyLabel), 'Changed after it was found.');
      await press(getExposed(view!.container, words.saveDraft)); await settle();
      expect(server.contentWrites[1]!.id).not.toBeNull();
      expect(server.created).toBe(1);
    });

    it('is not saved again while the list cannot be read; when it is not there Save again sends it once', async () => {
      await lose(() => { server.dropNext = true; server.listFails = new LearningRequestError('network', 'get_learning_workspace_refused'); });
      expect(text()).toContain(words.heldUncertainUnread);
      await press(getExposed(view!.container, words.saveAgain)); await settle();
      expect(server.contentWrites).toHaveLength(1);
      expect(text()).toContain(words.heldUncertainUnread);
      expect(input(words.fields.title)?.value).toBe(TYPED);
      server.listFails = null; server.dropNext = true;
      await press(getExposed(view!.container, words.saveAgain)); await settle();
      expect(server.contentWrites).toHaveLength(2);
      expect(text()).toContain(words.heldUncertainAbsent);
      await press(getExposed(view!.container, words.saveAgain)); await settle();
      expect(server.contentWrites).toHaveLength(3);
      expect(server.created).toBe(1);
      expect(text()).toContain(words.saved);
    });

    it('is never taken for an item with the same words that was on the list before, or for one that differs', async () => {
      const same = itemRow('chapter', { id: 'a1b2c3d4-0000-4000-8000-0000000000f1', title: TYPED, body: TYPED_BODY, locale: language, locale_state: 'draft', source: '', rights_note: '', review_note: '', revision: 1 });
      server.items = [...server.items, same];
      await lose(() => { server.dropNext = true; server.items = [...server.items, { ...same, id: 'a1b2c3d4-0000-4000-8000-0000000000f2', body: 'Other words.' }]; });
      expect(text()).toContain(words.heldUncertainAbsent);
      expect(text()).not.toContain(words.foundSaved(TYPED));
    });

    // The list has more pages than the manager loaded: an item from before can come up only now.
    it.each([['was published', { status: 'published' }], ['was changed since', { revision: 2 }]])('is never taken for an item from a page not loaded that %s', async (_why, change) => {
      const older = itemRow('chapter', { id: 'a1b2c3d4-0000-4000-8000-0000000000f4', title: TYPED, body: TYPED_BODY, locale: language, locale_state: 'draft', source: '', rights_note: '', review_note: '', revision: 1, ...change });
      await lose(() => { server.dropNext = true; server.items = [...server.items, older]; });
      expect(text()).toContain(words.heldUncertainAbsent);
      expect(text()).not.toContain(words.foundSaved(TYPED));
    });
  });

  // The items known before the first save wait with the form: an editor drawn
  // again by a session check still tells an older twin from the new draft.
  it('never takes an older item with the same words for the new one after the editor was drawn again', async () => {
    signIn('chapter');
    server.items = [...server.items, itemRow('chapter', { id: 'a1b2c3d4-0000-4000-8000-0000000000f3', title: TYPED, body: TYPED_BODY, locale_state: 'draft', source: '', rights_note: '', review_note: '', revision: 1 })];
    view = await render(h(Host)); await settle();
    await press(getExposed(view.container, copy.newQuote)); await settle();
    await type(getExposed(view.container, copy.fields.title), TYPED);
    await type(getExposed(view.container, copy.quoteBodyLabel), TYPED_BODY);
    server.dropNext = true;
    await press(getExposed(view.container, copy.saveDraft)); await settle();
    await check();
    expect(text()).toContain(copy.heldUncertain);
    await press(getExposed(view.container, copy.saveAgain)); await settle();
    expect(server.contentWrites).toHaveLength(2);
    expect(text()).not.toContain(copy.foundSaved(TYPED));
    expect(text()).toContain(copy.saved);
  });

  // A create that lands while the manager is
  // unmounted leaves nothing held, so the return is the fresh list.
  it('opens the list, not a blank editor, when a create lands during the unmount', async () => {
    signIn('chapter');
    view = await render(h(Host)); await settle();
    await press(getExposed(view.container, copy.newQuote)); await settle();
    await type(getExposed(view.container, copy.fields.title), TYPED);
    await type(getExposed(view.container, copy.quoteBodyLabel), TYPED_BODY);
    const write = gate(); server.writeGate = write.promise;
    await press(getExposed(view.container, copy.saveDraft));
    boot(); await show();
    server.writeGate = null; write.open(); await settle();
    restore(); await show();
    expect(title()).toBeNull();
    expect(control(copy.editLabel(TYPED))).not.toBeNull();
    expect(server.created).toBe(1);
    expect(server.contentWrites).toHaveLength(1);
  });

  it('keeps an open publication confirmation working while the held text waits', async () => {
    signIn('chapter');
    view = await render(h(Host)); await settle();
    await press(getExposed(view.container, copy.editLabel('Reviewed writing'))); await settle();
    await press(getExposed(view.container, copy.publishNow)); await settle();
    unconfirmReads(); await show();
    expect(title()).toBeNull();
    await press(getExposed(view.container, copy.confirm)); await settle();
    expect(server.transitions).toBe(1);
    expect(text()).toContain(copy.conflict);
    expect(disabled(copy.cancel)).toBe(false);
  });
});

describe.each<['ios' | 'android', StaffKind]>([['ios', 'chapter'], ['ios', 'chapterless'], ['android', 'chapter'], ['android', 'chapterless']])('the policy editor on %s for a %s officer', (platform, staff) => {
  const quotes = () => control(copy.quotesSwitch);
  const scopeOf = () => contentScope(staff);
  beforeEach(async () => {
    setPlatform(platform);
    signIn(staff); server.staff = staff;
    view = await render(h(Host)); await settle();
    await press(getExposed(view.container, copy.quotesSwitch));
    expect(quotes()?.getAttribute('aria-checked')).toBe('false');
  });

  it('keeps an unsaved switch change through the check, unsent', async () => {
    await check();
    expect(quotes()?.getAttribute('aria-checked')).toBe('false');
    expect(server.policyWrites).toHaveLength(0);
  });

  it('shows nothing held while the fresh reads are pending, and nothing for another account', async () => {
    boot(); await show();
    const read = gate(); server.readGate = read.promise;
    restore(); await show();
    expect(quotes()).toBeNull();
    server.readGate = null; read.open(); await settle();
    expect(quotes()?.getAttribute('aria-checked')).toBe('false');
    boot(); await show(); otherAccount(); await show();
    expect(quotes()?.getAttribute('aria-checked')).toBe('true');
  });

  it('keeps a save in flight locked through the check, sent once, and shows the saved settings once it lands', async () => {
    const write = gate(); server.writeGate = write.promise;
    await press(getExposed(view!.container, copy.savePolicy));
    await check();
    expect(quotes()?.getAttribute('aria-checked')).toBe('false');
    expect(disabled(copy.savePolicy)).toBe(true);
    server.writeGate = null; write.open(); await settle();
    expect(server.policyWrites).toHaveLength(1);
    expect(server.policies[scopeOf()]?.quotesEnabled).toBe(false);
    expect(quotes()?.getAttribute('aria-checked')).toBe('false');
    expect(disabled(copy.savePolicy)).toBe(true);
    await check();
    expect(quotes()?.getAttribute('aria-checked')).toBe('false');
    expect(server.policyWrites).toHaveLength(1);
  });

  it('returns a definite failure as editable, with its message, through the check', async () => {
    server.failNext = new LearningRequestError('invalid', 'save_learning_policy_refused');
    await press(getExposed(view!.container, copy.savePolicy)); await settle();
    await check();
    expect(quotes()?.getAttribute('aria-checked')).toBe('false');
    expect(disabled(copy.savePolicy)).toBe(false);
    expect(text()).toContain(copy.invalid);
  });

  it('keeps a change typed against settings that moved during the check, says so, never saves over them, and Reload takes the current ones', async () => {
    boot(); await show();
    server.policies[scopeOf()] = { quotesEnabled: true, lessonsEnabled: false, selectedIds: null, revision: 2 };
    restore(); await show();
    expect(quotes()?.getAttribute('aria-checked')).toBe('false');
    expect(text()).toContain(POLICY_STALE);
    await press(getExposed(view!.container, copy.savePolicy)); await settle();
    expect(server.policyWrites.at(-1)).toEqual(expect.objectContaining({ expectedRevision: 1, quotesEnabled: false }));
    expect(server.policies[scopeOf()]?.lessonsEnabled).toBe(false);
    expect(text()).toContain(copy.conflict);
    await press(getExposed(view!.container, copy.policyReload)); await settle();
    expect(quotes()?.getAttribute('aria-checked')).toBe('true');
    expect(text()).not.toContain(POLICY_STALE);
    await check();
    expect(quotes()?.getAttribute('aria-checked')).toBe('true');
  });

  it('waits while the provider\'s reads are unconfirmed, keeping the content list', async () => {
    unconfirmReads(); await show();
    expect(quotes()).toBeNull();
    await act(async () => { noteResumeDraftReadFailure({ status: 0 }); }); await show();
    expect(text()).toContain(UNCHECKED);
    expect(text()).not.toContain(HELD_LOADING);
    expect(control(copy.editLabel('Reviewed writing'))).not.toBeNull();
    restore(); await show();
    expect(quotes()?.getAttribute('aria-checked')).toBe('false');
  });
});

// #15068 (replacing tooling ledger 667's write deadline): a save waits for its
// answer with no read deadline, as on the website. A save slower than the read
// deadline is written once and shown as saved, with no failure or unconfirmed
// line, and Save again is never refused as a conflict with itself.
describe.each<'ios' | 'android'>(['ios', 'android'])('a slow learning save on %s', (platform) => {
  const pastDeadline = async () => { await act(async () => { await new Promise((done) => { setTimeout(done, 60); }); }); await settle(); };
  beforeEach(async () => {
    setPlatform(platform); signIn('chapter'); server.staff = 'chapter'; server.deadlineMs = 25;
    view = await render(h(Host)); await settle();
  });

  it.each(['create', 'update'])('shows a slow %s as saved, written once', async (what) => {
    const write = gate(); server.writeGate = write.promise;
    if (what === 'create') await press(getExposed(view!.container, copy.newQuote));
    else await press(getExposed(view!.container, copy.editLabel('Reviewed writing')));
    await settle();
    await type(getExposed(view!.container, copy.fields.title), TYPED);
    await type(getExposed(view!.container, copy.quoteBodyLabel), TYPED_BODY);
    await press(getExposed(view!.container, copy.saveDraft));
    await pastDeadline();
    expect(text()).not.toContain(copy.failed);
    expect(text()).not.toContain(UNCERTAIN);
    server.writeGate = null; write.open(); await settle();
    expect(text()).toContain(copy.saved);
    expect(text()).not.toContain(copy.failed);
    expect(text()).not.toContain(UNCERTAIN);
    expect(server.contentWrites).toHaveLength(1);
    if (what === 'create') expect(server.created).toBe(1);
  });

  it('shows a slow policy save as saved, written once', async () => {
    const write = gate(); server.writeGate = write.promise;
    await press(getExposed(view!.container, copy.quotesSwitch));
    await press(getExposed(view!.container, copy.savePolicy));
    await pastDeadline();
    expect(text()).not.toContain(copy.failed);
    server.writeGate = null; write.open(); await settle();
    expect(text()).toContain(copy.policySaved);
    expect(text()).not.toContain(copy.failed);
    expect(control(copy.quotesSwitch)?.getAttribute('aria-checked')).toBe('false');
    expect(server.policyWrites).toHaveLength(1);
  });
});

// UX-UNIONGROUND-PHONE-FAILED-RELOAD-DROPS-TYPED-WORK-20261223: leaving an editor
// after a save reads the list again. When that read only failed, the list, its
// switches and whatever was chosen in them were replaced by an error.
describe.each<['ios' | 'android', 'en' | 'es']>([['ios', 'en'], ['ios', 'es'], ['android', 'en'], ['android', 'es']])('a learning list that cannot be read again on %s in %s', (platform, language) => {
  const c = learningCopy(language);
  const NOT_READ = language === 'es' ? 'No se pudo volver a cargar esta lista. Lo que ves aquí puede no estar al día.'
    : 'This list could not be read again. What you see here may be out of date.';
  const quotes = () => control(c.quotesSwitch)?.getAttribute('aria-checked');
  const back = async () => { await press(getExposed(view!.container, c.backToList)); await settle(); };
  beforeEach(async () => {
    setPlatform(platform); signIn('chapter'); harnessApp().memberLanguage = language; server.staff = 'chapter';
    view = await render(h(Host)); await settle();
    await press(getExposed(view.container, c.quotesSwitch));
    await press(getExposed(view.container, c.editLabel('Reviewed writing'))); await settle();
    await type(getExposed(view.container, c.fields.title), TYPED);
    await press(getExposed(view.container, c.saveDraft)); await settle();
  });

  it('keeps the list and the switch being changed, says so and reads again', async () => {
    server.listFails = new TypeError('Network request failed');
    await back();
    expect(text()).toContain(NOT_READ);
    expect(control(c.editLabel(TYPED))).not.toBeNull();
    expect(quotes()).toBe('false');
    await press(getExposed(view!.container, c.retry)); await settle();
    expect(text()).toContain(NOT_READ);
    expect(quotes()).toBe('false');
    server.listFails = null;
    await press(getExposed(view!.container, c.retry)); await settle();
    expect(text()).not.toContain(NOT_READ);
    expect(control(c.editLabel(TYPED))).not.toBeNull();
    expect(quotes()).toBe('false');
    expect(server.policyWrites).toHaveLength(0);
  });

  it.each([['a permission refusal', { code: '42501' }], ['an ended session', { code: 'PGRST303' }], ['a 401', { status: 401 }]])('clears the list on %s, also on Try again', async (_name, refusal) => {
    server.listFails = new TypeError('Network request failed');
    await back();
    server.listFails = Object.assign(new Error('refused'), refusal);
    await press(getExposed(view!.container, c.retry)); await settle();
    expect(text()).not.toContain(NOT_READ);
    expect(control(c.editLabel(TYPED))).toBeNull();
    expect(control(c.quotesSwitch)).toBeNull();
  });

  it.each([['expired token', { code: 'PGRST303' }, true], ['a rejected token', { code: 'PGRST301', status: 401 }, true], ['a bare 401', { status: 401 }, true], ['a permission refusal', { code: '42501' }, false], ['a bare 403', { status: 403 }, false]])('offers Try again on %s only when the session ended, on the first read and later ones', async (_name, refusal, retries) => {
    const kind = 'code' in refusal && refusal.code !== 'PGRST303' ? 'forbidden' : 'unknown';
    const { status } = refusal as { status?: number };
    server.listFails = new LearningRequestError(kind, 'get_learning_workspace_refused', { cause: refusal, ...(status ? { status } : {}) });
    const shows = () => {
      expect(text().includes(c.failed)).toBe(retries);
      expect(text().includes(c.scopeUnavailable)).toBe(!retries);
      expect(control(c.editLabel(TYPED))).toBeNull();
    };
    await back();
    shows();
    await view!.unmount();
    view = await render(h(Host)); await settle();
    shows();
    if (!retries) return;
    server.listFails = null;
    await press(getExposed(view.container, c.retry)); await settle();
    expect(control(c.editLabel(TYPED))).not.toBeNull();
  });

  it('keeps a choice refused as out of date until the current settings are really read', async () => {
    await back();
    server.policies.chapter = { quotesEnabled: true, lessonsEnabled: false, selectedIds: null, revision: 2 };
    await press(getExposed(view!.container, c.savePolicy)); await settle();
    expect(text()).toContain(c.conflict);
    server.listFails = new TypeError('Network request failed');
    await press(getExposed(view!.container, c.policyReload)); await settle();
    expect(text()).toContain(NOT_READ);
    expect(quotes()).toBe('false');
    server.listFails = null;
    await press(getExposed(view!.container, c.policyReload)); await settle();
    expect(quotes()).toBe('true');
    expect(control(c.lessonsSwitch)?.getAttribute('aria-checked')).toBe('false');
  });
});

describe('publication dates while the list is read again', () => {
  it('keeps the dates being chosen when a settings save from before a session check lands and the read after it fails', async () => {
    signIn('chapter'); server.staff = 'chapter';
    view = await render(h(Host)); await settle();
    await press(getExposed(view.container, copy.quotesSwitch));
    const write = gate(); server.writeGate = write.promise;
    await press(getExposed(view.container, copy.savePolicy));
    await check();
    await press(getExposed(view.container, copy.editLabel('Reviewed writing'))); await settle();
    await press(getExposed(view.container, copy.schedule)); await settle();
    await type(getExposed(view.container, copy.startDate), '2027-03-01');
    server.listFails = new TypeError('Network request failed');
    server.writeGate = null; write.open(); await settle();
    expect(input(copy.startDate)?.value).toBe('2027-03-01');
    expect(input(copy.fields.title)?.value).toBe('Reviewed writing');
  });
});

// Keeps the fixture honest: the harness officer is who the manager serves.
it('serves the harness officer', () => {
  signIn('chapter');
  expect(harnessApp().captureAuthenticatedSessionGuard()()).toBe(true);
});

// #9446: a publication time is typed on the clock of the group the item is for,
// never the phone's, and not at all while that clock is not read.
describe.each<'en' | 'es'>(['en', 'es'])('the publication window in %s', (language) => {
  const words = learningCopy(language);
  const zones: SessionClock['zones'] = {
    released: true, organization: { timeZone: 'Europe/Berlin', confirmed: true, confirmedAt: null, canChange: false }, units: [],
    chapters: [{ chapterId: 'chapter-a', name: 'Hall', ownTimeZone: null, timeZone: 'Asia/Tokyo', canChange: false }],
  };
  const read: SessionClock = { zones, viewerZone: 'America/New_York', resolvedViewerZone: 'America/New_York', clockReading: false };
  const open = async (action: string) => {
    vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-12-20T12:00:00Z'));
    server.language = language;
    signIn('chapter');
    view = await render(h(Host)); await settle();
    await press(getExposed(view.container, words.editLabel('Reviewed writing'))); await settle();
    await press(getExposed(view.container, action)); await settle();
  };

  it('sends the time typed on the campaign clock and names that clock', async () => {
    server.clock = read;
    await open(words.schedule);
    expect(text()).toContain('Tokyo');
    await type(getExposed(view!.container, words.startDate), '2027-03-01');
    await type(getExposed(view!.container, words.startTime), '09:00');
    await press(getExposed(view!.container, words.confirm)); await settle();
    expect(server.windows).toEqual([{ action: 'schedule', startsAt: new Date('2027-03-01T00:00:00Z'), endsAt: null }]);
  });

  it('asks for no time until the clock is read, and can still publish now', async () => {
    server.clock = { ...read, zones: { released: false }, resolvedViewerZone: null, clockReading: true };
    await open(words.schedule);
    expect(text()).toContain(words.clockReading);
    expect(input(words.startDate)).toBeNull();
    await press(getExposed(view!.container, words.confirm)); await settle();
    expect(server.windows).toEqual([]);
    server.clock = { ...server.clock, clockReading: false }; await show();
    expect(text()).toContain(words.clockUnavailable);
    const before = server.clockAttempt;
    await press(getExposed(view!.container, words.clockRetry)); await settle();
    expect(server.clockAttempt).toBe(before + 1);
    await press(getExposed(view!.container, words.cancel)); await settle();
    await press(getExposed(view!.container, words.publishNow)); await settle();
    await press(getExposed(view!.container, words.confirm)); await settle();
    expect(server.windows).toEqual([{ action: 'publish', startsAt: null, endsAt: null }]);
  });

  it('does not publish with a typed end once the clock is gone, and says why', async () => {
    server.clock = read;
    await open(words.publishNow);
    await type(getExposed(view!.container, words.endDate), '2027-03-01');
    await type(getExposed(view!.container, words.endTime), '17:00');
    server.clock = { ...read, zones: { released: false }, resolvedViewerZone: null }; await show();
    expect(text()).toContain(words.clockUnavailable);
    expect(disabled(words.confirm)).toBe(true);
    await press(getExposed(view!.container, words.confirm)); await settle();
    expect(server.windows).toEqual([]);
  });
});
