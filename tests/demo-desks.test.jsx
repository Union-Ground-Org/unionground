import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { App } from "../src/App.jsx";
import { fallbackData } from "../src/demo/data/fallback.js";
import { primeDemoData } from "../src/data/demoData.js";
import { buildDemoDataset } from "../src/demo/dataset.js";
import { seedDemoData } from "../src/demo/data/demoSeed.js";
import { createOrganizationCoordinationAdapter } from "../src/features/coordination/adapter.js";
import { createMemberOperationsAdapter } from "../src/features/memberOperations/adapter.js";
import { createPayRpcAdapter } from "../src/features/pay/adapter.js";
import { createInMemoryQaStore } from "../src/features/qa/store.js";
import {
  createDemoCaseworkHubApi,
  createDemoCoordinationClient,
  createDemoCoordinationStore,
  createDemoMemberOperationsClient,
  createDemoMemberSupportAdapter,
  createDemoPayCatalogClient,
  DEMO_VIEWER_ID,
  demoAccessEvents,
} from "../src/demo/lib/demoDesks.js";
import { primeDemoHat } from "./helpers/demoHat.js";

// The demo's own desks (src/demo/lib/demoDesks.js) answer from fictional
// records, page where the real page does, and keep every write in the tab.
const seeded = seedDemoData(fallbackData);
const workspaces = seeded.demoWorkspaces;
const fixtures = () => workspaces;

describe("seeded workspaces", () => {
  it("are deterministic and never labelled as a sample", () => {
    expect(JSON.stringify(seedDemoData(fallbackData).demoWorkspaces)).toBe(JSON.stringify(workspaces));
    expect(JSON.stringify(workspaces).toLowerCase()).not.toContain("sample");
    expect(workspaces.knowledge.every((article) => !article.isSample && article.verifiedAt && article.status === "published")).toBe(true);
  });

  it("hold more than one page on every paged surface", () => {
    expect(workspaces.coordination.records.length).toBeGreaterThan(50);
    expect(workspaces.coordination.messages.length).toBeGreaterThan(30);
    expect(workspaces.qaQuestions.filter((question) => question.status === "open").length).toBeGreaterThan(50);
  });

  it("give the Admin launch checklist its onboarding step count", () => {
    expect(seeded.adminDesk.onboardingStepCount).toBe(workspaces.memberSupport.onboardingProgram.length);
    expect(seeded.adminDesk.onboardingStepCount).toBeGreaterThan(0);
  });
});

