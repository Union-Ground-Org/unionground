import { describe, expect, it } from "vitest";
import { calendarMarkTitle } from "../src/alt/AltCalendar.jsx";

// UX-UNIONGROUND-AUDIT-WEB-CONTENT-CUT-OFF-MORE-PAGES-20261208 (#13072, area
// "member events calendar", finding U08-60): SAMPLE event titles begin with
// their chapter's name, so every day mark in the Fern calendar read
// "Transportati..." and the event itself never showed. A mark leaves out the
// event's own chapter name and the separator after it; the tooltip keeps the
// full title.
const event = (title, chapterName) => ({ type: "event", title, source: { chapterName } });

describe("a Fern calendar day mark", () => {
  it("leaves out the event's own chapter name and the separator after it", () => {
    expect(calendarMarkTitle(event("Transportation & Facilities chapter meeting", "Transportation & Facilities"))).toBe("Chapter meeting");
    expect(calendarMarkTitle(event("Transportation & Facilities: heat walk", "Transportation & Facilities"))).toBe("Heat walk");
    expect(calendarMarkTitle(event("Brightwater · General meeting", "Brightwater"))).toBe("General meeting");
    expect(calendarMarkTitle(event("Eastgate Care — open house", "Eastgate Care"))).toBe("Open house");
  });

  it("keeps a title that does not start with its campaign, or that is only the chapter's name", () => {
    expect(calendarMarkTitle(event("Chapter meeting", "Transportation & Facilities"))).toBe("Chapter meeting");
    expect(calendarMarkTitle(event("Transportation & Facilities", "Transportation & Facilities"))).toBe("Transportation & Facilities");
    expect(calendarMarkTitle({ type: "vote", title: "Contract vote" })).toBe("Contract vote");
    // A word that only begins with the chapter's name is not cut.
    expect(calendarMarkTitle(event("Brightwaterfront picnic", "Brightwater"))).toBe("Brightwaterfront picnic");
  });
});
