// Member support can be open twice, one page over the other: a tapped notice opens
// the second. They share the kept words of the forms, so each hears here when another
// one has sent a change or read the page, and reads again itself before it saves
// anything (record 16060).
let news = 0;
const pages = new Set<() => void>();

export function tellPages(): void {
  news += 1;
  for (const tell of pages) tell();
}

export const newsToPages = () => news;

export function subscribePages(tell: () => void): () => void {
  pages.add(tell);
  return () => { pages.delete(tell); };
}
