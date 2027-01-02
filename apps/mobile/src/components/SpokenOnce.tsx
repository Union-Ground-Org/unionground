import { useOutcomeAnnouncement } from './ui';

/**
 * Speaks one outcome and draws nothing. For a line that can move to another
 * place on the page: the line itself stays silent, so moving it is not heard
 * again (#16126). Give each outcome its own key.
 */
export function SpokenOnce({ text }: { text: string }) {
  useOutcomeAnnouncement(text);
  return null;
}
