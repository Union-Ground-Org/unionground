import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { ProductHubView } from "../src/views/ProductHubView.jsx";
import { GroupTimeZonesProvider, normalizeGroupTimeZones } from "../src/lib/groupTimeZones.js";

const instant = "2026-07-27T14:00:00Z";
const thread = { id: "tamarack-thread", space_id: "tamarack-space", title: "Tamarack thread", kind: "issue", status: "open", posts: [{ id: "tamarack-post", body: "Tamarack message", created_at: instant }] };
const data = {
  member: { id: "tamarack-member", initials: "TM" }, roles: [],
  product: {
    spaces: [{ id: "tamarack-space", name: "Tamarack", visibility: "chapter", threads: [thread] }],
    documents: ["draft", "published", "archived", "tamarack-custom"].map((status, i) => ({ id: String(i), title: `Tamarack document ${i}`, document_type: "policy", version: 1, status })),
    intake: [{ id: "tamarack-intake", title: "Tamarack intake", category: "question", status: "new", created_at: instant }],
    records: [{ id: "tamarack-record", title: "Tamarack record", record_type: "decision", occurred_at: instant }],
    handshakes: [], governance: [], partnerOrgs: [],
  },
};
const show = (lang, value = data) => render(<LanguageProvider lang={lang}><ProductHubView data={value} /></LanguageProvider>);

describe("chapter hub reader-language formatting", () => {
  it.each(["en", "es"])("shows a singular thread and its Eastern post instant while group zones are held in %s", (lang) => {
    const { container } = show(lang);
    expect(screen.getByText(lang === "es" ? "1 hilo" : "1 thread")).toBeInTheDocument();
    // Record 12826 (U09-31): the status is a chip beside the kind.
    expect(screen.getByText(lang === "es" ? "Abierto" : "Open", { selector: ".sg-chip" })).toHaveClass("sg-chip--info");
    expect(screen.getByText(lang === "es" ? "Abierto" : "Open", { selector: ".sg-chip" }).parentElement).toHaveTextContent(lang === "es" ? "Problema Abierto" : "Issue Open");
    fireEvent.click(screen.getByRole("button", { name: /Tamarack thread/ }));
    const time = document.querySelector(".thread-message time");
    expect(time).toHaveAttribute("datetime", "2026-07-27T14:00:00.000Z");
    expect(time).toHaveTextContent(lang === "es" ? /27 jul 2026, 10:00 a\.\s*m\. EDT/ : "Jul 27, 2026, 10:00 AM EDT");
    expect(container.querySelector(".hub2-card__headmeta")).not.toHaveTextContent("threads");
    expect(thread.status).toBe("open");
  });

  it.each(["en", "es"])("keeps plural counts and translates resolved status in %s", (lang) => {
    show(lang, { ...data, product: { ...data.product, spaces: [{ ...data.product.spaces[0], threads: [thread, { ...thread, id: "tamarack-resolved", status: "resolved" }] }] } });
    expect(screen.getByText(lang === "es" ? "2 hilos" : "2 threads")).toBeInTheDocument();
    expect(screen.getByText(lang === "es" ? "Resuelto" : "Resolved", { selector: ".sg-chip" })).toHaveClass("sg-chip--ok");
  });

  it("translates document statuses, keeps custom statuses, and formats intake and record times in Spanish", () => {
    show("es");
    fireEvent.click(screen.getByRole("button", { name: "Biblioteca", exact: true }));
    // #12775: each row's meta line now leads with the document type.
    ["Borrador", "Publicado", "Archivado", "tamarack-custom"].forEach(label => expect(screen.getByText((text, node) => node?.classList?.contains("hub2-rowbtn__meta") && text.endsWith(`v1 · ${label}`))).toBeInTheDocument());
    fireEvent.click(screen.getByRole("button", { name: "Hazte oír", exact: true }));
    expect(document.querySelector(".hub2-thread time")).toHaveTextContent(/27 jul 2026, 10:00 a\.\s*m\. EDT/);
    fireEvent.click(screen.getByRole("button", { name: "El registro", exact: true }));
    expect(document.querySelector(".hub2-tl time")).toHaveAttribute("datetime", "2026-07-27T14:00:00.000Z");
    expect(document.querySelector(".hub2-tl time")).toHaveTextContent(/27 jul 2026, 10:00 a\.\s*m\. EDT/);
  });

  it("omits a malformed post instant instead of printing Invalid Date", () => {
    show("es", { ...data, product: { ...data.product, spaces: [{ ...data.product.spaces[0], threads: [{ ...thread, posts: [{ ...thread.posts[0], created_at: "invalid" }] }] }] } });
    fireEvent.click(screen.getByRole("button", { name: /Tamarack thread/ }));
    expect(document.querySelector(".thread-message time")).toBeNull();
    expect(document.body).not.toHaveTextContent("Invalid Date");
  });

  // #9530: once group zones are released, hub stamps use the open chapter's
  // clock (the reader's unit clock only when it belongs to that chapter) and
  // the organization's date order and clock, never Eastern or the device's.
  const zones = (memberClock) => normalizeGroupTimeZones({ released: true, organization: { timeZone: "America/Chicago" },
    chapters: [{ chapterId: "tamarack", timeZone: "America/Denver" }, { chapterId: "cedar", timeZone: "Asia/Kolkata" }],
    ...(memberClock ? { memberClock } : {}) });
  const showZoned = (lang, value, regionalFormats = null) => render(<LanguageProvider lang={lang} regionalFormats={regionalFormats}>
    <GroupTimeZonesProvider value={{ zones: value, ready: true }}><ProductHubView data={{ ...data, member: { ...data.member, chapterId: "tamarack" } }} /></GroupTimeZonesProvider>
  </LanguageProvider>);
  it.each([
    ["unit clock in the open campaign", { chapterId: "tamarack", timeZone: "America/Phoenix" }, /7:00.*MST/u],
    ["chapter clock with no unit clock", null, /8:00.*MDT/u],
    ["open chapter clock over another chapter's unit clock", { chapterId: "cedar", timeZone: "America/Phoenix" }, /8:00.*MDT/u],
  ].flatMap(([label, ...row]) => ["en", "es"].map((lang) => [label, lang, ...row])))("uses the %s once group zones are released (%s)", (_label, lang, memberClock, expected) => {
    vi.stubEnv("TZ", "Asia/Tokyo");
    showZoned(lang, zones(memberClock));
    fireEvent.click(screen.getByRole("button", { name: /Tamarack thread/ }));
    const time = document.querySelector(".thread-message time");
    expect(time).toHaveTextContent(expected);
    expect(time).toHaveTextContent(lang === "es" ? /27 jul 2026/u : /Jul 27, 2026/u);
    expect(time).toHaveAttribute("datetime", "2026-07-27T14:00:00.000Z");
    vi.unstubAllEnvs();
  });

  it("keeps the organization's day-first, 24-hour preference over a month-first locale on the held Eastern clock", () => {
    showZoned("en", normalizeGroupTimeZones(null), { country: "US", dateOrder: "DMY", clock: "h23" });
    fireEvent.click(screen.getByRole("button", { name: /Tamarack thread/ }));
    expect(document.querySelector(".thread-message time")).toHaveTextContent(/^27 Jul 2026, 10:00 EDT$/u);
  });
});

