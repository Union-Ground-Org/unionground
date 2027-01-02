import { lazy, Suspense, type ReactElement } from 'react';
import { ReadingPanes } from '../components/ReadingPanes';
import { OPENED_ROUTES } from '../lib/openedEdge';
import { OpenedScreen } from './OpenedScreen';

const Companion = lazy(() => import('./DetailCompanion'));

type Routes = { index?: number; routes: readonly { key?: string; name: string; state?: Routes }[] };
type Scene = {
  route: { key?: string; name: string; params?: object };
  navigation?: { getState: () => Routes | undefined };
  children: ReactElement;
};

// The tab a page was opened from, however many pages lie between them.
function openedFromTab({ route, navigation }: Scene) {
  const routes = navigation?.getState()?.routes ?? [];
  const at = routes.findIndex(({ key }) => key === route.key);
  const tabs = routes.slice(0, Math.max(0, at)).filter(({ name }) => name === '(tabs)').at(-1);
  return tabs?.state?.routes[tabs.state.index ?? 0]?.name;
}

// The page's own address, as a list row names it. The row of the page already
// open is selected and does nothing; pressed, it would open the page afresh and
// drop a ballot or form begun there.
function address({ name, params }: Scene['route']) {
  const values = Object.entries(params ?? {});
  return name.replace(/\[(\w+)\]/g, (slot, key: string) => {
    const value: unknown = values.find(([param]) => param === key)?.[1];
    return typeof value === 'string' ? encodeURIComponent(value) : slot;
  });
}

export function detailLayout(scene: Scene) {
  const { route, children } = scene;
  const opened = OPENED_ROUTES[route.name];
  const messages = opened === 'messages';
  if (route.name === 'sign-in') return children;
  if (!opened) {
    if (route.name === '(tabs)') return <ReadingPanes list={null} halves>{children}</ReadingPanes>;
    // Beside a fold, whatever My work or Messages opened keeps that list in
    // the first half, where the tab had it (record 15492).
    const tab = openedFromTab(scene);
    return <ReadingPanes list={null} foldList={tab === 'messages' || tab === 'work'
      ? <Suspense fallback={null}><Companion messages={tab === 'messages'} current={address(route)} /></Suspense> : null}>{children}</ReadingPanes>;
  }
  const id = route.params && 'id' in route.params ? route.params.id : null;
  const origin = route.params && 'inboxOrigin' in route.params ? route.params.inboxOrigin : null;
  return <OpenedScreen tab={opened} openedFrom={openedFromTab(scene)}><ReadingPanes list={typeof id === 'string'
    ? <Suspense fallback={null}><Companion messages={messages} origin={typeof origin === 'string' ? origin : undefined}
        current={route.name.replace('[id]', encodeURIComponent(id))} /></Suspense> : null}>
    {children}
  </ReadingPanes></OpenedScreen>;
}