describe("demo coordination transport", () => {
  const scope = { organizationId: "demo-org", chapterId: "wor", hat: "coordinator" };
  const actor = { userId: "demo-user", organizationId: "demo-org", chapterId: "wor", selectedHat: "coordinator", organizationRoles: ["coordinator"], membershipStatus: "active", mfaSatisfied: true };

  it("loads a ready staff desk through the real adapter and pages records and messages", async () => {
    const adapter = createOrganizationCoordinationAdapter(createDemoCoordinationClient(fixtures, scope));
    const model = await adapter.load(actor);
    expect(model.state).toBe("ready");
    expect(model.staff).toBe(true);
    expect(model.records).toHaveLength(50);
    expect(model.nextRecordsCursor).not.toBeNull();
    expect(model.degradedProjections).toEqual([]);
    const older = await adapter.loadMore(actor, model.nextRecordsCursor);
    expect(older.records.length).toBeGreaterThan(0);
    expect(older.records.some((record) => model.records.some((shown) => shown.id === record.id))).toBe(false);
    expect(model.nextMessagesCursor).not.toBeNull();
    const olderMessages = await adapter.loadMoreMessages(actor, model.nextMessagesCursor);
    expect(olderMessages.messages.length).toBeGreaterThan(0);
  });

  it("keeps a created record in the tab and answers unknown functions as unavailable", async () => {
    const client = createDemoCoordinationClient(fixtures, scope);
    const adapter = createOrganizationCoordinationAdapter(client);
    await adapter.create(actor, { kind: "mission", title: "Night-shift parking survey" });
    const model = await adapter.load(actor);
    expect(model.records.some((record) => record.title === "Night-shift parking survey")).toBe(true);
    expect((await client.rpc("not_a_function")).error.code).toBe("PGRST202");
    // A fresh store starts from the seed again: nothing was written anywhere else.
    const fresh = await createOrganizationCoordinationAdapter(createDemoCoordinationClient(fixtures, scope)).load(actor);
    expect(fresh.records.some((record) => record.title === "Night-shift parking survey")).toBe(false);
  });

  it("keeps the organization's desk across a hat switch and back", async () => {
    const store = createDemoCoordinationStore();
    const coordinator = createOrganizationCoordinationAdapter(createDemoCoordinationClient(fixtures, scope, store));
    await coordinator.create(actor, { kind: "mission", title: "Weekend parking survey", visibility: "members" });
    const memberActor = { ...actor, selectedHat: "member", organizationRoles: [] };
    const member = await createOrganizationCoordinationAdapter(createDemoCoordinationClient(fixtures, { ...scope, hat: "member" }, store)).load(memberActor);
    expect(member.records.find((record) => record.title === "Weekend parking survey")).toMatchObject({ status: "active" });
    const back = await createOrganizationCoordinationAdapter(createDemoCoordinationClient(fixtures, scope, store)).load(actor);
    expect(back.records.some((record) => record.title === "Weekend parking survey")).toBe(true);
  });

  // The shared store is the organization's whole desk; every read, the first
  // page and every later one, projects it for the hat asking, as
  // private.organization_coordination_visible_records does.
  it("shows the Worker only what a member may see, on every page, after a staff write", async () => {
    const store = createDemoCoordinationStore();
    const coordinator = createOrganizationCoordinationAdapter(createDemoCoordinationClient(fixtures, scope, store));
    await coordinator.create(actor, { kind: "coverage_schedule", title: "Staff-only holiday coverage" });
    const staffDesk = await coordinator.load(actor);
    expect(staffDesk.records.some((record) => record.title === "Staff-only holiday coverage")).toBe(true);
    const memberActor = { ...actor, selectedHat: "member", organizationRoles: [] };
    const memberClient = createDemoCoordinationClient(fixtures, { ...scope, hat: "member" }, store);
    const member = createOrganizationCoordinationAdapter(memberClient);
    const first = await member.load(memberActor);
    const pages = [first.records];
    for (let cursor = first.nextRecordsCursor; cursor;) {
      const next = await member.loadMore(memberActor, cursor);
      pages.push(next.records);
      cursor = next.nextRecordsCursor;
    }
    const seen = pages.flat();
    expect(seen.length).toBeGreaterThan(0);
    expect(seen.every((record) => record.visibility !== "staff")).toBe(true);
    expect(seen.some((record) => record.title === "Staff-only holiday coverage")).toBe(false);
    expect(seen.some((record) => record.kind === "coalition_work_item")).toBe(false);
    const raw = (await memberClient.rpc("list_organization_coordination_records", { p_limit: 500 })).data.records;
    expect(raw.some((record) => record.visibility === "staff")).toBe(false);
    expect(first.exportRuns).toEqual([]);
    expect(first.outreach).toEqual([]);
    expect(first.coalitionDecisions).toEqual([]);
    const visible = new Set(seen.map((record) => record.id));
    expect(first.messages.every((message) => visible.has(message.conversationId))).toBe(true);
    // The staff-only reads are refused to the Worker, as the real functions are.
    expect((await memberClient.rpc("list_organization_network_access_events", { p_limit: 50 })).error.code).toBe("42501");
    expect((await memberClient.rpc("get_organization_coalition_decisions")).data).toEqual([]);
  });

  it("acts out every visible desk write in the tab instead of reporting an unchanged success", async () => {
    const client = createDemoCoordinationClient(fixtures, scope);
    const adapter = createOrganizationCoordinationAdapter(client);
    const before = await adapter.load(actor);
    const decision = before.coalitionDecisions[0];
    // The seeded decision names its work item and an action the product knows.
    expect(decision).toMatchObject({ subjectRecordId: "demo-coalition-item-1", action: "authorize_work", status: "open", approvals: 2, requiredApprovals: 3 });
    expect(before.records.find((record) => record.id === "demo-coalition-item-1")).toMatchObject({ status: "draft" });
    await adapter.voteCoalitionDecision(actor, { decisionId: decision.id, vote: "approve" });
    const schedule = before.records.find((record) => record.kind === "network_export_schedule");
    await adapter.runExport(actor, schedule.id, "csv");
    await adapter.outreach(actor, { campaignId: "demo-mobilization-1", targetUserId: "demo-coworker", disposition: "reached" });
    await adapter.saveChapterProfile(actor, { chapterCode: "wor", titleEn: "Why we organize", titleEs: "Por qué", bodyEn: "Body", bodyEs: "Cuerpo", published: true });
    await adapter.saveMicrositeSection(actor, { chapterCode: "wor", slug: "faq", titleEn: "Questions", titleEs: "Preguntas", bodyEn: "B", bodyEs: "C", published: false });
    const link = before.records.find((record) => record.kind === "network_link");
    await adapter.resource(actor, { recordId: link.id, kind: "request", title: "Training slides" });
    await adapter.proposeCoalitionDecision(actor, { campaignId: "demo-coalition-campaign-1", subjectRecordId: "demo-coalition-item-1", title: "Authorize the shared flyer" });
    const after = await adapter.load(actor);
    expect(after.coalitionDecisions.find((row) => row.id === decision.id)).toMatchObject({ approvals: 3, status: "approved", myVote: "approve" });
    // The approval applies its action to the work item, as the real vote does.
    expect(after.records.find((record) => record.id === "demo-coalition-item-1")).toMatchObject({ status: "active" });
    // With four active campaigns, a proposal with no threshold needs a majority.
    expect(after.coalitionDecisions.find((row) => row.title === "Authorize the shared flyer")).toMatchObject({ status: "open", requiredApprovals: 3, approvals: 0 });
    expect(after.exportRuns[0]).toMatchObject({ scheduleId: schedule.id, status: "ready", deliveryMode: "internal_download" });
    expect((await adapter.loadExportPayload(actor, after.exportRuns[0].id)).content).toContain("title");
    expect(after.outreach).toHaveLength(before.outreach.length + 1);
    expect(after.resources.some((row) => row.title === "Training slides" && row.status === "requested")).toBe(true);
    const editor = (await client.rpc("get_public_chapter_microsite_editor", { p_chapter_code: "wor" })).data;
    expect(editor.profile).toMatchObject({ titleEn: "Why we organize", published: true });
    expect(editor.sections.map((section) => section.slug)).toEqual(["faq"]);
    // A merge between organizations is not acted out: it is refused, never a success.
    await expect(adapter.executeMerge({ ...actor, selectedHat: "admin", organizationRoles: ["admin"] }, { planId: "none" })).rejects.toMatchObject({ code: "P0001" });
  });

  it("follows the real rules for coalition votes, status moves, new records and objectives", async () => {
    const client = createDemoCoordinationClient(fixtures, scope);
    const adapter = createOrganizationCoordinationAdapter(client);
    // A rejection leaves the decision open while the threshold can still be met.
    const { data: proposed } = await client.rpc("propose_organization_coalition_decision", { p_campaign_id: "demo-coalition-campaign-1", p_subject_record_id: "demo-coalition-item-1", p_title: "Pause the shared wording", p_action: "pause_work", p_required_approvals: 2 });
    await adapter.voteCoalitionDecision(actor, { decisionId: proposed.decisionId, vote: "reject" });
    let model = await adapter.load(actor);
    expect(model.coalitionDecisions.find((row) => row.id === proposed.decisionId)).toMatchObject({ status: "open", rejections: 1, myVote: "reject" });
    expect(model.records.find((record) => record.id === "demo-coalition-item-1")).toMatchObject({ status: "draft" });
    // An action or a work item the product does not know is refused.
    expect((await client.rpc("propose_organization_coalition_decision", { p_campaign_id: "demo-coalition-campaign-1", p_subject_record_id: "demo-coalition-item-1", p_title: "X", p_action: "approve_work_item" })).error.code).toBe("22023");
    expect((await client.rpc("propose_organization_coalition_decision", { p_campaign_id: "demo-coalition-campaign-1", p_subject_record_id: "demo-mission-1", p_title: "X" })).error.code).toBe("22023");
    // Only a vote moves a coalition work item; other moves follow the status rules.
    expect((await client.rpc("transition_organization_coordination_record", { p_record_id: "demo-coalition-item-1", p_transition: "activate" })).error.code).toBe("42501");
    expect((await client.rpc("transition_organization_coordination_record", { p_record_id: "demo-mission-1", p_transition: "activate" })).error.code).toBe("22023");
    await adapter.transition(actor, "demo-mission-1", "pause");
    // A new record starts where the product starts it.
    const { data: created } = await client.rpc("create_organization_coordination_record", { p_kind: "network_link", p_title: "Link with Lakeside", p_partner_organization_id: "partner-lakeside-library", p_visibility: "staff" });
    expect(created.status).toBe("requested");
    model = await adapter.load(actor);
    expect(model.records.find((record) => record.id === "demo-mission-1")).toMatchObject({ status: "paused" });
    // Completing an objective adds its points to the visitor's place on the mission.
    const memberActor = { ...actor, selectedHat: "member", organizationRoles: [] };
    const store = createDemoCoordinationStore();
    const memberClient = createDemoCoordinationClient(fixtures, { ...scope, hat: "member" }, store);
    const objective = workspaces.coordination.records.find((record) => record.kind === "mission_objective" && record.status === "active" && !record.completedByCaller && record.parentId === "demo-mission-1");
    await createOrganizationCoordinationAdapter(memberClient).transition(memberActor, objective.id, "complete_objective", { points: objective.config.points });
    const own = (await memberClient.rpc("get_organization_coordination_extensions")).data;
    expect(own.userParticipants.find((row) => row.recordId === "demo-mission-1")).toMatchObject({ self: true, points: 10 + objective.config.points });
    expect(own.userParticipants.every((row) => row.self)).toBe(true);
    // A Worker cannot make a staff move.
    expect((await memberClient.rpc("transition_organization_coordination_record", { p_record_id: "demo-mission-1", p_transition: "pause" })).error.code).toBe("42501");
    // Opening the partner directory is recorded, as the real projection records it.
    const staffClient = createDemoCoordinationClient(fixtures, scope, store);
    await staffClient.rpc("get_organization_coordination_extensions");
    const events = (await staffClient.rpc("list_organization_network_access_events", { p_limit: 50 })).data;
    expect(events.filter((event) => event.action === "directory_viewed")).toHaveLength(2);
  });

  it("opens the member desk without staff tools for the Worker hat", async () => {
    const memberActor = { ...actor, selectedHat: "member", organizationRoles: [] };
    const model = await createOrganizationCoordinationAdapter(createDemoCoordinationClient(fixtures, { ...scope, hat: "member" })).load(memberActor);
    expect(model.state).toBe("ready");
    expect(model.staff).toBe(false);
  });
});

