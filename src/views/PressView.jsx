import { useEffect, useRef, useState } from "react";
import { PublicContactLine, PublicDocumentShell } from "../components/PublicDocumentShell.jsx";
import { useLang } from "../lib/LanguageContext.jsx";
import { usePageMetadata } from "../lib/pageMetadata.js";
import { OFFICIAL_SITE } from "../lib/officialSite.js";
import { pressPictures } from "../lib/pressPictures.js";
import { publicContact } from "../lib/publicContact.js";
import editionColors from "../../config/edition-colors.json" with { type: "json" };
import "./publicPages.css";
import "./pressView.css";

// The official site's press kit: descriptions in three lengths with a Copy
// button, the facts, what the product does area by area, the mark files, colors
// and type, and the press contact. The build copies the mark files from
// branding/official/ to /press/logo/ (scripts/lib/brand-vite-plugin.mjs).
// Screenshots show once their files exist (src/lib/pressPictures.js).
const LOGO = "/press/logo";
const BOILERPLATES = [
  { id: "b50", paragraphs: ["press.b50.body"] },
  { id: "b100", paragraphs: ["press.b100.body"] },
  { id: "b250", paragraphs: ["press.b250.p1", "press.b250.p2", "press.b250.p3", "press.b250.p4"] },
];
const AREAS = ["operations", "lifecycle", "resistance", "bargaining", "committee", "issues", "voting", "rights", "messages", "allies", "privacy"];
const MARKS = [
  { key: "tile", image: "mark-tile.svg", downloads: [["SVG", "mark-tile.svg"], ["PNG 1024", "mark-tile-1024.png"], ["PNG 512", "mark-tile-512.png"]] },
  { key: "onDark", image: "mark-on-dark.svg", swatch: "dark", downloads: [["SVG", "mark-on-dark.svg"]] },
];
const MARK_RULES = ["1", "2", "3", "4"];
// The values come from the color lock, so this page cannot drift from it. A
// swatch is a picture of the value, never text on it.
const LOOK_COLORS = ["pine", "green", "gold", "terra", "canvas", "card", "ink", "sec", ["soft", "green-soft"]]
  .map((entry) => (Array.isArray(entry) ? entry : [entry, entry]))
  .map(([key, token]) => [key, editionColors.website.tokens[`--sg-color-${token}`]]);
const LOOK_TYPE = [["display", "var(--display)"], ["body", "\"Public Sans\", sans-serif"], ["mono", "\"Spline Sans Mono\", monospace"]];
const COPIED_RESET_MS = 2200;

function boilerplateText(source) {
  return [...source.querySelectorAll("p")].map((paragraph) => paragraph.textContent.trim()).join("\n\n");
}

// Copy uses the Clipboard API; where it is missing or refused, the text is
// selected so the visitor can copy it by hand. Nothing leaves the page.
function CopyButton({ sourceId, label }) {
  const { t } = useLang();
  const [state, setState] = useState("idle");
  const timer = useRef(null);
  useEffect(() => () => clearTimeout(timer.current), []);

  const copy = () => {
    const source = document.getElementById(sourceId);
    if (!source) return;
    const fallback = () => {
      const range = document.createRange();
      range.selectNodeContents(source);
      const selection = window.getSelection();
      selection?.removeAllRanges();
      selection?.addRange(range);
      setState("selected");
    };
    const done = () => {
      setState("copied");
      clearTimeout(timer.current);
      timer.current = setTimeout(() => setState("idle"), COPIED_RESET_MS);
    };
    if (navigator.clipboard?.writeText) navigator.clipboard.writeText(boilerplateText(source)).then(done, fallback);
    else fallback();
  };

  return (
    <div className="press-copy-row">
      <button className="press-copy" type="button" aria-label={label} onClick={copy}>
        {t(state === "copied" ? "press.copied" : "press.copy")}
      </button>
      <p className="press-copy__note" aria-live="polite">
        {state === "copied" ? t("press.copiedNote") : state === "selected" ? t("press.selectedNote") : ""}
      </p>
    </div>
  );
}

function Downloads({ label, items }) {
  return (
    <div className="press-downloads" role="group" aria-label={label}>
      {items.map(([text, file]) => <a key={text} href={file} download={file.split("/").pop()}>{text}</a>)}
    </div>
  );
}

