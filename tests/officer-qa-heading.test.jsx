import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { OfficerQaView } from "../src/views/OfficerQaView.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { KeptDraftsProvider, useKeeper } from "../src/lib/keptDrafts.jsx";
import { buildQaActor } from "../src/lib/mi1QaWiring.js";

// App holds typed replies for every page (src/lib/keptDrafts.jsx).
const WithKeeper = ({ children }) => <KeptDraftsProvider keeper={useKeeper("steward")}>{children}</KeptDraftsProvider>;

describe("Q&A queue page title", () => {
  it.each([
    ["en", "Post official reply", "Next", "Previous", "Showing 6–7 of 7"],
    ["es", "Publicar respuesta oficial", "Siguiente", "Anterior", "Mostrando 6–7 de 7"],
  ])("keeps the reply forms to five at a time and retains the draft (%s)", async (lang, reply, next, previous, range) => {
    const actor = buildQaActor({ userId: "test-steward", organizationId: "test-org", chapterId: "test-chapter", organizationRoles: ["steward"], mfaSatisfied: true, selectedHat: "steward" });
    const questions = Array.from({ length: 7 }, (_, index) => ({
      id: `q-${index + 1}`, title: `Question ${index + 1}`, body: "Who can confirm the meeting date?",
      organizationId: "test-org", chapterId: "test-chapter", status: "open", authorDisplayName: "Test member",
    }));
    const api = { officerQueue: vi.fn(async () => ({ ok: true, value: questions })) };
    render(<LanguageProvider lang={lang}><WithKeeper><OfficerQaView lang={lang} actor={actor} api={api} /></WithKeeper></LanguageProvider>);
    await screen.findByText("Question 1");
    expect(screen.queryByText("Question 6")).not.toBeInTheDocument();
    const firstReply = screen.getAllByRole("textbox", { name: reply })[0];
    fireEvent.change(firstReply, { target: { value: "I’ll confirm the date with the chapter." } });
    const pager = within(screen.getByRole("navigation"));
    fireEvent.click(pager.getByRole("button", { name: next }));
    expect(screen.getAllByRole("textbox", { name: reply })).toHaveLength(2);
    expect(screen.getByText("Question 7")).toBeInTheDocument();
    expect(pager.getByText(range)).toBeInTheDocument();
    fireEvent.click(pager.getByRole("button", { name: previous }));
    expect(screen.getAllByRole("textbox", { name: reply })[0]).toHaveValue("I’ll confirm the date with the chapter.");
    expect(api.officerQueue).toHaveBeenCalledTimes(1);
  });

  it.each([
    {
      lang: "en",
      title: "Q&A queue",
      empty: "No open questions in your scope.",
      help: "When a worker asks a question in Worker questions, answer it here in the Post official reply field.",
      replyRules: "Official replies come from a committee member or officer. Workers cannot close these.",
    },
    {
      lang: "es",
      title: "Cola de preguntas",
      empty: "No hay preguntas abiertas en tu alcance.",
      help: "Cuando un trabajador plantee una pregunta en Preguntas de los trabajadores, respóndela aquí en el campo Publicar respuesta oficial.",
      replyRules: "Las respuestas oficiales las publica cualquier miembro del comité o dirigente. Los trabajadores no pueden cerrarlas.",
    },
  ])("explains the empty queue in $lang and owns one h1 when standalone", async ({ lang, title, empty, help, replyRules }) => {
    const api = { officerQueue: vi.fn(async () => ({ ok: true, value: [] })) };
    const actor = buildQaActor({ userId: "tamarack-steward", organizationId: "tamarack", chapterId: "tamarack-chapter", organizationRoles: ["steward"], mfaSatisfied: true, selectedHat: "steward" });
    const node = embedded => <LanguageProvider lang={lang}><OfficerQaView lang={lang} actor={actor} api={api} embedded={embedded} /></LanguageProvider>;
    const view = render(node(false));
    await screen.findByText(empty);
    expect(screen.getByText(help)).toBeVisible();
    expect(screen.getByText(replyRules)).toBeVisible();
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(title);
    view.rerender(node(true));
    expect(screen.queryByRole("heading", { level: 1 })).not.toBeInTheDocument();
    expect(screen.getByText(help)).toBeVisible();
    expect(screen.getByText(replyRules)).toBeVisible();
  });
});