describe("demo worker operations", () => {
  const actor = { userId: "demo-admin", organizationId: "demo-ops-org", selectedHat: "admin", organizationRoles: ["admin"], membershipStatus: "active", mfaSatisfied: true };
  const open = () => createMemberOperationsAdapter(createDemoMemberOperationsClient(fixtures, { organizationId: "demo-ops-org" }), { randomUUID: () => "demo-key" });

  it("opens a ready desk with more than one page of workers, enrollments and imports", async () => {
    const adapter = open();
    const model = await adapter.load(actor);
    expect(model.state).toBe("ready");
    expect(model.directory.items).toHaveLength(25);
    const next = await adapter.listDirectory(actor, { afterName: model.directory.nextCursor.name, afterId: model.directory.nextCursor.id });
    expect(next.items.length).toBeGreaterThan(0);
    expect(next.items.some((item) => model.directory.items.some((shown) => shown.userId === item.userId))).toBe(false);
    const [campaign] = model.campaigns;
    expect(campaign.enrollments).toHaveLength(10);
    const older = await adapter.listWelcomeEnrollments(actor, { campaignId: campaign.id, beforeEnrolledAt: campaign.enrollmentNextCursor.enrolledAt, beforeId: campaign.enrollmentNextCursor.id });
    expect(older.items.length).toBeGreaterThan(0);
    expect(model.imports).toHaveLength(10);
    expect((await adapter.listImports(actor, { beforeCreatedAt: model.importsNextCursor.createdAt, beforeId: model.importsNextCursor.id })).items.length).toBeGreaterThan(0);
    // The real adapter's check still holds: a hat that is not the admin is refused.
    expect((await adapter.load({ ...actor, selectedHat: "steward", organizationRoles: ["steward"] })).state).toBe("unauthorized");
  });

  it("acts out profile edits, a committed member import and the welcome queue in the tab", async () => {
    const adapter = open();
    const model = await adapter.load(actor);
    const worker = model.directory.items[0];
    await adapter.saveProfile(actor, { memberUserId: worker.userId, expectedVersion: worker.version, fields: { jobTitle: "Charge aide" } });
    const saved = await adapter.loadProfile(actor, worker.userId);
    expect(saved).toMatchObject({ version: worker.version + 1, profile: { jobTitle: "Charge aide" } });
    // A stale version is refused, as the real save is.
    await expect(adapter.saveProfile(actor, { memberUserId: worker.userId, expectedVersion: worker.version, fields: {} })).rejects.toMatchObject({ code: "40001" });
    // The validated import updates the workers it names when it is committed.
    const batch = model.imports.find((row) => row.state === "validated");
    const named = workspaces.memberOperations.imports.find((row) => row.id === batch.id).rows[0];
    const target = workspaces.memberOperations.directory.find((row) => row.email === named.email);
    expect((await adapter.commitImport(actor, batch.id)).state).toBe("committed");
    expect((await adapter.loadProfile(actor, target.userId)).profile).toMatchObject({ department: "Nursing", workLocation: "South tower" });
    // An issue import cannot create issues here, so its commit is refused.
    const { id } = await adapter.stageImport(actor, { kind: "grievance", filename: "issues.csv", rows: [{ member_email: named.email, reference: "ISS-1", title: "Schedule" }] });
    expect((await adapter.validateImport(actor, id)).state).toBe("validated");
    await expect(adapter.commitImport(actor, id)).rejects.toMatchObject({ code: "P0001" });
    // A row that names no worker fails validation.
    const { id: bad } = await adapter.stageImport(actor, { kind: "member", filename: "bad.csv", rows: [{ email: "nobody@example.invalid", department: "X" }] });
    expect((await adapter.validateImport(actor, bad)).state).toBe("failed");
    // Queuing moves every due enrollment on to its next step.
    const { queued } = await adapter.queueWelcome(actor);
    expect(queued).toBeGreaterThan(0);
    const after = await adapter.load(actor);
    expect(after.campaigns[0].enrollments.some((row) => row.deliveries.some((delivery) => delivery.state === "queued"))).toBe(true);
  });
});

