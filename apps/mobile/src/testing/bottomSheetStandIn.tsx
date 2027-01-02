// The shared BottomSheet for a screen test: its title, body and footer as a
// dialog while it is open, and onClosed once it has gone, without the slide.
//   vi.mock('../components/BottomSheet', () => import('../testing/bottomSheetStandIn'));
import { createElement as h, useEffect, useRef, type ReactNode } from 'react';

export function BottomSheet({ open, title, children, footer, onClosed }: {
  open: boolean; title: string; children?: ReactNode; footer?: ReactNode; onClosed?: () => void;
}) {
  const was = useRef(open);
  useEffect(() => {
    const gone = was.current && !open;
    was.current = open;
    if (gone) onClosed?.();
  });
  return open ? h('section', { role: 'dialog', 'aria-label': title }, h('h2', null, title), children, footer) : null;
}
