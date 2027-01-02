import { Dialog } from "../../components/Dialog.jsx";
import { useLang } from "../../lib/LanguageContext.jsx";

// A published guide, to read. The library lists for a member only what
// list_accessible_knowledge_articles_snapshot returned as published and
// verified, with its text, so opening one asks for nothing more; staff open
// the same row in the editor instead.
export function GuideReader({ article, onClose }) {
  const { t } = useLang();
  return <Dialog eyebrow={article.ref || t("hub.knowledge.title")} title={article.title} onClose={onClose} wide>
    <article className="hub-document">
      <div style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{article.body}</div>
      <small>{t("hub.version", { n: article.version })}</small>
    </article>
  </Dialog>;
}
