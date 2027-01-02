import { lazy, Suspense, type ComponentProps } from 'react';

// #14123: the + picker and the read-only form reader are gesture-driven sheets.
// They load when they first open (a dynamic import, as memberForms.ts loads
// privateFileAccess), so a conversation loads neither until + or Open form is
// pressed. Nothing shows for the moment the module takes to arrive.

const Picker = lazy(() => import('./ConversationItemPicker').then((module) => ({ default: module.ConversationItemPicker })));
const Reader = lazy(() => import('./ConversationFormReader').then((module) => ({ default: module.ConversationFormReader })));

export function LazyConversationItemPicker(props: ComponentProps<typeof Picker>) {
  return <Suspense fallback={null}><Picker {...props} /></Suspense>;
}

export function LazyConversationFormReader(props: ComponentProps<typeof Reader>) {
  return <Suspense fallback={null}><Reader {...props} /></Suspense>;
}
