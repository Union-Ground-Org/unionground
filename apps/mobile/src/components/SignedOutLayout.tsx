import type { PropsWithChildren } from 'react';
import { useWindowDimensions } from 'react-native';
import { useReadingFrame } from '../lib/readingRegions';

import { SignedOutLayoutContext, signedOutGutter } from '../theme/signedOutLayout';

// The signed-out screens (tooling ledger 1307).
// The legal screens and Saved guides and notes, which a signed-in
// person also opens, take the one centred column, its margins and the package
// corners in every state, signed in or not. The password reset form on the
// email-link screen takes them too, but not through this wrapper:
// EmailAuthScreen sets SignedOutLayoutContext itself, in place, while a reset
// is offered (tooling ledgers 1421 a, 1471 and 1481).
export function SignedOutLayout({ children }: PropsWithChildren) {
  const window = useWindowDimensions();
  const width = useReadingFrame()?.contentWidth ?? window.width;
  return (
    <SignedOutLayoutContext.Provider value={{ gutter: signedOutGutter(width) }}>
      {children}
    </SignedOutLayoutContext.Provider>
  );
}
