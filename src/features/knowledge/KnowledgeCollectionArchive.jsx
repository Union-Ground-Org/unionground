import { useCallback, useEffect, useRef, useState } from "react";
import { useLang } from "../../lib/LanguageContext.jsx";
import { BusyButton } from "../../components/BusyControls.jsx";
import { Empty } from "./knowledgeWorkspacePrimitives.jsx";
import {
  listArchivedKnowledgeCollections,
  restoreKnowledgeCollection,
  restoreKnowledgeCollectionItem,
} from "./knowledgeApi.js";

// Archived Knowledge collections and removed collection links, for
// the staff who could restore them. A restore brings back the collection or
// link only; the articles and files it points to are not changed. A refusal
// or failure is said here, beside the list, and a list that could not be read
// is never shown as empty.
export function archiveRefusalKey(cause) {
  if (cause?.code === "P0002") return "knowledge.archive.gone";
  if (cause?.code === "42501") return "knowledge.archive.notAllowed";
  return "";
}

export function KnowledgeCollectionArchive({ client, chapterId = null, revision = 0, working = false, run }) {
  const { t } = useLang();
  const [archive, setArchive] = useState({ status: "loading" });
  const [actionError, setActionError] = useState("");
  const readRef = useRef(0);

  const load = useCallback(async () => {
    const read = readRef.current + 1;
    readRef.current = read;
    setArchive((shown) => shown.status === "ready" ? { ...shown, refreshing: true } : { status: "loading" });
    try {
      const result = await listArchivedKnowledgeCollections(client, chapterId);
      if (readRef.current === read) setArchive({ status: "ready", ...result });
    } catch (cause) {
      if (readRef.current !== read) return;
      const key = archiveRefusalKey(cause);
      setArchive({ status: "failed", message: t(key || "knowledge.archive.loadFailed") });
    }
  }, [chapterId, client, t]);

  // A chapter change, or an archive or link removal made in the list above
  // (revision), reads the archive again.
  useEffect(() => {
    setActionError("");
    void load();
    return () => { readRef.current += 1; };
  }, [load, revision]);

  async function restore(action, confirmed) {
    setActionError("");
    // run() reloads the workspace after the call, so the Collections list
    // this message points to is current whether or not the restore is
    // confirmed in the answer.
    const result = await run(action, {
      onFailure: (cause) => setActionError(t(archiveRefusalKey(cause) || "knowledge.archive.restoreFailed")),
    });
    if (result !== null && (!Array.isArray(result) || !confirmed(result))) {
      setActionError(t("knowledge.archive.unconfirmed"));
    }
    // Reload either way: a refusal usually means the entry moved. A restore
    // that landed also reloads the workspace above through run().
    await load();
    return result;
  }

  function restoreCollection(collection) {
    return restore(
      () => restoreKnowledgeCollection(client, collection.id, chapterId),
      (collections) => collections.some((entry) => entry.id === collection.id),
    );
  }

  function restoreLink(link) {
    return restore(
      () => restoreKnowledgeCollectionItem(client, link.id, chapterId),
      (collections) => collections.some((entry) => entry.id === link.collectionId
        && (entry.items || []).some((item) => item.id === link.id)),
    );
  }

  const pending = working || archive.refreshing === true;
  return <section aria-label={t("knowledge.archive.title")} aria-busy={archive.status === "loading" || archive.refreshing === true}>
    <p>{t("knowledge.archive.help")}</p>
    {actionError && <p className="knowledge-workspace__error" role="alert">{actionError}</p>}
    {archive.status === "loading" && <p role="status">{t("knowledge.archive.loading")}</p>}
    {archive.status === "failed" && <p className="knowledge-workspace__error" role="alert">
      {archive.message}{" "}
      <button type="button" className="hub2-btn hub2-btn--ghost" onClick={() => { void load(); }}>{t("knowledge.retry")}</button>
    </p>}
    {archive.status === "ready" && <>
      <h4>{t("knowledge.archive.collections")}</h4>
      {archive.collections.length ? <ul>{archive.collections.map((collection) => <li key={collection.id}>
        <span>{collection.title}</span>
        <small>{t(collection.linkCount === 1 ? "knowledge.archive.linkCount.one" : "knowledge.archive.linkCount", { count: Number(collection.linkCount) || 0 })}</small>
        <BusyButton type="button" className="hub2-btn hub2-btn--ghost" pending={pending}
          aria-label={t("knowledge.archive.restoreCollectionNamed", { title: collection.title })}
          onClick={() => { void restoreCollection(collection); }}>{t("knowledge.archive.restore")}</BusyButton>
      </li>)}</ul> : <Empty>{t("knowledge.archive.noCollections")}</Empty>}
      {archive.collectionsMore && <p>{t("knowledge.archive.more")}</p>}
      <h4>{t("knowledge.archive.links")}</h4>
      {archive.links.length ? <ul>{archive.links.map((link) => <li key={link.id}>
        <span>{link.title}</span>
        <small>{t("knowledge.archive.inCollection", { title: link.collectionTitle })}</small>
        <BusyButton type="button" className="hub2-btn hub2-btn--ghost" pending={pending}
          aria-label={t("knowledge.archive.restoreLinkNamed", { title: link.title, collection: link.collectionTitle })}
          onClick={() => { void restoreLink(link); }}>{t("knowledge.archive.restore")}</BusyButton>
      </li>)}</ul> : <Empty>{t("knowledge.archive.noLinks")}</Empty>}
      {archive.linksMore && <p>{t("knowledge.archive.more")}</p>}
    </>}
  </section>;
}
