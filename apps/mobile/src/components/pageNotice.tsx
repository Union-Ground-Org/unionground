import { createContext, useContext, type PropsWithChildren, type ReactNode } from 'react';

// What the page in front says at its top while nothing new can load. It is
// handed down as an element, so the shared Screen does not load its parts.
export const PageNoticeContext = createContext<ReactNode>(null);

export function PageNotice({ children }: PropsWithChildren) {
  return <>{useContext(PageNoticeContext)}{children}</>;
}
