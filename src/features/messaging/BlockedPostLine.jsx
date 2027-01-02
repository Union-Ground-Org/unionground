import "./blockedPostLine.css";

// The quiet line in place of a channel post by a person the reader blocked. It never names the person, for a screen reader either. It stays
// above the post once that is open, so the focus keeps its place and the same
// press puts the post away again.
export function BlockedPostLine({ t, open, onToggle }) {
  return <button type="button" className="blocked-post-line" aria-expanded={open} onClick={onToggle}>
    {t("channelBlocks.blocked")} <span className="blocked-post-line__action">{t(open ? "channelBlocks.hide" : "channelBlocks.show")}</span>
  </button>;
}
