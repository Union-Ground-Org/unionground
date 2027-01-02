import { useId } from "react";
import { workspaceHref } from "./WorkspacePages.jsx";
import "./staffLinkList.css";

// One titled card of links to pages the desk already has (W2B: the Steward's
// open issues and the President's Union Ground resources). Each link is a real
// href, so a modified click opens a new tab; a plain click goes through the
// desk's own navigation (onOpen, else onOpenPage(path, viewKey)), which keeps
// the worn hat.
export function StaffLinkList({ className = "", title, sub = null, links, onOpenPage = null }) {
  const titleId = useId();
  if (!links.length) return null;
  return (
    <section className={`staff-links ${className}`.trim()} aria-labelledby={titleId}>
      <h2 id={titleId} className="staff-links__title">{title}</h2>
      {sub && <p className="staff-links__sub">{sub}</p>}
      <ul className="staff-links__list">
        {links.map((link) => {
          const open = link.onOpen ?? (onOpenPage ? () => onOpenPage(link.path, link.viewKey) : null);
          const onClick = !open ? undefined : (event) => {
            if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
            event.preventDefault();
            open();
          };
          return (
            <li key={link.key}>
              <a
                className="staff-links__link"
                href={workspaceHref(link.path)}
                onClick={onClick}
              >
                <span className="staff-links__row">
                  <span className="staff-links__label">{link.label}</span>
                  {link.count && <span className="staff-links__count">{link.count}</span>}
                </span>
                {link.hint && <span className="staff-links__hint">{link.hint}</span>}
              </a>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
