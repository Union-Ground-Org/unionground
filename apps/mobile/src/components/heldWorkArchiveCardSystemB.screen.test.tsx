// @vitest-environment jsdom
// [LEDGER-1863] Area 11 Button System B opt-in on HeldWorkArchiveCard (Account),
// keeping the global shell recovery overlay (HeldWorkKeptPanel) outside System B.
// Mounts the real shared Button from ./ui (no uiStandIn).
import { act, createElement as h, isValidElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getExposed, press, render, type Rendered } from '../testing/reactNativeStandIn';
import { resolveButtonSystem } from '../theme/buttonSystem';
import { radii, resolveTheme } from '../theme/tokens';
import type { AccessibilityState } from 'react-native';
import type { NoticeResumeDraft } from '../lib/resumeDraftHolder';

type FlatStyle = Record<string, unknown>;
type CapturedButton = {
  surface: FlatStyle;
  labelColor: string | undefined;
  role: string;
};

function flattenStyle(style: unknown): FlatStyle {
  const out: FlatStyle = {};
  for (const part of [style].flat(Infinity)) {
    if (part && typeof part === 'object') Object.assign(out, part);
  }
  return out;
}

function firstTextColor(node: ReactNode): string | undefined {
  if (Array.isArray(node)) {
    for (const item of node) {
      const found = firstTextColor(item);
      if (found) return found;
    }
    return undefined;
  }
  if (!isValidElement<{ style?: unknown; children?: ReactNode }>(node)) return undefined;
  const flat = flattenStyle(node.props.style);
  if (typeof flat.color === 'string') return flat.color;
  return firstTextColor(node.props.children);
}

const port = vi.hoisted(() => ({
  app: {} as Record<string, unknown>,
  buttons: new Map<string, CapturedButton>(),
}));

const theme = resolveTheme('union-ground', false);
const systemB = resolveButtonSystem(theme);

