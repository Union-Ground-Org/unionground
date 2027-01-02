import { useState } from 'react';

import { Body } from '../../components/ui';
import { useAlertAnnouncement } from '../../lib/useAlertAnnouncement';
import { workplaceIssueWords } from '../../lib/workplaceIssuesCopy';
import { useTheme } from '../../theme/ThemeProvider';

// #15752: the boxes of a workplace issue have no maxLength. It counts an emoji
// as two and cuts the end of a paste without a word. Each box keeps the whole
// text, a line says by how much it is too long, and its button waits.

/** The line for a text over its limit, counted as it is sent and as the database counts; null while it fits. */
export function tooLongLine(language: 'en' | 'es', text: string, max: number, key: 'tooLong' | 'updateTooLong' = 'tooLong'): string | null {
  const over = [...text.trim()].length - max;
  if (over <= 0) return null;
  return workplaceIssueWords(language, over === 1 ? `${key}One` : `${key}Many`, { over: new Intl.NumberFormat(language).format(over), max });
}

/** Said once when the text becomes too long, not again at every letter. */
export function TooLong({ text }: { text: string }) {
  const theme = useTheme();
  const [said] = useState(text);
  useAlertAnnouncement(said);
  return <Body style={{ color: theme.destructive }}>{text}</Body>;
}
