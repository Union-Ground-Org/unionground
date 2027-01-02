import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { MemberQaForum } from "../src/features/qa/MemberQaForum.jsx";
import { OfficerQaQueue } from "../src/features/qa/OfficerQaQueue.jsx";

// A SpokenMessage that says something now (#17086).
const SPOKEN = (_text, node) => node.matches('[aria-live="polite"][aria-atomic="true"]:not(:empty)');

const memberActor = {
  userId: "user-a",
  organizationId: "org-a",
  organizationStatus: "active",
  membershipStatus: "active",
  chapterId: "ch-a",
  organizationRoles: [],
  chapterRoles: [],
  mfaSatisfied: true,
};

const stewardActor = {
  ...memberActor,
  userId: "stew-a",
  organizationRoles: ["steward"],
};

const openQuestion = {
  id: "q-1",
  organizationId: "org-a",
  chapterId: "ch-a",
  authorId: "user-a",
  title: "When does overtime start after a forced stay?",
  body: "Night shift was held two hours past the posted end without a written order.",
  preview: "Night shift was held two hours past the posted end without a written order.",
  status: "open",
  upvoteCount: 2,
  replyCount: 0,
  officialReplyCount: 0,
  votedByMe: false,
  authorDisplayName: "Sam O.",
  authoredByMe: true,
  createdAt: "2026-08-21T12:00:00.000Z",
  replies: [],
};

const repliedQuestion = {
  ...openQuestion,
  status: "replied",
  replyCount: 1,
  officialReplyCount: 1,
  replies: [{
    id: "r-1",
    organizationId: "org-a",
    chapterId: "ch-a",
    questionId: "q-1",
    authorId: "stew-a",
    kind: "official",
    body: "Overtime starts after eight hours under Article 12.",
    accepted: false,
    upvoteCount: 1,
    votedByMe: false,
    authorDisplayName: "Sam O.",
    createdAt: "2026-08-21T13:00:00.000Z",
  }],
};

describe("CR-018 Q&A surfaces", () => {
  it("shows the current result count in Fern and keeps assistive announcements for an empty result", () => {
    const { rerender } = render(<MemberQaForum fern actor={memberActor} questions={[openQuestion]} />);
    const count = screen.getByText("1 question shown.");
    expect(count.closest(".fern-help-hero")).toBeInTheDocument();
    expect(count).toHaveClass("fern-help-figure");
    // It speaks when a person searches, not beside the notice of a saved change (#17086).
    expect(count).not.toHaveAttribute("aria-live");
    rerender(<MemberQaForum fern actor={memberActor} questions={[]} />);
    expect(screen.getByText("0 questions shown.")).toHaveClass("sr-only");
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "shift" } });
    expect(screen.getByText(SPOKEN)).toHaveTextContent("0 questions shown.");
  });

  it("delegates search to the server without erasing server-projected reply matches", async () => {
    const onSearch = vi.fn();
    render(<MemberQaForum actor={memberActor} questions={[openQuestion]} onSearch={onSearch} />);
    expect(screen.getByRole("heading", { name: "Worker questions" })).toBeInTheDocument();
    const search = screen.getByLabelText("Search questions");
    expect(search.closest(".qa-search__search")).toContainElement(screen.getByText("Search questions"));
    expect(screen.getByLabelText("Sort").closest(".qa-search__sort")).toContainElement(screen.getByText("Sort"));
    expect(screen.getByRole("button", { name: "All" }).closest(".qa-search__statuses")).toHaveAttribute("role", "group");
    expect(screen.getByText(openQuestion.title).closest("button")).toHaveClass("qa-result__open");
    fireEvent.change(screen.getByLabelText("Search questions"), { target: { value: "overtime" } });
    expect(screen.getByText("When does overtime start after a forced stay?")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Search questions"), { target: { value: "zzzz" } });
    expect(screen.getByText("When does overtime start after a forced stay?")).toBeInTheDocument();
    await waitFor(() => expect(onSearch).toHaveBeenLastCalledWith({ query: "zzzz", sort: "newest", status: "all" }));
    expect(screen.queryByLabelText("Post official reply")).not.toBeInTheDocument();
  });

  it("shows official replies and accept for the asker, follow-up only for members", async () => {
    const onAccept = vi.fn().mockResolvedValue({ ok: true });
    const onFollowUp = vi.fn().mockResolvedValue({ ok: true });
    render(
      <MemberQaForum
        actor={memberActor}
        selectedQuestion={repliedQuestion}
        onAccept={onAccept}
        onFollowUp={onFollowUp}
      />,
    );
    expect(screen.getByRole("heading", { level: 1 }).closest(".qa-detail__question")).toHaveTextContent(repliedQuestion.body);
    expect(screen.getByText(/Official reply/).closest("li")).toHaveClass("qa-detail__reply");
    expect(screen.getByText("Official replies are posted by the committee.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Accept answer" }));
    await waitFor(() => expect(onAccept).toHaveBeenCalledWith({ questionId: "q-1", replyId: "r-1", accepted: true }));
    fireEvent.change(screen.getByLabelText("Add a follow-up"), {
      target: { value: "The written order still has not been posted on the board." },
    });
    fireEvent.click(screen.getByRole("button", { name: "Post reply" }));
    await waitFor(() => expect(onFollowUp).toHaveBeenCalled());
  });

  it("does not offer the author-only follow-up composer to another member", () => {
    render(
      <MemberQaForum
        actor={{ ...memberActor, userId: "user-b" }}
        selectedQuestion={{ ...repliedQuestion, authoredByMe: false }}
        onFollowUp={vi.fn()}
      />,
    );
    expect(screen.queryByLabelText("Add a follow-up")).not.toBeInTheDocument();
  });

  it("lets a steward answer the officer queue and hides it from members", async () => {
    const onReply = vi.fn().mockResolvedValue({ ok: true });
    const { rerender } = render(
      <OfficerQaQueue actor={memberActor} questions={[openQuestion]} onReply={onReply} />,
    );
    expect(screen.getByText("You cannot do that in this role.")).toBeInTheDocument();

    rerender(<OfficerQaQueue actor={stewardActor} questions={[openQuestion]} onReply={onReply} />);
    expect(screen.getByRole("heading", { name: "Questions waiting" })).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Post official reply"), {
      target: { value: "Overtime starts after eight hours under Article 12." },
    });
    fireEvent.click(screen.getByRole("button", { name: "Post reply" }));
    await waitFor(() => expect(onReply).toHaveBeenCalledWith({
      questionId: "q-1",
      body: "Overtime starts after eight hours under Article 12.",
    }));
  });
});
