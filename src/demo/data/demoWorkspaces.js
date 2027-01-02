// Fictional desks for the pages that read their own server projection, not the
// member's session data: coordination, worker support, the question queue, the
// issue work hub, worker operations, pay rates and access history. Without
// these the demo opens each of them empty. The shapes are the ones their
// normalizers read; ../lib/demoDesks.js serves them, and nothing leaves the tab.
//
// Rows hold only the partner organizations, which are fictional; the demo
// organization's own id is stamped when a desk answers. The seed's own random
// numbers and clock are passed in, so two loads give the same rows. Lists that
// a page pages through hold more than one page on purpose.

import { DEMO_VIEWER_ID, DEMO_VISITOR_ID } from "../lib/demoDesks.js";

const PARTNERS = [
  { id: "partner-riverside-nurses", name: "Riverside Nurses Committee", summary: "Night-shift nurses organizing across two hospital campuses." },
  { id: "partner-eastgate-warehouse", name: "Eastgate Warehouse Workers", summary: "Pickers and drivers organizing for heat and break protections." },
  { id: "partner-lakeside-library", name: "Lakeside Library Workers", summary: "Library assistants and pages organizing for stable schedules." },
  { id: "partner-north-county-transit", name: "North County Transit Workers", summary: "Bus operators organizing for safer routes and rest time." },
];

const MISSIONS = [
  ["Staffing-ratio petition", "Collect signatures from every unit before the town hall with administration.", [
    "Map every unit's evening shift", "Hold ten one-on-one conversations", "Deliver the petition together",
  ]],
  ["Break-room heat survey", "Document temperatures in the laundry and kitchen break rooms for four weeks.", [
    "Place thermometers in three rooms", "Log readings twice a shift", "Share the summary at the meeting",
  ]],
  ["New-hire welcome team", "Make sure every new hire meets a coworker from the committee in their first week.", [
    "Build the welcome contact list", "Pair new hires with a buddy", "Collect first-month questions",
  ]],
  ["Card-count drive", "Reach a clear majority of signed authorization cards before the spring filing target.", [
    "Visit the overnight floor", "Answer common card questions", "Confirm counts by unit",
  ]],
];

const QA_QUESTIONS = [
  ["Can my supervisor ask whether I signed a card?", "A shift lead asked me in the hallway whether I signed. I didn't answer. Was that allowed, and what should I say next time?",
    "Questioning workers about their organizing is something the committee tracks. You don't have to answer. Write down the time, who asked and what was said, and send it to the committee so it goes in the record."],
  ["Is talking about the campaign on break okay?", "I want to talk with coworkers in the break room about the campaign. Can I be written up for that?",
    "Talking with coworkers about working conditions during breaks and in non-work areas is generally protected. Keep it to break time and non-work areas, and tell the committee if anyone tries to stop you."],
  ["Do I have to go to the meeting management scheduled about the campaign?", "There's a mandatory meeting on Thursday about \"the union question\". Do I have to attend?",
    "Rules on these meetings vary by state and change over time, so ask an organizer before Thursday. Either way, don't sign anything there, and write down what was said afterward."],
  ["Will signing a card be shared with my manager?", "If I sign an authorization card, who sees it?",
    "Cards go to the committee and, at filing time, to the labor board. The employer does not get the list of names from the committee."],
  ["How many cards do we need before filing?", "What's the target the committee is aiming for before we file?",
    "The committee aims for a clear majority well above the legal minimum before filing, so the campaign can absorb pressure. Current counts are shared at each campaign meeting."],
  ["Can part-time workers join the campaign?", "I work two shifts a week. Am I part of this?",
    "Regular part-time workers are usually in the same unit as full-time coworkers. The committee will confirm your job title is included."],
  ["What happens if I'm moved to a worse shift after the meeting?", "I spoke up at the last meeting and now my schedule changed. Is that retaliation?",
    "It may be. Write down the old and new schedule and when it changed, and tell the committee today so an organizer can follow up."],
  ["Can we wear campaign buttons at work?", "Some of us want to wear buttons on Friday. Is that okay?",
    "Wearing campaign buttons is often protected, with narrow exceptions. The committee is checking the dress-code policy and will confirm before Friday."],
];

const OPEN_QUESTION_TOPICS = [
  ["Who do I ask about the overnight staffing count?", "I'm on the overnight shift and don't know who collects our unit's numbers."],
  ["Can I bring a coworker to a meeting with HR?", "HR wants to meet about my attendance. Can a coworker from the committee come with me?"],
  ["Is there Spanish material for the next meeting?", "Several coworkers on my floor read Spanish first. Will the flyers be translated?"],
  ["How do I join the committee?", "I'd like to help with outreach on weekends. What's the first step?"],
  ["What should I do if someone tears down our flyers?", "The flyers in the break room were removed again this morning."],
  ["Can I record the next campaign meeting?", "I'd like to share it with coworkers who can't attend. Is that okay?"],
  ["Where do I report a heat problem?", "The laundry room was over 90 degrees today. Who logs that?"],
  ["Does the campaign cover agency staff?", "Several agency nurses work our floor every week. Are they part of this?"],
];

