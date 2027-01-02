import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { NotificationsDialog } from "../src/components/Dialogs.jsx";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";
import { nameReadableBallotNotices } from "../src/lib/notificationDestinations.js";
import { SearchView } from "../src/views/SearchView.jsx";

const opened = {
  id: "opened", kind: "votes", copy_key: "vote.opened", notice_ballot_id: "trustees",
  title: "Voting is open", body: "A new ballot is open for your vote. Open Voting to cast it.",
  created_at: "2026-12-02T09:00:00Z", read_at: null,
};
const closing = {
  ...opened, id: "closing", copy_key: null, notice_ballot_id: null,
  title: "Voting closes soon",
  body: "A ballot you can vote in closes within a day. Open Voice to cast your vote.",
};
const results = {
  ...opened, id: "results", copy_key: "vote.results", notice_ballot_id: null,
  title: "Ballot results are in", body: "Results are available for a recent ballot. Open Voice to see them.",
};

function noticesIn(lang, notifications, onOpenDestination) {
  return (
    <LanguageProvider lang={lang}>
      <NotificationsDialog notifications={notifications} onOpenDestination={onOpenDestination}
        onReadAll={vi.fn()} onClose={vi.fn()} />
    </LanguageProvider>
  );
}

describe("web ballot notice language", () => {
  it("switches the three stored English templates to Spanish with the same ballot link", () => {
    const ballot = { kind: "ballot", id: "trustees", title: "Elección de fideicomisarios · sede norte" };
    const notifications = nameReadableBallotNotices([opened, closing, results], [ballot], true);
    const open = vi.fn();
    const { rerender } = render(noticesIn("en", notifications, open));
    expect(screen.getByText(`Voting is open · ${ballot.title}`)).toBeVisible();
    expect(screen.getByText("Results are available for a recent vote. Open Voting to see them.")).toBeVisible();

    rerender(noticesIn("es", notifications, open));
    const button = screen.getByRole("button", { name: new RegExp(`La votación está abierta · ${ballot.title}`) });
    expect(button).toHaveTextContent("Hay una nueva votación abierta. Abre Votaciones para emitir tu voto.");
    expect(screen.getByText("La votación cierra pronto")).toBeVisible();
    expect(screen.getByText("Una votación en la que puedes participar cierra en menos de un día. Abre Votaciones para emitir tu voto.")).toBeVisible();
    expect(screen.getByText("Resultados de la votación")).toBeVisible();
    expect(screen.getByText("Ya están los resultados de una votación reciente. Abre Votaciones para verlos.")).toBeVisible();
    fireEvent.click(button);
    expect(open).toHaveBeenCalledExactlyOnceWith(
      { view: "voting", path: "/m/voting?ballot=trustees" }, notifications[0],
    );
  });

  it("uses English for a stored Spanish notice after switching back", () => {
    const spanish = {
      ...results, title: "Resultados de la votación",
      body: "Ya están los resultados de una votación reciente. Abre Votaciones para verlos.",
    };
    const { rerender } = render(noticesIn("es", [spanish]));
    expect(screen.getByText(spanish.title)).toBeVisible();
    rerender(noticesIn("en", [spanish]));
    expect(screen.getByText("Vote results are in")).toBeVisible();
    expect(screen.getByText("Results are available for a recent vote. Open Voting to see them.")).toBeVisible();
  });

  it("preserves notices with a different kind, key, title, or body", () => {
    render(noticesIn("es", [
      { ...opened, id: "different-kind", kind: "general" },
      { ...opened, id: "different-key", copy_key: "vote.results" },
      { ...opened, id: "different-title", title: "Voting is open · Authored suffix" },
      { ...opened, id: "different-body", body: `${opened.body} Written by the chapter.` },
    ]));
    expect(screen.getAllByText(opened.title)).toHaveLength(3);
    expect(screen.getAllByText(opened.body)).toHaveLength(3);
    expect(screen.getByText("Voting is open · Authored suffix")).toBeVisible();
    expect(screen.getByText(`${opened.body} Written by the chapter.`)).toBeVisible();
    expect(screen.queryByText("La votación está abierta")).not.toBeInTheDocument();
  });

  it("finds the Spanish search result by both the stored and displayed title", () => {
    const onOpenResult = vi.fn();
    render(
      <LanguageProvider lang="es">
        <SearchView data={{ notifications: [results] }} onOpenResult={onOpenResult} />
      </LanguageProvider>,
    );
    const input = screen.getByRole("searchbox");
    fireEvent.change(input, { target: { value: "Ballot results are in" } });
    expect(screen.getByRole("button", { name: /Resultados de la votación/ }))
      .toHaveTextContent("Ya están los resultados de una votación reciente. Abre Votaciones para verlos.");
    fireEvent.change(input, { target: { value: "Resultados de la votación" } });
    fireEvent.click(screen.getByRole("button", { name: /Resultados de la votación/ }));
    expect(onOpenResult).toHaveBeenCalledExactlyOnceWith({ notifications: true });
  });
});