describe("demo member support adapter", () => {
  const staff = { userId: "demo-user", organizationId: "demo-org", chapterId: "wor", selectedHat: "steward", organizationRoles: ["steward"], membershipStatus: "active", mfaSatisfied: true };
  const member = { ...staff, selectedHat: "member", organizationRoles: [] };

  it("opens a ready staff desk with every program seeded", async () => {
    const adapter = createDemoMemberSupportAdapter(fixtures);
    const model = await adapter.load(staff);
    expect(model.state).toBe("ready");
    expect(model.staff).toBe(true);
    expect(model.emergencyChecklists.some((row) => row.status === "alerted" && row.memberUserId !== staff.userId)).toBe(true);
    expect(model.accommodations.some((row) => row.memberUserId !== staff.userId)).toBe(true);
    expect(model.hrDirectory?.name).toBeTruthy();
    expect(model.onboardingProgram.length).toBeGreaterThan(0);
    expect(model.onboardingRoster.length).toBeGreaterThan(0);
    expect(model.mentorshipPairs.length).toBeGreaterThan(1);
    expect((await adapter.listHandoffs(staff)).items).toHaveLength(20);
  });

  it("shows a worker only their own records, as the product's projection does", async () => {
    const model = await createDemoMemberSupportAdapter(fixtures).load(member);
    expect(model.staff).toBe(false);
    const owned = [...model.emergencyChecklists, ...model.accommodations, ...model.hrContacts];
    expect(owned.length).toBeGreaterThan(3);
    for (const row of owned) expect(row.memberUserId).toBe(member.userId);
    for (const row of [...model.accommodations, ...model.hrContacts]) expect(Date.parse(row.submittedAt || row.occurredAt)).not.toBeNaN();
    expect(model.mentorshipPairs.length).toBeGreaterThan(0);
    for (const pair of model.mentorshipPairs) expect([pair.mentorUserId, pair.menteeUserId]).toContain(member.userId);
    expect(model.onboardingPlan?.memberUserId).toBe(member.userId);
    expect(model.onboardingRoster).toEqual([]);
    expect(model.mentorshipDirectory).toEqual([]);
    expect(model.accommodationSummary).toMatchObject({ total: model.accommodations.length, open: 1, approved: 1 });
    expect(JSON.stringify(workspaces.memberSupport)).toContain(DEMO_VIEWER_ID);
  });

  it("keeps the real adapter's authorization checks", async () => {
    const adapter = createDemoMemberSupportAdapter(fixtures);
    await adapter.load(member);
    await expect(adapter.saveHrDirectory(member, { name: "Anyone" })).rejects.toMatchObject({ code: "42501" });
    await expect(adapter.listHandoffs(member)).rejects.toMatchObject({ code: "42501" });
    await expect(adapter.saveHrDirectory(staff, { name: "Dana Whitfield" })).resolves.toEqual({});
    const someoneElses = (await adapter.load(staff)).accommodations.find((row) => row.memberUserId !== staff.userId && ["submitted", "under_review"].includes(row.status));
    await expect(adapter.transitionAccommodation(member, { requestId: someoneElses.id, status: "withdrawn" })).rejects.toMatchObject({ code: "42501" });
  });

  it("acts out a request, a withdrawal and its counters in the tab only", async () => {
    const adapter = createDemoMemberSupportAdapter(fixtures);
    const before = await adapter.load(member);
    await adapter.createAccommodation(member, { requestType: "schedule", description: "Day shifts during recovery." });
    const created = await adapter.load(member);
    expect(created.accommodations).toHaveLength(before.accommodations.length + 1);
    expect(created.accommodationSummary.open).toBe(before.accommodationSummary.open + 1);
    const mine = created.accommodations.find((row) => row.description === "Day shifts during recovery.");
    await adapter.transitionAccommodation(member, { requestId: mine.id, status: "withdrawn" });
    const withdrawn = await adapter.load(member);
    expect(withdrawn.accommodations.find((row) => row.id === mine.id).status).toBe("withdrawn");
    expect(withdrawn.accommodationSummary).toMatchObject({ open: before.accommodationSummary.open, withdrawn: before.accommodationSummary.withdrawn + 1 });
    expect(JSON.stringify(workspaces.memberSupport)).not.toContain("Day shifts during recovery.");
  });

  it("acts out onboarding, mentorship, HR and checklist changes", async () => {
    const adapter = createDemoMemberSupportAdapter(fixtures);
    const before = await adapter.load(member);
    const next = before.onboardingProgram.find((step) => !before.onboardingPlan.completedStepIds.includes(step.id));
    await adapter.completeOnboardingStep(member, next.id);
    const pair = before.mentorshipPairs[0];
    await adapter.addMentorshipNote(member, { pairId: pair.id, body: "Talked with two coworkers." });
    await adapter.recordHrContact(member, { channel: "phone", purpose: "Overtime question", disposition: "reached" });
    await adapter.alertEmergencySteward(member, { scenario: "unsafe_work", completedSteps: [0], notes: "Wet floor." });
    const after = await adapter.load(member);
    expect(after.onboardingPlan.completedStepIds).toContain(next.id);
    expect(after.mentorshipPairs.find((row) => row.id === pair.id).notes[0].body).toBe("Talked with two coworkers.");
    expect(after.hrContacts).toHaveLength(before.hrContacts.length + 1);
    expect(after.emergencyChecklists.find((row) => row.scenario === "unsafe_work").status).toBe("alerted");
    const steward = await adapter.load(staff);
    expect(steward.emergencyChecklists.some((row) => row.scenario === "unsafe_work" && row.status === "alerted" && row.memberUserId === member.userId)).toBe(true);
    const oversight = await adapter.loadOnboardingOversight(staff);
    const row = oversight.members.find((item) => item.completedSteps < oversight.totalSteps);
    const step = oversight.steps.find((item) => !row.completedStepIds.includes(item.id));
    await adapter.updateMemberOnboarding(staff, { planId: row.planId, action: "complete", stepId: step.id });
    expect((await adapter.loadOnboardingOversight(staff)).members.find((item) => item.planId === row.planId).completedSteps).toBe(row.completedSteps + 1);
  });

  it("pages handoffs on the real cursor and settles one that is acknowledged", async () => {
    const adapter = createDemoMemberSupportAdapter(fixtures);
    const first = await adapter.listHandoffs(staff);
    expect(first.items).toHaveLength(20);
    expect(first.nextCursor).toEqual({ createdAt: first.items[19].createdAt, id: first.items[19].id });
    const older = await adapter.listHandoffs(staff, { beforeCreatedAt: first.nextCursor.createdAt, beforeId: first.nextCursor.id });
    expect(older.items.length).toBeGreaterThan(0);
    expect(older.nextCursor).toBeNull();
    expect(new Set([...first.items, ...older.items].map((item) => item.id)).size).toBe(first.items.length + older.items.length);
    const pending = first.items.find((item) => item.canAcknowledge);
    await adapter.acknowledgeHandoff(staff, pending.id);
    const settled = (await adapter.listHandoffs(staff)).items.find((item) => item.id === pending.id);
    expect(settled).toMatchObject({ status: "acknowledged", canAcknowledge: false, canDecline: false });
    await expect(adapter.acknowledgeHandoff(staff, pending.id)).rejects.toMatchObject({ code: "22023" });
    const filtered = await adapter.listHandoffs(staff, { status: "declined" });
    expect(filtered.items.every((item) => item.status === "declined")).toBe(true);
  });
});

