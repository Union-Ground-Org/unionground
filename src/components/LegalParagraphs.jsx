import { LinkedText } from "./LinkedText.jsx";
import { legalParagraphs } from "../lib/legalParagraphs.js";

export { legalParagraphs };

function passages(line, gap) {
  const parts = legalParagraphs(line);
  return parts.map((part, index) => part + (index < parts.length - 1 ? " " : gap));
}

// Keep the source markers and separators in textContent. The page supplies
// the section anchors; lists never introduce another heading or target. A
// screen reader hears the list itself, so a bullet is not read out again, and
// every bullet is drawn the same whether the text wrote "-" or "•"; a step
// number is part of the instruction and stays readable.
function blocks(text) {
  const result = [];
  let list;
  const lines = text.split(/(\n+)/);
  for (let i = 0; i < lines.length; i += 2) {
    const line = lines[i];
    const gap = lines[i + 1] ?? "";
    const marker = line.match(/^(?:[-•]|\d{1,2}\.)[ \t]+(?=\S)/)?.[0];
    if (marker) {
      const tag = /^\d/.test(marker) ? "ol" : "ul";
      if (list?.tag !== tag) {
        list = { tag, items: [] };
        result.push(list);
      }
      list.items.push({ marker, lines: passages(line.slice(marker.length), gap) });
    } else if (list?.tag === "ol" && line) {
      // A numbered step can include a subject or confirmation phrase on
      // its own line. A blank line ends the group.
      list.items.at(-1).lines.push(...passages(line, gap));
    } else if (line || gap || !text) {
      list = null;
      for (const paragraph of passages(line, gap)) result.push({ text: paragraph });
    }
    if (gap.length > 1) list = null;
  }
  return result;
}

function CopyValue({ value }) {
  return <code className="legal-list__value" lang="en">{value}</code>;
}

function ItemLine({ text, copyValue }) {
  const literal = text.match(/^(?:“[^”]+”|«[^»]+»)/)?.[0];
  if (copyValue && literal?.slice(1, -1) === copyValue) {
    return <>
      <span className="legal-list__quote">{literal[0]}</span>
      <CopyValue value={copyValue} />
      <span className="legal-list__quote">{literal.at(-1)}</span>
      {text.slice(literal.length)}
    </>;
  }
  if (literal && !text.slice(literal.length).trim()) return <><code>{literal}</code>{text.slice(literal.length)}</>;
  return text.split(/(\?sg_analytics=(?:on|off)\b)/).map((part, index) =>
    index % 2 ? <code key={index}>{part}</code> : <LinkedText key={index} text={part} />);
}

export function LegalParagraphs({ text, copyValue }) {
  return blocks(text ?? "").map(({ tag: List, items, text: paragraph }, index) => {
    if (!List) {
      const parts = copyValue && paragraph.split(copyValue);
      if (parts?.length !== 2) return <p key={index} className="legal-paragraph"><LinkedText text={paragraph} /></p>;
      return <p key={index} className="legal-paragraph">
        <LinkedText text={parts[0]} /><CopyValue value={copyValue} /><LinkedText text={parts[1]} />
      </p>;
    }
    return <List key={index} className="legal-list" role="list">
      {items.map(({ marker, lines }, item) => (
        <li key={item}>
          {List === "ol"
            ? <span className="legal-list__marker">{marker}</span>
            : <span className="legal-list__marker" aria-hidden="true"><span className="visually-hidden">{marker}</span></span>}
          <span>{lines.map((line, i) => <span key={i} className="legal-list__line"><ItemLine text={line} copyValue={copyValue} /></span>)}</span>
        </li>
      ))}
    </List>;
  });
}
