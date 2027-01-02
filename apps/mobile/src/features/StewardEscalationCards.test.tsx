// @vitest-environment jsdom
import { createElement as h, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getExposed, press, render, type Rendered } from '../testing/reactNativeStandIn';
import type { StewardMessagePurpose, StewardMessageRecipient } from '../services/stewardMessages';

// #14158 (AS4) on the phones. The website's half is tests/steward-escalation.test.jsx.
type Shown = { purpose: string; caseID?: string | null; heading: string; body: string; fixed?: boolean; label?: (name: string) => string };
const port = vi.hoisted(() => ({
  list: vi.fn<(purpose: StewardMessagePurpose, caseID: string | null) => Promise<StewardMessageRecipient[] | null>>(),
  language: 'en', shown: [] as Shown[],
}));
vi.mock('react-native', () => import('../testing/reactNativeStandIn'));
vi.mock('../components/ui', async () => {
  const ui = await import('../testing/uiStandIn');
  const { Pressable, Text } = await import('../testing/reactNativeStandIn');
  return { ...ui, Button: ({ label, accessibilityLabel, onPress, selected, expanded }: { label: string; accessibilityLabel?: string; onPress?: () => void; selected?: boolean; expanded?: boolean }) =>
    h(Pressable, { accessibilityLabel: accessibilityLabel ?? label, onPress, accessibilityRole: selected === undefined ? 'button' : 'radio', accessibilityState: { selected, expanded } }, h(Text, null, label)) };
});
vi.mock('../lib/useNativeUi', () => ({ useNativeUi: () => ({ language: port.language }) }));
vi.mock('../services/stewardMessages', () => ({ listMyStewardMessageRecipients: port.list }));
vi.mock('./StewardMessageCard', () => ({ StewardMessageCard: (props: Shown): ReactNode => { port.shown.push(props); return props.body; } }));
import { GroupStepProposals, StewardHelpCard } from './StewardEscalationCards';

const types = [{ key: 'workplace_issue', label: 'Worksite issue' }, { key: 'pay', label: 'Pay' }];
const dana = { id: 'u-dana', name: 'Dana Ortiz', initials: 'DO', named: false };
let screen: Rendered | null = null;
beforeEach(() => { port.language = 'en'; port.shown = []; port.list.mockResolvedValue([dana]); });
afterEach(async () => { await screen?.unmount(); screen = null; vi.clearAllMocks(); });

describe('a committee member brings others in from the phone', () => {
  it.each([['en', 'I need help with issue GR-7. Can we talk?', 'Ask Dana for help'], ['es', 'Necesito ayuda con el asunto GR-7. ¿Podemos hablar?', 'Pedir ayuda a Dana']])('asks for help in one tap and names only the issue (%s)', async (language, body, label) => {
    port.language = language;
    screen = await render(h(StewardHelpCard, { caseID: 'c1', reference: 'GR-7' }));
    expect(port.shown.at(-1)).toMatchObject({ purpose: 'case_help', caseID: 'c1', fixed: true, body });
    expect(port.shown.at(-1)?.label?.('Dana')).toBe(label);
  });

  it('offers a campaign on each shown type, carrying only the topic', async () => {
    screen = await render(h(GroupStepProposals, { types }));
    expect(port.list).toHaveBeenCalledWith('group_proposal', null);
    expect(port.shown).toEqual([]);
    await press(getExposed(screen.container, 'Take this up together: Pay'));
    expect(port.shown.at(-1)).toMatchObject({ purpose: 'group_proposal', fixed: true, heading: 'Campaign', body: 'I propose that we take this up together as a Campaign. Topic: Pay. Nothing has been filed. Can you review it?' });
    await press(getExposed(screen.container, 'Take this up together: Pay'));
    expect(getExposed(screen.container, 'Take this up together: Pay').getAttribute('aria-expanded')).toBe('false');
  });

  it('draws nothing where there is no such step, before the server has it, and with no type shown', async () => {
    port.list.mockResolvedValue(null);
    screen = await render(h(GroupStepProposals, { types }));
    expect(screen.container.textContent).toBe('');
    await screen.unmount();
    port.list.mockRejectedValueOnce(Object.assign(new Error('offline'), { offered: false }));
    screen = await render(h(GroupStepProposals, { types }));
    expect(screen.container.textContent).toBe('');
    await screen.unmount();
    port.list.mockClear();
    screen = await render(h(GroupStepProposals, { types: [] }));
    expect(screen.container.textContent).toBe('');
    expect(port.list).not.toHaveBeenCalled();
  });
});