describe("demo question queue", () => {
  it("pages the open queue past its first page", () => {
    const store = createInMemoryQaStore();
    store.seed(workspaces.qaQuestions.map((question) => ({ ...question, organizationId: "demo-org" })));
    const officer = { userId: "demo-user", organizationId: "demo-org", organizationStatus: "active", membershipStatus: "active", mfaSatisfied: true, chapterId: "wor", chapterRoles: ["steward"], organizationRoles: [] };
    const first = store.officerQueue(officer);
    expect(first.ok).toBe(true);
    expect(first.value.questions).toHaveLength(50);
    expect(first.value.nextAfterId).toBeTruthy();
    const second = store.officerQueue(officer, { afterCreatedAt: first.value.nextAfterCreatedAt, afterId: first.value.nextAfterId });
    expect(second.value.questions.length).toBeGreaterThan(0);
    expect(store.list(officer, { status: "accepted", query: "", sort: "newest" }).value.length).toBeGreaterThan(0);
  });
});

describe("demo issue work hub", () => {
  it("loads seeded meetings and saves an intake draft in the tab", async () => {
    const api = createDemoCaseworkHubApi(fixtures);
    const hub = await api.loadCaseworkHub("wor");
    expect(hub.workspaces.length).toBeGreaterThan(0);
    expect(hub.workspaces[0].proposals.length).toBeGreaterThan(0);
    const saved = await api.saveIntakeDraft({ chapterId: "wor", payload: { title: "Draft", notes: "Notes" } });
    expect(saved.revision).toBe(1);
    const again = await api.saveIntakeDraft({ ...saved, chapterId: "wor", payload: { title: "Draft", notes: "More notes" } });
    expect(again).toEqual({ id: saved.id, revision: 2 });
    expect(workspaces.caseworkHub.drafts.some((draft) => draft.id === saved.id)).toBe(false);
  });
});

