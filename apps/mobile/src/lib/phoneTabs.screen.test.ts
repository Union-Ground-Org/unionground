// @vitest-environment jsdom
import { createElement as h } from 'react';
import { afterEach, expect, it } from 'vitest';
import { render, type Rendered } from '../testing/reactNativeStandIn';
import { usePublishTabUnread, useTabUnread } from './phoneTabs';

const Host = ({ count }: { count: number | null }) => { usePublishTabUnread(count); return null; };
const Badge = () => h('p', null, String(useTabUnread()));
let screen: Rendered | null = null;
afterEach(async () => { await screen?.unmount(); screen = null; });

it('keeps the unread badge while any tab host still counts, and drops it with the last', async () => {
  const scene = (first: boolean, second: boolean) => h('div', null,
    first ? h(Host, { key: 'first', count: 3 }) : null, second ? h(Host, { key: 'second', count: 3 }) : null, h(Badge, { key: 'badge' }));
  screen = await render(scene(true, true));
  expect(screen.container.textContent).toBe('3');
  await screen.rerender(scene(true, false));
  expect(screen.container.textContent).toBe('3');
  await screen.rerender(scene(false, false));
  expect(screen.container.textContent).toBe('null');
});
