import { useEffect, useId, useRef, useState } from "react";
import { BusyButton } from "../../../components/BusyControls.jsx";
import { useLang } from "../../../lib/LanguageContext.jsx";
import { COORDINATION_MEMBER_QUERY_LIMIT } from "../contract.js";
import SpokenMessage from "../../../components/SpokenMessage.jsx";

const COPY = "coordination.memberPicker";
const READY = { phase: "idle", items: [], hasMore: false };

export function CoordinationMemberPicker({ onSearch, selectedId, onSelect, busy }) {
  const { t } = useLang();
  const queryId = useId();
  const [query, setQuery] = useState("");
  const [result, setResult] = useState(READY);
  const activeSearch = useRef(null);
  useEffect(() => () => { activeSearch.current = null; }, []);

  const needle = query.trim();
  const tooShort = needle.length < 2;
  const pending = result.phase === "loading";

  function updateQuery(event) {
    activeSearch.current = null;
    setQuery(event.target.value);
    setResult(READY);
    onSelect("");
  }

  async function search() {
    if (!onSearch || tooShort || busy || activeSearch.current) return;
    const attempt = {};
    activeSearch.current = attempt;
    onSelect("");
    setResult({ ...READY, phase: "loading" });
    try {
      const response = await onSearch(needle);
      if (activeSearch.current === attempt) setResult({ ...response, phase: "ready" });
    } catch {
      if (activeSearch.current === attempt) setResult({ ...READY, phase: "error" });
    } finally {
      if (activeSearch.current === attempt) activeSearch.current = null;
    }
  }

  return <>
    <label htmlFor={queryId}>
      {t(`${COPY}.name`)}
      <input id={queryId} type="search" value={query} maxLength={COORDINATION_MEMBER_QUERY_LIMIT}
        onChange={updateQuery} disabled={busy || !onSearch}
        onKeyDown={(event) => {
          // This input belongs to the write form, but Enter here only searches.
          if (event.key === "Enter" && !event.nativeEvent.isComposing) {
            event.preventDefault();
            void search();
          }
        }} />
    </label>
    <BusyButton className="coord-button" type="button" pending={pending}
      disabled={!onSearch || tooShort || busy}
      disabledReason={!onSearch ? t(`${COPY}.unavailable`) : tooShort ? t(`${COPY}.minimum`) : undefined}
      onClick={search}>
      {t(`${COPY}.search`)}
    </BusyButton>
    <SpokenMessage as="div" className="coord-form-feedback">
      {pending ? t(`${COPY}.searching`)
        : result.phase === "error" ? t(`${COPY}.error`)
          : result.phase === "ready" && !result.items.length ? t(`${COPY}.empty`)
            : result.hasMore ? t(`${COPY}.more`) : null}
    </SpokenMessage>
    {result.items.length > 0 && <label>
      {t(`${COPY}.member`)}
      <select value={selectedId} disabled={busy} onChange={(event) => onSelect(event.target.value)}>
        <option value="">{t(`${COPY}.choose`)}</option>
        {result.items.map(({ userId, name, chapterName }) => <option value={userId} key={userId}>
          {chapterName ? `${name} · ${chapterName}` : name}
        </option>)}
      </select>
    </label>}
  </>;
}