vi.mock('react-native', async () => ({ ...await import('../testing/reactNativeStandIn') }));
vi.mock('react-native-safe-area-context', () => ({
  SafeAreaView: 'div',
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
vi.mock('react-native-screens/experimental', () => ({ ScrollViewMarker: 'div' }));
vi.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
vi.mock('expo-router', () => ({ useRouter: () => ({ back: () => undefined, replace: () => undefined, canGoBack: () => false }) }));
vi.mock('../services/haptics', () => ({ haptics: { select: async () => undefined } }));
vi.mock('./TopChrome', () => ({ FrostedCapsule: () => null, TopRamp: () => null, withAlpha: (hex: string) => hex }));
vi.mock('../state/AppProvider', () => ({ useApp: () => port.app }));
vi.mock('../theme/ThemeProvider', () => ({ useTheme: () => resolveTheme('union-ground', false) }));
vi.mock('../lib/reduceMotion', () => ({ useReduceMotion: () => false }));

type PressableScaleModule = typeof import('./PressableScale');
vi.mock('./PressableScale', async (original) => ({
  ...(await original<PressableScaleModule>()),
  PressableScale: ({
    style,
    accessibilityRole,
    accessibilityLabel,
    accessibilityHint,
    accessibilityState,
    disabled,
    testID,
    onPress,
    children,
  }: {
    style?: unknown;
    accessibilityRole?: string;
    accessibilityLabel?: string;
    accessibilityHint?: string;
    accessibilityState?: AccessibilityState;
    disabled?: boolean;
    testID?: string;
    onPress?: () => void;
    children?: ReactNode;
  }) => {
    const role = accessibilityRole ?? 'button';
    if (accessibilityLabel) {
      port.buttons.set(accessibilityLabel, {
        surface: flattenStyle(style),
        labelColor: firstTextColor(children),
        role,
      });
    }
    const isDisabled = disabled === true || accessibilityState?.disabled === true;
    return h(
      'div',
      {
        role,
        'aria-label': accessibilityLabel,
        'aria-description': accessibilityHint,
        'aria-disabled': isDisabled ? 'true' : undefined,
        'aria-busy': accessibilityState?.busy ? 'true' : undefined,
        'aria-expanded': accessibilityState?.expanded === undefined ? undefined : String(accessibilityState.expanded),
        'data-testid': testID,
        onClick: disabled ? undefined : onPress,
      },
      children,
    );
  },
}));

const { HeldWorkArchiveCard, HeldWorkKeptPanel } = await import('./HeldWorkKeptPanel');
const {
  noteResumeDraftReadFailure,
  readResumeDraft,
  resumeDraftKey,
  retireNoticeResumeDrafts,
  syncResumeDraftContext,
  writeResumeDraft,
} = await import('../lib/resumeDraftHolder');

const confirmed = () => ({
  mode: 'authenticated' as const,
  session: { user: { id: 'person-a' } },
  sessionID: '11111111-1111-4111-8111-111111111111',
  organizationID: 'org-a',
  dashboard: { member: { chapterID: 'chapter-a' } },
  chapterMemberships: [{ chapterID: 'chapter-a', selected: true }],
  authorizedRoles: [],
  chapterRoles: [],
  organizationRoles: [],
  resumeDraftReads: { dashboard: true, memberships: true, staff: true },
});

const copy = {
  en: {
    show: 'Show archived drafts',
    hide: 'Hide archived drafts',
    overlayArchived: 'Archived drafts',
    archive: 'Archive',
    confirmArchive: 'Confirm archive',
    restore: 'Restore',
    reason: 'Finish the current draft before restoring this one.',
  },
  es: {
    show: 'Mostrar borradores archivados',
    hide: 'Ocultar borradores archivados',
    overlayArchived: 'Borradores archivados',
    archive: 'Archivar',
    confirmArchive: 'Confirmar archivo',
    restore: 'Restaurar',
    reason: 'Termina el borrador actual antes de restaurar este.',
  },
} as const;

let screen: Rendered | null = null;

async function archiveFirstHeldDraft(language: 'en' | 'es') {
  const words = copy[language];
  noteResumeDraftReadFailure({ status: 0 });
  syncResumeDraftContext({ ...confirmed(), resumeDraftReads: { dashboard: false, memberships: false, staff: false } });
  screen = await render(h(HeldWorkKeptPanel));
  await press(getExposed(screen.container, words.archive));
  await press(getExposed(screen.container, words.confirmArchive));
  await screen.unmount();
  screen = null;
  port.buttons.clear();
  syncResumeDraftContext(confirmed());
}

beforeEach(() => {
  port.buttons.clear();
  port.app = { session: { user: { id: 'person-a' } }, locked: false, privacyCovered: false, sessionRestricted: false, memberLanguage: 'en', dashboard: null };
  syncResumeDraftContext({ ...confirmed(), mode: 'signedOut', session: null });
  syncResumeDraftContext(confirmed());
});

afterEach(async () => {
  await screen?.unmount();
  screen = null;
  port.buttons.clear();
});

describe.each<'en' | 'es'>(['en', 'es'])('HeldWorkArchiveCard System B buttons (%s)', (language) => {
  const words = copy[language];
  const original: NoticeResumeDraft = {
    title: 'Older notice',
    body: 'Keep these words',
    locale: language,
    audienceValue: 'chapter:chapter-a',
    warning: null,
    attempt: null,
  };
  const active: NoticeResumeDraft = {
    ...original,
    title: 'Current notice',
    body: 'Still writing',
  };

  beforeEach(() => {
    port.app = { ...port.app, memberLanguage: language };
  });

  it('uses System B on Show/Hide and Restore, shows blocked reason before press, and keeps restore semantics', async () => {
    const key = resumeDraftKey(confirmed(), 'notice', 'chapter-notices')!;
    writeResumeDraft(key, original);
    await archiveFirstHeldDraft(language);
    writeResumeDraft(key, active);

    screen = await render(h(HeldWorkArchiveCard));
    expect(port.buttons.get(words.show)?.surface).toMatchObject({
      borderRadius: systemB.radius,
      borderWidth: systemB.edgeWidth,
      borderStyle: 'solid',
      backgroundColor: systemB.secondary.fill,
      borderColor: systemB.secondary.edge,
    });

    await press(getExposed(screen.container, words.show));
    expect(port.buttons.get(words.hide)?.surface).toMatchObject({
      borderRadius: systemB.radius,
      borderWidth: systemB.edgeWidth,
      borderStyle: 'solid',
      backgroundColor: systemB.secondary.fill,
      borderColor: systemB.secondary.edge,
    });

    const restore = getExposed(screen.container, words.restore);
    expect(restore.getAttribute('aria-disabled')).toBe('true');
    expect(restore.getAttribute('aria-description')).toBe(words.reason);
    // Visible inline immediately before any press under System B.
    expect(restore.nextElementSibling?.textContent).toBe(words.reason);
    expect(screen.container.textContent).toContain(words.reason);

    const captured = port.buttons.get(words.restore);
    expect(captured?.surface).toMatchObject({
      borderRadius: systemB.radius,
      borderWidth: systemB.edgeWidth,
      borderStyle: systemB.disabled.edgeStyle,
      borderColor: systemB.disabled.edge,
      backgroundColor: systemB.disabled.fill,
    });
    expect(captured?.labelColor).toBe(systemB.disabled.label);

    await press(restore);
    expect(readResumeDraft(key)?.value).toEqual(active);

    // Clearing the active draft returns Restore to enabled System B and removes the reason.
    await act(async () => {
      retireNoticeResumeDrafts('person-a', 'chapter-a');
    });
    const enabledRestore = getExposed(screen.container, words.restore);
    expect(enabledRestore.getAttribute('aria-disabled')).not.toBe('true');
    expect(screen.container.textContent).not.toContain(words.reason);
    expect(port.buttons.get(words.restore)?.surface).toMatchObject({
      borderRadius: systemB.radius,
      borderWidth: systemB.edgeWidth,
      borderStyle: 'solid',
      backgroundColor: systemB.secondary.fill,
      borderColor: systemB.secondary.edge,
    });

    await press(enabledRestore);
    expect(readResumeDraft(key)?.value).toEqual(original);
  });

  it('keeps the global shell recovery overlay (HeldWorkKeptPanel) outside System B', async () => {
    const key = resumeDraftKey(confirmed(), 'notice', 'chapter-notices')!;
    writeResumeDraft(key, original);
    await archiveFirstHeldDraft(language);
    writeResumeDraft(key, active);

    noteResumeDraftReadFailure({ status: 0 });
    syncResumeDraftContext({ ...confirmed(), resumeDraftReads: { dashboard: false, memberships: false, staff: false } });
    screen = await render(h(HeldWorkKeptPanel));

    expect(port.buttons.get(words.overlayArchived)?.surface.borderRadius).toBe(radii.pill);

    await press(getExposed(screen.container, words.overlayArchived));
    const restore = getExposed(screen.container, words.restore);
    expect(restore.getAttribute('aria-disabled')).toBe('true');
    expect(port.buttons.get(words.restore)?.surface).toMatchObject({
      borderRadius: radii.pill,
      borderWidth: 1,
      borderStyle: 'dashed',
      borderColor: theme.quietForeground,
      backgroundColor: theme.card,
    });
    // Outside System B, disabledReason is not shown inline before a press.
    expect(screen.container.textContent).not.toContain(words.reason);
  });
});