const SUPPORT_STEPS = [
  ["Meet your committee buddy", "A coworker from the committee introduces themselves and answers first questions."],
  ["Learn your organizing rights", "Read the short guide on talking with coworkers, breaks and what to do if questioned."],
  ["Join the campaign chat", "Turn on campaign messages so meeting changes reach you."],
  ["Come to one campaign meeting", "Meet the committee and hear the current plan."],
  ["Hold your first one-on-one", "Talk with one coworker about what they want to change at work."],
];

const HUB_WORKSPACES = [
  ["Staffing-ratio meeting with administration", "live", [
    ["union", "Minimum two aides per evening unit", "Workers ask that every evening unit is staffed with at least two aides before any new admissions.", "proposed"],
    ["management", "Float-pool coverage instead", "Administration offered float-pool coverage on short-staffed nights.", "countered"],
  ]],
  ["Break-room heat follow-up", "planning", [
    ["union", "Cooling in laundry and kitchen break rooms", "Install cooling in the two hottest break rooms and post daily temperature logs.", "draft"],
  ]],
  ["Schedule-posting agreement", "tentative_agreement", [
    ["joint", "Post schedules three weeks ahead", "Schedules are posted three weeks ahead, and changes after posting are offered first to volunteers.", "tentative"],
  ]],
];

const KNOWLEDGE_SOURCES = [
  ["Your right to talk about the campaign at work", "Rights guide §1", "rights", "Talking with coworkers about pay, schedules and safety during breaks and in non-work areas is generally protected. Write down any attempt to stop it and tell the committee.", ["breaks", "talking", "rights"]],
  ["What to do if you are questioned about the campaign", "Rights guide §2", "rights", "You do not have to answer questions about your organizing. Note who asked, when and what was said, and send it to the committee the same day.", ["questioned", "supervisor", "card"]],
  ["How authorization cards work", "Campaign FAQ §3", "faq", "Cards go to the committee and, at filing time, to the labor board. The employer does not receive the list of names from the committee.", ["cards", "filing", "privacy"]],
  ["Safe-staffing petition: our ask", "Campaign plan §1", "contract", "Every evening unit staffed with at least two aides before new admissions. The petition is delivered together at the staffing town hall.", ["staffing", "petition", "town hall"]],
  ["Reporting heat in break rooms", "Safety log §4", "faq", "Log the temperature twice a shift on the shared sheet. Readings above 85 degrees go to the committee and the safety contact the same day.", ["heat", "safety", "break room"]],
];

// Wage table rows: grade, title, job family, step-1 hourly rate in cents.
const PAY_GRADES = [
  ["CNA", "Certified nursing assistant", "Nursing", 2150],
  ["LPN", "Licensed practical nurse", "Nursing", 3100],
  ["DA", "Dietary aide", "Dietary", 1825],
  ["HK", "Housekeeper", "Environmental services", 1790],
];

const ACCESS_ACTORS = [
  ["coordinator", "Jordan Patel"],
  ["steward", "Sam Okafor"],
  ["admin", "Campaign admin"],
];

const OPERATIONS_JOB_TITLES = ["Certified nursing assistant", "Dietary aide", "Housekeeper", "Medical assistant", "Unit clerk", "Laundry attendant"];
const OPERATIONS_DEPARTMENTS = ["Nursing", "Dietary", "Environmental services", "Clinic", "Admissions"];
const OPERATIONS_LOCATIONS = ["North tower", "South tower", "Riverside clinic"];
const WELCOME_STEPS = [
  [0, "Welcome to the campaign", "Hi, I'm on the organizing committee. Welcome to the unit. Reply here with any question and a coworker will answer."],
  [3, "Meet your committee contact", "Your committee contact works your shift. They'll introduce themselves this week and tell you when we meet."],
  [10, "Your first meeting", "We meet Tuesdays at 6 PM in the north tower break room. Come for twenty minutes; you'll meet coworkers from every floor."],
];
const OPERATIONS_IMPORTS = [
  ["member", "south-tower-transfers.csv", 4], ["member", "evening-shift-updates.csv", 18], ["member", "new-hires-november.csv", 12],
  ["grievance", "open-issues-from-spreadsheet.csv", 7], ["member", "language-preferences.csv", 40], ["member", "clinic-roster.csv", 22],
  ["member", "dietary-roster.csv", 15], ["grievance", "schedule-issues.csv", 5], ["member", "badge-numbers.csv", 60],
  ["member", "housekeeping-roster.csv", 19], ["member", "admissions-roster.csv", 9], ["member", "first-roster.csv", 120],
];

function personLabel(person) {
  return person?.fullName || "Coworker";
}

