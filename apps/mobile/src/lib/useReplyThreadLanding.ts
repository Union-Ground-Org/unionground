import { useEffect, useRef } from 'react';

// Consumed by the existing channel, after its exact-post authorization check.
// The intent is applied once; refreshing the source never clears a typed draft.
export function useReplyThreadLanding({ scope, root, reply, ready, closed, open, compose, focus }: {
  scope: string; root?: string; reply: boolean; ready: boolean; closed: boolean;
  open: (root: string) => void; compose: (root: string) => void; focus: () => void;
}) {
  const applied = useRef<string | null>(null);
  useEffect(() => {
    const intent = JSON.stringify([scope, root, reply]);
    if (!ready || !root || applied.current === intent) return;
    applied.current = intent;
    open(root);
    if (reply && !closed) { compose(root); focus(); }
  }, [scope, root, reply, ready, closed, open, compose, focus]);
}
