import { useEffect, useState } from "react";
import { chapterGapWord, gapNeedsAdmin, readChapterReaderGaps } from "../../lib/caseReaders.js";
import { useLang } from "../../lib/LanguageContext.jsx";
import "../../lib/i18n/features/caseReadersStrings.js";
import "./caseReaders.css";
import SpokenMessage from "../../components/SpokenMessage.jsx";

// In Chapter access, under the Steward settings: whether the chapter as it is
// set up leaves a member's case with nobody who can open it. Read again after
// every change on the page (`revision`).
export function ChapterCaseReaders({ client, chapterId, revision }) {
  const { t } = useLang();
  const [gaps, setGaps] = useState(undefined);
  useEffect(() => {
    let live = true;
    setGaps(undefined);
    readChapterReaderGaps(client).then((value) => { if (live) setGaps(value); });
    return () => { live = false; };
  }, [client, chapterId, revision]);
  if (gaps === undefined) return null;
  if (gaps === null) return <SpokenMessage>{t("caseReaders.chapter.unknown")}</SpokenMessage>;
  const gap = gaps.find((row) => row.chapterId === chapterId);
  if (!gap) return null;
  const words = t(`caseReaders.chapter.${chapterGapWord(gap)}`, { chapter: gap.chapterName });
  return gapNeedsAdmin(gap)
    ? <SpokenMessage className="case-readers__notice" data-case-reader-gap={gap.reason}>{words}</SpokenMessage>
    : <p className="case-readers__tip" data-case-reader-gap="single">{words}</p>;
}