export function buildDemoWorkspaces({ random, iso, home, homeRoster, viewer = null }) {
  const coworkers = homeRoster.filter((person) => !person.roles.includes("steward"));
  const committee = homeRoster.filter((person) => person.roles.includes("steward"));
  const pick = (list) => list[random.int(0, list.length - 1)];

  // --- Coordination: missions, partner network, coalitions, operations,
  // chapter coverage and mobilization, newest first, two record pages. ---
  const records = [];
  const record = (fields) => { records.push({ status: "active", visibility: "members", config: {}, ...fields }); };
  MISSIONS.forEach(([title, summary, objectives], index) => {
    const missionId = `demo-mission-${index + 1}`;
    record({ id: missionId, kind: "mission", title, summary, chapterId: home.id, createdAt: iso(60 + index * 9), updatedAt: iso(index * 2, 15) });
    objectives.forEach((objective, step) => record({
      id: `${missionId}-objective-${step + 1}`, kind: "mission_objective", parentId: missionId, title: objective,
      summary: `Part of ${title.toLowerCase()}.`, config: { points: 10 + step * 5 },
      completedByCaller: step === 0 && index < 2, createdAt: iso(58 + index * 9), updatedAt: iso(index * 2 + step + 1, 11),
    }));
  });
  PARTNERS.forEach((partner, index) => {
    const linkId = `demo-network-link-${index + 1}`;
    record({ id: linkId, kind: "network_link", title: `Network link with ${partner.name}`, summary: partner.summary, partnerOrganizationId: partner.id, visibility: "staff", createdAt: iso(200 + index * 20), updatedAt: iso(5 + index * 3, 10) });
    record({ id: `demo-network-conversation-${index + 1}`, kind: "network_conversation", parentId: linkId, title: `Shared channel with ${partner.name}`, summary: "Campaign-to-campaign updates and meeting swaps.", partnerOrganizationId: partner.id, createdAt: iso(190 + index * 20), updatedAt: iso(1 + index, 16) });
  });
  record({ id: "demo-network-request-1", kind: "network_request", parentId: "demo-network-link-1", title: "Borrow the heat-survey template", summary: "Riverside asked for our break-room survey sheet.", partnerOrganizationId: PARTNERS[0].id, status: "requested", visibility: "staff", createdAt: iso(4), updatedAt: iso(3, 9) });
  record({ id: "demo-coalition-1", kind: "coalition", title: "Care Workers Safe Staffing Coalition", summary: "Four campaigns coordinating staffing petitions across the county.", visibility: "staff", createdAt: iso(150), updatedAt: iso(6, 13) });
  record({ id: "demo-coalition-campaign-1", kind: "coalition_campaign", parentId: "demo-coalition-1", title: "County-wide staffing day of action", summary: "One coordinated petition delivery across every member campaign.", createdAt: iso(120), updatedAt: iso(2, 12) });
  record({ id: "demo-coalition-item-1", kind: "coalition_work_item", parentId: "demo-coalition-campaign-1", title: "Shared petition wording", summary: "Final wording goes to a coalition vote.", status: "draft", visibility: "staff", createdAt: iso(30), updatedAt: iso(8, 14) });
  record({ id: "demo-export-schedule-1", kind: "network_export_schedule", title: "Weekly card-count summary", summary: "Aggregate counts by unit, no names.", visibility: "staff", config: { format: "csv", dataset: "coordination_records" }, createdAt: iso(90), updatedAt: iso(7, 8) });
  record({ id: "demo-handshake-1", kind: "handshake_workspace_item", title: "Introductory call with Riverside", summary: "Agenda: shared trainings and a joint town hall.", visibility: "staff", status: "draft", createdAt: iso(12), updatedAt: iso(9, 10) });
  record({ id: "demo-committee-1", kind: "committee", title: `${home.name} organizing committee`, summary: "Weekly committee huddle, Tuesdays at 6 PM.", chapterId: home.id, createdAt: iso(400), updatedAt: iso(1, 18) });
  record({ id: "demo-coverage-1", kind: "coverage_schedule", title: "Weekend committee coverage", summary: "A committee member is on call for questions every weekend shift.", chapterId: home.id, createdAt: iso(70), updatedAt: iso(10, 9) });
  record({ id: "demo-microsite-1", kind: "microsite_page", title: "Why we're organizing", summary: "Public page for coworkers who want to learn more.", chapterId: home.id, status: "draft", createdAt: iso(40), updatedAt: iso(11, 15) });
  record({ id: "demo-mobilization-1", kind: "mobilization_campaign", title: "Town hall turnout", summary: "Bring every unit to the staffing town hall.", visibility: "staff", createdAt: iso(25), updatedAt: iso(2, 17) });
  record({ id: "demo-mobilization-cohort-1", kind: "mobilization_cohort", parentId: "demo-mobilization-1", title: "Evening shift callers", summary: "Twelve committee members calling the evening shift.", visibility: "staff", createdAt: iso(24), updatedAt: iso(3, 17) });
  // Older finished objectives fill the second page the desk pages to.
  for (let index = 0; index < 32; index += 1) {
    const [title] = MISSIONS[index % MISSIONS.length];
    record({
      id: `demo-history-objective-${index + 1}`, kind: "mission_objective", parentId: `demo-mission-${(index % MISSIONS.length) + 1}`,
      title: `${title}: week ${index + 1} check-in`, summary: "Completed check-in from an earlier phase of the campaign.",
      status: "completed", config: { points: 10 }, completedByCaller: random.chance(0.4),
      createdAt: iso(100 + index * 6), updatedAt: iso(40 + index * 6, 12),
    });
  }
  records.sort((left, right) => right.updatedAt.localeCompare(left.updatedAt) || right.id.localeCompare(left.id));

  const conversations = records.filter((row) => row.kind === "network_conversation");
  const messageBodies = [
    "Our heat-survey sheet is attached in the shared folder.",
    "Can someone from your committee speak at our Thursday meeting?",
    "We reached a majority on the evening floor this week.",
    "Swapping meeting rooms next month works for us.",
    "Thanks for the training slides; we used them on Saturday.",
    "The county staffing petition wording is ready for review.",
  ];
  const messages = [];
  for (let index = 0; index < 40; index += 1) {
    const conversation = conversations[index % conversations.length];
    const fromHere = index % 3 !== 0;
    messages.push({
      id: `demo-coordination-message-${index + 1}`,
      conversationId: conversation.id,
      body: pick(messageBodies),
      senderOrganizationId: fromHere ? null : conversation.partnerOrganizationId,
      createdAt: iso(index * 2, random.int(8, 19), random.int(0, 59)),
    });
  }
  messages.sort((left, right) => right.createdAt.localeCompare(left.createdAt) || right.id.localeCompare(left.id));

  const coordination = {
    records,
    messages,
    resources: [],
    exportRuns: [],
    outreach: [],
    networkAccessEvents: PARTNERS.slice(0, 3).map((partner, index) => ({
      id: `demo-network-access-${index + 1}`, action: index === 0 ? "message_sent" : "resource_requested",
      outcome: "allowed", actorOrganizationId: index === 1 ? partner.id : null, createdAt: iso(index + 1, 12),
    })),
    // Votes are kept per organization, as organization_coalition_decision_votes
    // does; two partner campaigns have approved, and the demo organization's
    // approval reaches the threshold and authorizes the work item.
    coalitionDecisions: [
      { id: "demo-coalition-decision-1", campaignId: "demo-coalition-campaign-1", subjectRecordId: "demo-coalition-item-1", title: "Adopt shared petition wording", status: "open", requiredApprovals: 3, action: "authorize_work", rationale: "Every campaign delivers the same ask on the day of action.", votes: { [PARTNERS[0].id]: "approve", [PARTNERS[1].id]: "approve" }, createdAt: iso(7, 10), resolvedAt: null },
    ],
    // The organizations taking part in each shared record. organizationId null
    // is the demo organization itself, which the in-tab desk resolves. The
    // coalition, its campaign and the work item hold four campaigns.
    organizationParticipants: ["demo-coalition-1", "demo-coalition-campaign-1", "demo-coalition-item-1"].flatMap((recordId) => [
      { recordId, organizationId: null, role: "owner", status: "active" },
      ...PARTNERS.slice(0, 3).map((partner) => ({ recordId, organizationId: partner.id, role: "member", status: "active" })),
    ]),
    // The person viewing the demo has joined every mission, so completing an
    // objective adds to their points, as the real desk requires.
    userParticipants: records.filter((row) => row.kind === "mission").map((row, index) => ({
      recordId: row.id, userId: DEMO_VISITOR_ID, role: "participant", status: "active", points: index < 2 ? 10 : 0,
    })),
    directory: PARTNERS.map((partner) => ({ organizationId: partner.id, displayName: partner.name, summary: partner.summary, contactMode: "committee_contact", parentOrganizationId: null })),
  };

  // --- Member support: rights checklists, accommodations, the HR contact
  // log, the onboarding program and plans, mentorship and handoffs. This is
  // the organization's whole desk; the in-tab adapter projects it per viewer
  // exactly as get_member_support_workspace does (a worker sees only their
  // own rows and pairings, staff see the organization's). Rows owned by the
  // person viewing the demo carry DEMO_VIEWER_ID, which the adapter resolves
  // to the visitor's own id. ---
  const coworker = (index) => coworkers[index % coworkers.length];
  const steward = (index) => committee[index % Math.max(committee.length, 1)];
  const viewerLabel = viewer?.fullName || "You";
  const onboardingProgram = SUPPORT_STEPS.map(([title, description], index) => ({ id: `demo-onboarding-step-${index + 1}`, title, description, position: index + 1, active: true }));
  const onboardingPlans = [
    { id: "demo-onboarding-plan-self", memberUserId: DEMO_VIEWER_ID, memberLabel: viewerLabel, status: "in_progress", completedStepIds: onboardingProgram.slice(0, 2).map((step) => step.id), startedAt: iso(20, 9), assignedAt: iso(20, 9), assignedByLabel: "Sam Okafor", autoEnrolled: false, stalled: false },
    ...Array.from({ length: 8 }, (_, index) => {
      const person = coworker(index + 3);
      const done = onboardingProgram.slice(0, index % (onboardingProgram.length + 1)).map((step) => step.id);
      return {
        id: `demo-onboarding-plan-${index + 1}`, memberUserId: person.userId, memberLabel: personLabel(person),
        status: done.length === 0 ? "not_started" : done.length === onboardingProgram.length ? "completed" : "in_progress",
        completedStepIds: done, startedAt: done.length ? iso(10 + index * 4, 10) : null, assignedAt: iso(10 + index * 4),
        assignedByLabel: "Sam Okafor", autoEnrolled: index % 3 === 0, stalled: index === 2,
      };
    }),
  ];
  const handoffNotes = [
    "Moving to evenings; please pick up the schedule question.",
    "Heat survey contact for the laundry room.",
    "New hire on the overnight floor; first one-on-one is next week.",
    "Asked about part-time eligibility; needs a follow-up call.",
    "Transferring units after the reorganization.",
    "Wants help preparing for a meeting with HR.",
  ];
  const handoffStatuses = ["pending", "acknowledged", "acknowledged", "declined", "pending", "cancelled", "acknowledged"];
  const handoffs = Array.from({ length: 24 }, (_, index) => {
    const status = handoffStatuses[index % handoffStatuses.length];
    const direction = ["incoming", "outgoing", "overseen"][index % 3];
    const member = coworker(index + 8);
    const from = steward(index + 2);
    const to = steward(index + 3);
    const createdAt = iso(1 + index * 3, 9 + (index % 8));
    return {
      id: `demo-handoff-${String(index + 1).padStart(2, "0")}`, memberId: member.userId, memberName: personLabel(member),
      fromStewardId: from?.userId || null, fromStewardName: personLabel(from), toStewardId: to?.userId || null, toStewardName: personLabel(to),
      direction, status, note: handoffNotes[index % handoffNotes.length], createdAt,
      acknowledgedAt: status === "acknowledged" ? iso(index * 3, 15) : null,
      resolvedAt: ["declined", "cancelled"].includes(status) ? iso(index * 3, 15) : null,
    };
  });
  const memberSupport = {
    viewerLabel,
    emergencyChecklists: [
      { id: "demo-checklist-self", memberUserId: DEMO_VIEWER_ID, memberLabel: viewerLabel, scenario: "pre_discipline_response", status: "draft", completedSteps: [0], notes: "Write down the dates of the schedule changes before Friday.", updatedAt: iso(3, 19) },
      { id: "demo-checklist-1", memberUserId: coworker(0).userId, memberLabel: personLabel(coworker(0)), scenario: "disciplinary_meeting", status: "alerted", completedSteps: [0, 1], notes: "Meeting with the unit manager at 3 PM.", alertedAt: iso(1, 13), updatedAt: iso(1, 13) },
      { id: "demo-checklist-2", memberUserId: coworker(1).userId, memberLabel: personLabel(coworker(1)), scenario: "unsafe_work", status: "resolved", completedSteps: [0, 1, 2, 3], notes: "Laundry room vent fixed.", alertedAt: iso(9, 10), resolvedAt: iso(7, 16), updatedAt: iso(7, 16) },
    ],
    accommodations: [
      { id: "demo-accommodation-self-1", memberUserId: DEMO_VIEWER_ID, memberLabel: viewerLabel, requestType: "schedule", description: "No back-to-back doubles while I finish my evening classes.", status: "submitted", submittedAt: iso(5, 8), updatedAt: iso(5, 8) },
      { id: "demo-accommodation-self-2", memberUserId: DEMO_VIEWER_ID, memberLabel: viewerLabel, requestType: "equipment", description: "A lift-assist belt for the transfer station.", status: "approved", staffNote: "Approved by the unit manager; belt is at the nurses' station.", submittedAt: iso(45, 11), resolvedAt: iso(38, 15), updatedAt: iso(38, 15) },
      { id: "demo-accommodation-1", memberUserId: coworker(2).userId, memberLabel: personLabel(coworker(2)), requestType: "schedule", description: "Day shifts only for six weeks after surgery.", status: "under_review", submittedAt: iso(6, 9), updatedAt: iso(4, 11) },
      { id: "demo-accommodation-2", memberUserId: coworker(3).userId, memberLabel: personLabel(coworker(3)), requestType: "equipment", description: "A standing mat at the intake desk.", status: "approved", staffNote: "Approved by the unit manager.", submittedAt: iso(30, 10), resolvedAt: iso(21, 15), updatedAt: iso(21, 15) },
      { id: "demo-accommodation-3", memberUserId: coworker(4).userId, memberLabel: personLabel(coworker(4)), requestType: "communication", description: "Written instructions for schedule changes.", status: "submitted", submittedAt: iso(2, 14), updatedAt: iso(2, 14) },
    ],
    hrDirectory: { id: "demo-hr-directory", name: "Dana Whitfield", title: "HR business partner", department: "Human Resources", email: "hr-desk@harborview-care.example", phone: "(617) 555-0142", hours: "Weekdays 8 AM to 4 PM", notes: "Ask for written answers to schedule questions.", enabled: true },
    hrContacts: [
      { id: "demo-hr-contact-self", memberUserId: DEMO_VIEWER_ID, memberLabel: viewerLabel, channel: "email", purpose: "Posted schedule changed without notice", disposition: "follow_up_due", note: "HR said they would answer in writing by Friday.", occurredAt: iso(4, 10), followUpOn: iso(-3).slice(0, 10), createdAt: iso(4, 10) },
      { id: "demo-hr-contact-1", memberUserId: coworker(2).userId, memberLabel: personLabel(coworker(2)), channel: "email", purpose: "Accommodation paperwork", disposition: "follow_up_due", note: "HR asked for a doctor's note.", occurredAt: iso(3, 11), followUpOn: iso(-4).slice(0, 10), createdAt: iso(3, 11) },
      { id: "demo-hr-contact-2", memberUserId: coworker(5).userId, memberLabel: personLabel(coworker(5)), channel: "meeting", purpose: "Schedule change question", disposition: "resolved", note: "Schedule restored for next month.", occurredAt: iso(12, 15), createdAt: iso(12, 15) },
    ],
    onboardingProgram,
    onboardingPlans,
    mentorshipPairs: [
      { id: "demo-mentorship-self", mentorUserId: steward(0)?.userId || "demo-mentor-self", menteeUserId: DEMO_VIEWER_ID, mentorLabel: personLabel(steward(0)), menteeLabel: viewerLabel, status: "active", startedOn: iso(25).slice(0, 10),
        goals: [{ id: "demo-goal-self-1", title: "Hold a first one-on-one with a coworker", completed: true, completedAt: iso(10, 17) }, { id: "demo-goal-self-2", title: "Bring two coworkers to the town hall", completed: false }],
        notes: [{ id: "demo-mentor-note-self", authorLabel: personLabel(steward(0)), body: "Good first conversation; next, practice the card questions together.", createdAt: iso(9, 18) }] },
      { id: "demo-mentorship-1", mentorUserId: steward(0)?.userId || "demo-mentor-1", menteeUserId: coworker(6).userId, mentorLabel: personLabel(steward(0)), menteeLabel: personLabel(coworker(6)), status: "active", startedOn: iso(40).slice(0, 10),
        goals: [{ id: "demo-goal-1", title: "Lead a one-on-one conversation", completed: true, completedAt: iso(12, 16) }, { id: "demo-goal-2", title: "Speak at a campaign meeting", completed: false }],
        notes: [{ id: "demo-mentor-note-1", authorLabel: personLabel(steward(0)), body: "Practiced the card conversation; ready for the overnight floor.", createdAt: iso(5, 18) }] },
      { id: "demo-mentorship-2", mentorUserId: steward(1)?.userId || "demo-mentor-2", menteeUserId: coworker(7).userId, mentorLabel: personLabel(steward(1)), menteeLabel: personLabel(coworker(7)), status: "completed", startedOn: iso(120).slice(0, 10), endedOn: iso(30).slice(0, 10), outcome: "Now runs the weekend welcome team.", goals: [{ id: "demo-goal-3", title: "Run a new-hire welcome", completed: true, completedAt: iso(35, 12) }], notes: [] },
    ],
    mentorshipDirectory: coworkers.slice(0, 12).map((person) => ({ userId: person.userId, label: personLabel(person), chapterId: person.chapterId })),
    stewardDirectory: committee.slice(0, 8).map((person) => ({ userId: person.userId, label: personLabel(person) })),
    handoffs,
  };
  const onboardingOversight = { stalledFlagEnabled: true, stalledAfterDays: 14, stalledBelowPercent: 50, staffOverridesEnabled: true, autoEnrollEnabled: true };

  // --- Questions: answered history plus an open queue longer than one page. ---
  const qaQuestions = [];
  QA_QUESTIONS.forEach(([title, body, answer], index) => {
    const author = coworker(index + 10);
    const replyId = `demo-qa-reply-${index + 1}`;
    const accepted = index % 2 === 0;
    const createdAt = iso(20 + index * 5, 10);
    qaQuestions.push({
      id: `demo-qa-answered-${index + 1}`, chapterId: home.id, authorId: author.userId, authorDisplayName: personLabel(author),
      title, body, status: accepted ? "accepted" : "replied", acceptedReplyId: accepted ? replyId : null,
      upvoteCount: random.int(2, 24), voterIds: [], createdAt, updatedAt: iso(18 + index * 5, 15), deletedAt: null,
      replies: [{ id: replyId, kind: "official", body: answer, authorDisplayName: "Sam Okafor", accepted, upvoteCount: random.int(1, 12), voterIds: [], createdAt: iso(18 + index * 5, 15), updatedAt: iso(18 + index * 5, 15), deletedAt: null }],
    });
  });
  for (let index = 0; index < 64; index += 1) {
    const [title, body] = OPEN_QUESTION_TOPICS[index % OPEN_QUESTION_TOPICS.length];
    const author = coworker(index + 20);
    const createdAt = iso(index, random.int(7, 21), random.int(0, 59));
    qaQuestions.push({
      id: `demo-qa-open-${String(index + 1).padStart(2, "0")}`, chapterId: home.id, authorId: author.userId, authorDisplayName: personLabel(author),
      title: index < OPEN_QUESTION_TOPICS.length ? title : `${title} (${author.fullName.split(" ")[0]})`, body,
      status: "open", acceptedReplyId: null, upvoteCount: random.int(0, 9), voterIds: [], createdAt, updatedAt: createdAt, deletedAt: null, replies: [],
    });
  }

  // --- Issue work hub: management meetings with proposals and a timeline,
  // and one recovered intake draft. ---
  const caseworkHub = {
    workspaces: HUB_WORKSPACES.map(([title, status, proposals], index) => {
      const workspaceId = `demo-hub-workspace-${index + 1}`;
      return {
        id: workspaceId, chapter_id: home.id, title, status, starts_at: iso(index * 6 + 2, 15), created_at: iso(30 + index * 10), updated_at: iso(index + 1, 16),
        proposals: proposals.map(([side, proposalTitle, body, proposalStatus], position) => ({
          id: `${workspaceId}-proposal-${position + 1}`, workspace_id: workspaceId, side, title: proposalTitle, body, status: proposalStatus,
          response_due_at: iso(-(7 + position * 3), 17), position: position + 1, created_at: iso(10 + index), updated_at: iso(index + 1, 11),
        })),
        events: [
          { id: `${workspaceId}-event-1`, workspace_id: workspaceId, proposal_id: null, event_type: "pulse", body: "Committee is aligned; evening shift will attend.", pulse: index === 0 ? "watch" : "steady", created_at: iso(index + 1, 18) },
          { id: `${workspaceId}-event-2`, workspace_id: workspaceId, proposal_id: null, event_type: "note", body: "Notes from the last meeting are in the campaign folder.", pulse: null, created_at: iso(index + 3, 12) },
        ],
      };
    }),
    drafts: [
      { id: "demo-hub-draft-1", chapter_id: home.id, member_user_id: null, case_id: null, payload: { title: "Overnight float coverage", notes: "Two coworkers report float staff pulled mid-shift three nights this week." }, revision: 3, created_at: iso(2, 9), updated_at: iso(1, 20) },
    ],
    patterns: [],
  };

  // --- Access history: who on the committee opened the demo worker's
  // records, and why, over the last few months. ---
  const accessHistory = ["viewed_profile", "viewed_case", "updated_case", "viewed_profile", "granted_role", "viewed_case"].map((action, index) => {
    const [actorRole, actorLabel] = ACCESS_ACTORS[index % ACCESS_ACTORS.length];
    return {
      id: `demo-access-${index + 1}`, actorUserId: `demo-access-actor-${actorRole}`, actorRole, actorLabel, action,
      entityType: action === "granted_role" ? "role_grant" : action.endsWith("case") ? "case" : "member",
      entityId: action.endsWith("case") ? "ISS-2026-104" : null, daysAgo: 2 + index * 9,
    };
  });

  // --- Guide knowledge: the campaign's verified, published sources, which
  // the Library tab lists and the Guide answers from. ---
  const knowledge = KNOWLEDGE_SOURCES.map(([title, ref, kind, body, keywords], index) => ({
    id: `demo-knowledge-${index + 1}`, slug: `demo-knowledge-${index + 1}`, chapterId: home.id, kind, title, ref, body, keywords,
    orderIndex: index, status: "published", version: 1 + (index % 3),
    createdBy: "demo-access-actor-coordinator", updatedBy: "demo-access-actor-coordinator",
    verifiedBy: "demo-access-actor-coordinator", verifiedAt: iso(14 + index * 6, 10),
    createdAt: iso(60 + index * 9, 10), updatedAt: iso(14 + index * 6, 10),
  }));

  // --- Pay scale: the wage table the campaign's committee keeps for its
  // job titles, two effective dates so Compare has a raise to show. ---
  const payScale = {
    grades: PAY_GRADES.map(([grade, title, jobFamily]) => ({ grade, title, jobFamily, stepCount: 5, description: `${title} hourly rates by years of service.` })),
    steps: PAY_GRADES.flatMap(([grade, , , baseCents]) => ["2026-01-01", "2027-01-01"].flatMap((effectiveOn, year) =>
      [1, 2, 3, 4, 5].map((stepNumber) => ({ grade, stepNumber, effectiveOn, hourlyRateCents: Math.round(baseCents * (1 + 0.025 * (stepNumber - 1)) * (1 + 0.03 * year)) })))),
  };

  // --- Worker operations (the Admin's directory, welcome campaigns and
  // imports): operational records for the home unit's workers, more than one
  // directory page; a running welcome campaign with its steps and paged
  // enrollments; and the past imports, one of them validated and waiting to be
  // committed. Built from the index only, so nothing above moves. ---
  const operationsPeople = homeRoster.slice(0, 60);
  const workEmail = (person) => `${person.fullName.toLowerCase().replace(/[^a-z]+/g, ".").replace(/^\.|\.$/g, "")}.${person.userId.replace(/\D/g, "")}@harborview-care.example`;
  const operationsDirectory = operationsPeople.map((person, index) => ({
    userId: person.userId, fullName: person.fullName, initials: person.initials, chapterId: person.chapterId, chapterName: person.chapterName,
    roles: person.roles, email: workEmail(person), version: 1 + (index % 3),
    profile: index % 9 === 8 ? {} : {
      memberNumber: `HCU-${1040 + index}`, jobTitle: OPERATIONS_JOB_TITLES[index % OPERATIONS_JOB_TITLES.length],
      department: OPERATIONS_DEPARTMENTS[index % OPERATIONS_DEPARTMENTS.length], workLocation: OPERATIONS_LOCATIONS[index % OPERATIONS_LOCATIONS.length],
      hireDate: iso(300 + index * 41).slice(0, 10), membershipClass: index % 4 === 0 ? "Part-time" : "Full-time",
      preferredLanguage: index % 5 === 0 ? "es" : "en", administrativeNotes: "",
    },
    updatedAt: iso(3 + index, 10), updatedByName: "Campaign admin",
  }));
  const welcomeSteps = WELCOME_STEPS.map(([delayDays, subject, body], index) => ({ id: `demo-welcome-step-${index + 1}`, position: index + 1, delayDays, locale: "en", subject, body, active: true }));
  const welcomeEnrollments = operationsPeople.slice(0, 14).map((person, index) => {
    const sent = Math.min(index % 4, welcomeSteps.length);
    const state = index === 3 ? "paused" : index >= 11 ? "completed" : "active";
    return {
      id: `demo-welcome-enrollment-${String(index + 1).padStart(2, "0")}`, memberUserId: person.userId, memberName: person.fullName, state,
      nextStepPosition: state === "completed" ? welcomeSteps.length + 1 : sent + 1, nextDueAt: state === "active" ? iso(index % 2 ? -2 : 0, 9) : null,
      enrolledAt: iso(2 + index * 3, 9),
      deliveries: welcomeSteps.slice(0, state === "completed" ? welcomeSteps.length : sent).map((step, at) => ({
        id: `demo-welcome-delivery-${index + 1}-${at + 1}`, state: "sent", attemptCount: 1, createdAt: iso(2 + index * 3 - step.delayDays, 9), sentAt: iso(2 + index * 3 - step.delayDays, 9), errorCode: "",
      })),
    };
  });
  const operationsImports = OPERATIONS_IMPORTS.map(([kind, filename, rowCount], index) => {
    const state = index === 0 ? "validated" : index === 1 ? "failed" : "committed";
    const rows = index === 0 ? operationsPeople.slice(20, 20 + rowCount).map((person) => ({ email: workEmail(person), department: "Nursing", work_location: "South tower" })) : [];
    return {
      id: `demo-import-${String(index + 1).padStart(2, "0")}`, kind, state, filename, rowCount,
      validCount: state === "failed" ? rowCount - 1 : rowCount, errorCount: state === "failed" ? 1 : 0,
      mapping: kind === "member" ? { Email: "email", Department: "department", Location: "work_location" } : { Email: "member_email", Reference: "reference", Title: "title" },
      errors: state === "failed" ? [{ rowNumber: 4, field: "email", code: "member_not_found", message: "No active worker in this campaign has this email address." }] : [],
      rows, createdAt: iso(1 + index * 6, 11), committedAt: state === "committed" ? iso(1 + index * 6, 12) : null,
    };
  });
  const memberOperations = {
    directory: operationsDirectory,
    campaigns: [
      { id: "demo-welcome-campaign-1", name: "New-hire welcome", state: "active", steps: welcomeSteps, enrollments: welcomeEnrollments },
      { id: "demo-welcome-campaign-2", name: "Bienvenida para nuevos compañeros", state: "draft", steps: [{ id: "demo-welcome-step-es-1", position: 1, delayDays: 0, locale: "es", subject: "Bienvenida a la campaña", body: "Hola: soy del comité organizador. Te escribo para presentarme y contarte cuándo es la próxima reunión.", active: true }], enrollments: [] },
    ],
    imports: operationsImports,
  };

  return { partners: PARTNERS, coordination, memberSupport, onboardingOversight, qaQuestions, caseworkHub, accessHistory, knowledge, payScale, memberOperations };
}
