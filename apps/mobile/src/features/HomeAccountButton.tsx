import type { ComponentProps } from 'react';
import { Button } from '../components/ui';
import { SignedOutLayoutContext } from '../theme/signedOutLayout';

// #13874, area 11. The existing Button opts into System B through this
// context. Scope it to the control alone: no Screen, Card or vendor control
// should inherit the signed-out column, gutter or card shape.
const buttonOnly = { gutter: 0 };

export function HomeAccountButton({ disabled, disabledReason, ...props }: ComponentProps<typeof Button>) {
  if (props.selected !== undefined || props.accessibilityRole === 'radio') return <Button {...props} disabled={disabled} disabledReason={disabledReason} />;
  return (
    <SignedOutLayoutContext.Provider value={buttonOnly}>
      {/* Busy already blocks activation and keeps the action's fill. */}
      <Button {...props} disabled={disabled && !props.busy} disabledReason={disabledReason} />
    </SignedOutLayoutContext.Provider>
  );
}
