// Record 12812 (android-coordinator-093, android-steward-149): verified rights
// articles are stored as light markdown, and the phone printed it as typed
// ("- Shift and line bids", "1. Management posts…", "## Overtime"). This splits
// a body into headings, list items and paragraphs so the screen can draw each
// one, and drops the inline emphasis marks. Nothing is fetched or linked.

export type ArticleBlock =
  | { kind: 'heading'; text: string }
  | { kind: 'paragraph'; text: string }
  | { kind: 'item'; marker: string; text: string };

const HEADING = /^#{1,6}\s+(.+)$/u;
const BULLET = /^[-*•]\s+(.+)$/u;
const NUMBERED = /^(\d{1,3})[.)]\s+(.+)$/u;

/** Removes inline emphasis and code marks, keeping their words. */
export function plainInline(text: string): string {
  return text
    .replace(/(\*\*|__)(.+?)\1/gu, '$2')
    .replace(/(^|[^\w*])[*_]([^*_\s][^*_]*?)[*_](?=[^\w*]|$)/gu, '$1$2')
    .replace(/`([^`]+)`/gu, '$1')
    .trim();
}

export function articleBlocks(body: string): ArticleBlock[] {
  const blocks: ArticleBlock[] = [];
  let paragraph: string[] = [];
  const flush = () => {
    if (paragraph.length) blocks.push({ kind: 'paragraph', text: plainInline(paragraph.join(' ')) });
    paragraph = [];
  };
  for (const raw of body.replace(/\r\n?/gu, '\n').split('\n')) {
    const line = raw.trim();
    if (!line) { flush(); continue; }
    const heading = HEADING.exec(line);
    const bullet = BULLET.exec(line);
    const numbered = NUMBERED.exec(line);
    if (heading?.[1]) { flush(); blocks.push({ kind: 'heading', text: plainInline(heading[1]) }); }
    else if (bullet?.[1]) { flush(); blocks.push({ kind: 'item', marker: '•', text: plainInline(bullet[1]) }); }
    else if (numbered?.[1] && numbered[2]) { flush(); blocks.push({ kind: 'item', marker: `${numbered[1]}.`, text: plainInline(numbered[2]) }); }
    else paragraph.push(line);
  }
  flush();
  return blocks.filter((block) => block.text.length > 0);
}