export function PressView() {
  const { t } = useLang();
  usePageMetadata("/press");
  const names = { operator: OFFICIAL_SITE.operator };
  const screens = pressPictures();
  const sections = [
    { id: "press-boilerplate", heading: t("press.boilerplate.title") },
    { id: "press-facts", heading: t("press.facts.title") },
    { id: "press-areas", heading: t("press.areas.title") },
    { id: "press-mark", heading: t("press.mark.title") },
    { id: "press-look", heading: t("press.look.title") },
    ...(screens.length ? [{ id: "press-screens", heading: t("press.screens.title") }] : []),
    { id: "press-contact", heading: t("press.contact.title") },
  ];
  const facts = [
    ["press.facts.product", "Union Ground"],
    ["press.facts.operator", OFFICIAL_SITE.operator],
    ["press.facts.serves", t("press.facts.servesValue")],
    ["press.facts.roles", t("press.facts.rolesValue")],
    ["press.facts.languages", t("press.facts.languagesValue")],
    ["press.facts.platforms", t("press.facts.platformsValue")],
    ["press.facts.price", t("press.facts.priceValue")],
    ["press.facts.status", t("press.facts.statusValue")],
    ["press.facts.website", OFFICIAL_SITE.website],
  ];
  return (
    <PublicDocumentShell eyebrow={t("press.eyebrow")} title={t("press.title")} intro={t("press.intro")} sections={sections}>
      <section id="press-boilerplate">
        <h2>{sections[0].heading}</h2>
        <p>{t("press.boilerplate.intro")}</p>
        {BOILERPLATES.map((item) => {
          const length = t(`press.${item.id}.title`);
          return (
            <div className="press-boilerplate" key={item.id}>
              <h3>{length}</h3>
              <div id={`press-${item.id}-text`}>
                {item.paragraphs.map((key) => <p key={key}>{t(key, names)}</p>)}
              </div>
              <CopyButton sourceId={`press-${item.id}-text`} label={t("press.copyAria", { length })} />
            </div>
          );
        })}
      </section>
      <section id="press-facts">
        <h2>{sections[1].heading}</h2>
        <dl className="press-areas">
          {facts.map(([labelKey, value]) => <div key={labelKey}><dt>{t(labelKey)}</dt><dd>{value}</dd></div>)}
        </dl>
      </section>
      <section id="press-areas">
        <h2>{sections[2].heading}</h2>
        <p>{t("press.areas.intro")}</p>
        <dl className="press-areas">
          {AREAS.map((area) => (
            <div key={area}><dt>{t(`press.areas.${area}.title`)}</dt><dd>{t(`press.areas.${area}.body`)}</dd></div>
          ))}
        </dl>
      </section>
      <section id="press-mark">
        <h2>{sections[3].heading}</h2>
        <p>{t("press.mark.body")}</p>
        <ul className="press-marks">
          {MARKS.map((mark) => {
            const name = t(`press.mark.${mark.key}`);
            return (
              <li key={mark.key}>
                <div className={`press-mark__swatch${mark.swatch ? ` press-mark__swatch--${mark.swatch}` : ""}`}>
                  <img src={`${LOGO}/${mark.image}`} alt="" width={96} height={96} loading="lazy" />
                </div>
                <strong>{name}</strong>
                <Downloads label={t("press.mark.downloads", { name })} items={mark.downloads.map(([text, file]) => [text, `${LOGO}/${file}`])} />
              </li>
            );
          })}
        </ul>
        <h3>{t("press.mark.rulesTitle")}</h3>
        <ul>
          {MARK_RULES.map((rule) => <li key={rule}>{t(`press.mark.rule${rule}`, names)}</li>)}
        </ul>
      </section>
      <section id="press-look">
        <h2>{sections[4].heading}</h2>
        <h3>{t("press.look.colors")}</h3>
        <ul className="press-swatches">
          {LOOK_COLORS.map(([key, value]) => (
            <li key={key}>
              <span className="press-swatch" style={{ background: value }} aria-hidden="true" />
              <span><strong>{t(`press.look.color.${key}`)}</strong> <code>{value}</code><br />{t(`press.look.color.${key}Use`)}</span>
            </li>
          ))}
        </ul>
        <h3>{t("press.look.type")}</h3>
        <ul className="press-type">
          {LOOK_TYPE.map(([key, family]) => (
            <li key={key}><strong style={{ fontFamily: family }}>{t(`press.look.font.${key}`)}</strong> {t(`press.look.font.${key}Use`)}</li>
          ))}
        </ul>
        <p>{t("press.look.fontsNote")}</p>
      </section>
      {screens.length > 0 && (
        <section id="press-screens">
          <h2>{t("press.screens.title")}</h2>
          <p>{t("press.screens.intro")}</p>
          <ul className="press-screens">
            {screens.map((screen) => {
              const name = t(`press.screens.${screen.key}.title`);
              return (
                <li key={screen.key} className={screen.width < 800 ? "press-screen--phone" : "press-screen--desktop"}>
                  <figure>
                    <img src={screen.src} srcSet={`${screen.src} 1x, ${screen.src2x} 2x`} alt={t(`press.screens.${screen.key}.alt`)} width={screen.width} height={screen.height} loading="lazy" />
                    <figcaption>{name}</figcaption>
                  </figure>
                  <Downloads label={t("press.screens.downloads", { name })} items={[["PNG 2×", screen.src2x], ["PNG 1×", screen.src]]} />
                </li>
              );
            })}
          </ul>
        </section>
      )}
      <section id="press-contact">
        <h2>{t("press.contact.title")}</h2>
        <PublicContactLine body={t("press.contact.body")} contact={publicContact("owner")} />
        <h3>{t("press.contact.social")}</h3>
        <ul>
          {OFFICIAL_SITE.socialAccounts.map((account) => (
            <li key={account.id}><a href={account.href} rel="noopener noreferrer">{account.handle ? `${account.network} ${account.handle}` : account.network}</a></li>
          ))}
        </ul>
      </section>
    </PublicDocumentShell>
  );
}