describe("demo dates that follow the visitor's clock", () => {
  const now = Date.parse("2026-11-30T17:00:00Z");

  it("dates access history inside the default 90-day range", () => {
    const events = demoAccessEvents(fixtures, { organizationId: "demo-org", subjectUserId: "demo-user", now });
    expect(events.length).toBeGreaterThan(0);
    for (const event of events) expect(now - Date.parse(event.occurredAt)).toBeLessThan(90 * 24 * 60 * 60 * 1000);
    expect(demoAccessEvents(fixtures, { organizationId: null, subjectUserId: "demo-user", now })).toEqual([]);
  });
});

describe("demo pay tables", () => {
  it("serve a seeded wage table through the real pay adapter", async () => {
    const loaded = await createPayRpcAdapter(createDemoPayCatalogClient(fixtures, "demo-org")).loadCatalog();
    expect(loaded.ok).toBe(true);
    expect(loaded.grades.length).toBeGreaterThan(1);
    expect(new Set(loaded.steps.map((step) => step.effectiveOn)).size).toBe(2);
    expect(loaded.steps.every((step) => step.organizationId === "demo-org")).toBe(true);
  });
});

describe("demo access history page", () => {
  beforeAll(async () => {
    primeDemoData(buildDemoDataset());
  }, 30_000);
  afterAll(() => primeDemoData(fallbackData));

  it("pages the Committee's handoff history from the Handoffs tab and acknowledges one", async () => {
    primeDemoHat("steward");
    window.history.replaceState({}, "", "/m/support/handoffs?demo=1");
    const view = render(<App />);
    await screen.findByRole("button", { name: "Load older handoffs" }, { timeout: 8_000 });
    const panel = () => view.container.querySelector("[aria-labelledby=\"member-support-handoffs-title\"]");
    expect(panel().querySelectorAll("article")).toHaveLength(20);
    const acknowledge = within(panel()).getAllByRole("button", { name: "Acknowledge" });
    fireEvent.click(acknowledge[0]);
    expect(await screen.findByText("Handoff acknowledged and relationship updated.")).toBeTruthy();
    await waitFor(() => expect(within(panel()).queryAllByRole("button", { name: "Acknowledge" })).toHaveLength(acknowledge.length - 1));
    fireEvent.click(within(panel()).getByRole("button", { name: "Load older handoffs" }));
    await waitFor(() => expect(panel().querySelectorAll("article")).toHaveLength(24));
    expect(within(panel()).queryByRole("button", { name: "Load older handoffs" })).toBeNull();
    view.unmount();
  }, 20_000);

  it("lists who opened the demo worker's records", async () => {
    primeDemoHat("member");
    window.history.replaceState({}, "", "/m/access-history?demo=1");
    render(<App />);
    expect(await screen.findAllByText(/Jordan Patel|Sam Okafor|Campaign admin/, {}, { timeout: 8_000 })).not.toHaveLength(0);
  }, 20_000);
});
