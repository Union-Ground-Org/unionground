// The database refuses some writes until the person signs in again. These read
// that refusal, so a form can say so and keep what was typed. Union Ground has
// no restricted sign-in of its own: the password sign-in opens everything.
export const STEP_UP_SHEET_TITLE = 'Sign in with your password to continue';

// The refusal, or anything it was wrapped in, says the session only needs the
// password. The person has not lost access, so nothing they typed is retired.
export function needsStepUp(error: unknown, depth = 0): boolean {
  if (depth > 3 || error === null || typeof error !== 'object') return false;
  return isStepUpRequired(error) || needsStepUp((error as { cause?: unknown }).cause, depth + 1);
}

// Both wordings of a refusal the person can lift by signing in: the sentence a
// screen has for one is right for the other.
export function asksForSignIn(message: unknown): boolean {
  return message === 'authentication required' || message === 'step-up required';
}

export function isStepUpRequired(error: unknown): boolean {
  const message = error instanceof Error ? error.message : typeof error === 'object' && error !== null
    ? String((error as { message?: unknown }).message ?? '') : String(error ?? '');
  return message === 'step-up-required' || /\bstep-up required\b/iu.test(message);
}
