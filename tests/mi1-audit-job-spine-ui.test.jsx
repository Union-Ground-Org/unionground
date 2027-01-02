import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { AuditLogPanel, JobHealthPanel, buildJobHealthDesk } from "../src/features/operations/index.js";
import { PRODUCT_JOBS } from "../src/features/operations/jobRegistry.js";
import { operationsJobName } from "../apps/mobile/src/lib/operationsHealthCopy.ts";
import { LanguageProvider } from "../src/lib/LanguageContext.jsx";

const ORG_A = "11111111-1111-4111-8111-111111111111";

describe("operations panels", () => {
  it("renders empty, error, and ready audit states without protected payloads", () => {
    const { rerender } = render(<AuditLogPanel state="empty" events={[]} />);
    expect(screen.getByRole("heading", { name: "Organization audit log" })).toBeInTheDocument();
    expect(screen.getByText(/No audit events/)).toBeInTheDocument();

    const onRetry = vi.fn();
    rerender(<AuditLogPanel state="error" onRetry={onRetry} />);
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(onRetry).toHaveBeenCalledTimes(1);

    rerender(<AuditLogPanel
      state="ready"
      events={[{
        id: "evt-1",
        organizationId: ORG_A,
        domain: "casework",
        eventType: "case.status_changed",
        actorUserId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
        entityType: "case",
        entityId: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
        occurredAt: "2026-08-22T12:00:00.000Z",
        metadata: { fromStatus: "open", toStatus: "held" },
      }]}
    />);
    expect(screen.getByText(/Issue work · Issue status changed/)).toBeInTheDocument();
    expect(screen.getByText(/Actor · AAAAAA/)).toBeInTheDocument();
    // #9529: the record is named by its type in words, with its short reference.
    expect(screen.getByText(/Actor · AAAAAA · Issue · CCCCCC$/)).toBeInTheDocument();
    expect(screen.queryByText(/open/)).not.toBeInTheDocument();
  });

  // BUG-UG-LEDGER-SAYS-KNOWLEDGE-FILE-UPLOADED-BEFORE-ANY-BYTES-ARRIVE-20261112 (#8545):
  // the prepare row is written before any bytes or scan, so it reads as started.
  it("names a prepared knowledge upload as started, never as uploaded", () => {
    const prepared = {
      id: "evt-prepared",
      organizationId: ORG_A,
      domain: "knowledge",
      eventType: "knowledge_file_uploaded",
      actorUserId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      entityType: "knowledge_file",
      entityId: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
      occurredAt: "2026-11-12T12:00:00.000Z",
      metadata: { reviewStatus: "pending_scan", action: "uploaded" },
    };
    const { unmount } = render(<AuditLogPanel state="ready" events={[prepared]} />);
    expect(screen.getByText(/Knowledge · knowledge file upload started/)).toBeInTheDocument();
    expect(screen.queryByText(/knowledge file uploaded/)).not.toBeInTheDocument();
    unmount();

    render(<LanguageProvider lang="es"><AuditLogPanel state="ready" events={[prepared]} /></LanguageProvider>);
    expect(screen.getByText(/carga de archivo de conocimiento iniciada/)).toBeInTheDocument();
  });

  it.each([
    ["en", ["Welcome campaign saved", "Welcome campaign step saved", "Worker enrolled in welcome campaign", "Welcome enrollment status changed", "Welcome messages queued"]],
    ["es", ["Se guardó la campaña de bienvenida", "Se guardó un paso de la campaña de bienvenida", "Se inscribió a un trabajador en la campaña de bienvenida", "Cambió el estado de la inscripción en la campaña de bienvenida", "Se pusieron en cola los mensajes de bienvenida"]],
  ])("names welcome campaign events in %s in the organization audit log", (lang, labels) => {
    const eventTypes = [
      "welcome_campaign_saved", "welcome_campaign_step_saved", "welcome_member_enrolled",
      "welcome_enrollment_transitioned", "welcome_messages_queued",
    ];
    const events = eventTypes.map((eventType) => ({
      id: eventType, organizationId: ORG_A, domain: "administration", eventType,
      entityType: "organization", occurredAt: "2026-08-22T12:00:00.000Z", source: "organization_audit_events",
    }));
    // A scheduled queue run also writes this event to the main ledger.
    events.push({ ...events.at(-1), id: "scheduler", domain: "communications", entityType: "campaign", source: "organization_audit_ledger" });
    render(<LanguageProvider lang={lang}><AuditLogPanel state="ready" events={events} /></LanguageProvider>);
    for (const label of labels.slice(0, -1)) expect(screen.getByText(new RegExp(label))).toBeInTheDocument();
    expect(screen.getAllByText(new RegExp(labels.at(-1)))).toHaveLength(2);
  });

  it.each([
    ["en", "Branch", "Branch created", "Branch updated"],
    ["es", "Campaña", "Campaña creada", "Campaña actualizada"],
  ])("uses the reader's chapter wording in audit events and record types (%s)", (lang, type, created, updated) => {
    const actorUserId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
    const entityId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbb000123";
    const events = ["chapter.created", "chapter.updated"].map((eventType) => ({
      id: eventType, organizationId: ORG_A, domain: "administration", eventType,
      actorUserId, entityType: "chapter", entityId, occurredAt: "2026-08-22T12:00:00.000Z",
      source: "member_admin_audit",
    }));
    render(<LanguageProvider lang={lang} labelOverrides={{ "term.chapter": "branch" }}>
      <AuditLogPanel state="ready" events={events} actorNames={{ [actorUserId]: "Casey Campaign" }} />
    </LanguageProvider>);
    for (const label of [created, updated]) {
      expect(screen.getByText((text) => text.includes(`${label} —`) && text.endsWith(` · ${type} · 000123`)))
        .toHaveTextContent("Casey Campaign");
    }
  });

  it("filters audit domains from the panel controls", () => {
    const onFilterChange = vi.fn();
    render(<AuditLogPanel state="ready" events={[]} filters={{}} onFilterChange={onFilterChange} />);
    fireEvent.change(screen.getByLabelText("Domain"), { target: { value: "data_access" } });
    expect(onFilterChange).toHaveBeenCalledWith({ domain: "data_access" });
    fireEvent.change(screen.getByLabelText("Action"), { target: { value: "read" } });
    expect(onFilterChange).toHaveBeenCalledWith({ action: "read" });
    fireEvent.submit(screen.getByLabelText("Action").closest("form"));
  });

  it("renders system events without an entity id", () => {
    render(<AuditLogPanel
      state="ready"
      events={[{
        idempotencyKey: "system-event",
        domain: "operations",
        eventType: "job.checked",
        actorUserId: null,
        entityType: "job_run",
        entityId: null,
        occurredAt: "2026-08-22T12:00:00.000Z",
      }]}
    />);
    expect(screen.getByText(/System · Job run$/)).toBeInTheDocument();
  });

  // DEBT-UG-RETENTION-SCHEDULED-RUN-ACTOR-MISATTRIBUTED-20260921: a
  // scheduled retention run is the Scheduler's act; the policy's admin is only
  // the standing authorization, and a manual run keeps its authorizing admin.
  it("names the Scheduler as the actor of a scheduled run and its policy admin only as the standing authorization", () => {
    const retentionEvent = (id, mode, actorUserId, metadata = {}) => ({
      id,
      domain: "privacy",
      eventType: "retention.completed",
      actorUserId,
      entityType: "retention_run",
      entityId: `rrrrrrrr-rrrr-4rrr-8rrr-${id.padStart(12, "0")}`,
      occurredAt: "2026-09-25T07:47:00.000Z",
      metadata: { dataClass: "member_message_bodies", deletedCount: 3, mode, ...metadata },
    });
    const { rerender } = render(<AuditLogPanel
      state="ready"
      events={[
        retentionEvent("111111", "scheduled", null, { userId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" }),
        retentionEvent("222222", "manual", "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"),
        retentionEvent("333333", "scheduled", null),
      ]}
    />);
    expect(screen.getByText(/— Scheduler \(standing authorization by actor AAAAAA\) · Retention run · 111111$/)).toBeInTheDocument();
    expect(screen.getByText(/— Actor · BBBBBB · Retention run · 222222$/)).toBeInTheDocument();
    expect(screen.getByText(/— Scheduler · Retention run · 333333$/)).toBeInTheDocument();
    expect(screen.queryByText(/Actor · AAAAAA/)).not.toBeInTheDocument();
    expect(screen.queryByText(/System/)).not.toBeInTheDocument();

    rerender(<LanguageProvider lang="es"><AuditLogPanel
      state="ready"
      events={[retentionEvent("111111", "scheduled", null, { userId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" })]}
    /></LanguageProvider>);
    expect(screen.getByText(/— Planificador \(autorización permanente del responsable AAAAAA\) · Ejecución de retención · 111111$/)).toBeInTheDocument();
  });

  it.each([
    ["en", "Mark issue as seen", "Record retry request", ["Send updates to connected services", "Organization automation", "Apply the organization’s retention rules", "Issue deadline notices", "Finalize requests for branch leadership"]],
    ["es", "Marcar el problema como visto", "Registrar solicitud de reintento", ["Enviar actualizaciones a los servicios conectados", "Automatización de la organización", "Aplicar las reglas de retención de la organización", "Avisos de plazos de asuntos", "Resolver solicitudes de liderazgo de la campaña"]],
  ])("uses the same %s names in the seeded job rows and their controls", (lang, acknowledge, retry, names) => {
    const organizationId = "11111111-1111-4111-8111-111111111111";
    const jobNames = [
      "integration-webhooks-dispatch-tick", "organization-automation-tick",
      "union-ground-organization-retention", "deadline-notices-tick", "chapter-leadership-claims-tick",
    ];
    const jobs = buildJobHealthDesk({
      selectedOrganizationId: organizationId,
      nowMs: Date.parse("2026-08-22T14:00:00.000Z"),
      runs: jobNames.map((jobName) => ({
        jobName, runId: `${jobName}:fixture`, organizationId, status: "failed",
        startedAt: "2026-08-22T13:05:00.000Z", completedAt: "2026-08-22T13:06:00.000Z",
      })),
    }).filter(({ jobName }) => jobNames.includes(jobName));
    const onAcknowledge = vi.fn();
    const onRequestRetry = vi.fn();
    render(<LanguageProvider lang={lang} labelOverrides={{ "term.chapter": "branch" }}><JobHealthPanel
      state="ready" jobs={jobs} onAcknowledge={onAcknowledge} onRequestRetry={onRequestRetry}
    /></LanguageProvider>);
    for (const name of names) {
      expect(screen.getByText((text) => text.startsWith(`${name} ·`))).toBeInTheDocument();
      expect(screen.getByRole("button", { name: `${acknowledge} ${name}` })).toBeEnabled();
      expect(screen.getByRole("button", { name: `${retry} ${name}` })).toBeEnabled();
    }
    fireEvent.click(screen.getByRole("button", { name: `${retry} ${names[4]}` }));
    expect(onRequestRetry).toHaveBeenCalledWith({ jobName: "chapter-leadership-claims-tick", runId: "chapter-leadership-claims-tick:fixture" });
  });

  it.each([
    ["en", "Send notifications · Unavailable · Last response: Unavailable", "Task name unavailable"],
    ["es", "Enviar notificaciones · No disponible · Última respuesta: No disponible", "Nombre de la tarea no disponible"],
  ])("labels unfamiliar job data without printing or guessing its values (%s)", (lang, knownRow, unknownName) => {
    const { container } = render(<LanguageProvider lang={lang}><JobHealthPanel state="ready" jobs={[
      {
        jobName: "notifications-dispatch-tick", title: "Notification dispatch", health: "new_health_state",
        lastRun: { runId: "run-a", completedAt: "2026-08-22T13:05:02.000Z" },
        acknowledgement: { remediation: "new_response_type" },
      },
      { jobName: "new_job_key", title: "internal_job_title", health: "never_run" },
    ]} /></LanguageProvider>);
    expect(screen.getByText(knownRow)).toBeInTheDocument();
    expect(screen.getByText((value) => value.startsWith(`${unknownName} ·`))).toBeInTheDocument();
    expect(container).not.toHaveTextContent(/new_health_state|new_response_type|new_job_key|internal_job_title/);
  });

  it.each(["en", "es"])("uses the website job names for the whole phone catalogue in %s", (lang) => {
    const unknown = "unlisted_job_key";
    const jobs = [...PRODUCT_JOBS, { jobName: unknown }].map((job) => ({ ...job, health: "never_run" }));
    const { container } = render(<LanguageProvider lang={lang}><JobHealthPanel state="ready" jobs={jobs} /></LanguageProvider>);
    const webNames = [...container.querySelectorAll(".xus-arow .xus-atext")].map((row) => row.textContent.split(" · ")[0]);
    const nativeNames = jobs.map(({ jobName }) => operationsJobName(jobName, lang));

    expect(nativeNames).toEqual(webNames);
    expect(nativeNames.slice(0, -1)).not.toContain(operationsJobName(unknown, lang));
  });

  it("exposes acknowledge and retry without executing a job in the browser", () => {
    const onAcknowledge = vi.fn();
    const onRequestRetry = vi.fn();
    render(<JobHealthPanel
      state="ready"
      onAcknowledge={onAcknowledge}
      onRequestRetry={onRequestRetry}
      jobs={[{
        jobName: "deadline-notices-tick",
        title: "Issue deadline notices",
        health: "failing",
        cadence: "5 13 * * *",
        lastRun: { runId: "deadline-a", completedAt: "2026-08-22T13:05:02.000Z", failureCode: "timeout" },
        remediations: ["acknowledge", "request_retry"],
      }]}
    />);
    expect(screen.getByText(/A retry request saves your request. It doesn’t run the task again or remove the error/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Mark issue as seen Issue deadline notices" }));
    fireEvent.click(screen.getByRole("button", { name: "Record retry request Issue deadline notices" }));
    expect(onAcknowledge).toHaveBeenCalledWith({ jobName: "deadline-notices-tick", runId: "deadline-a" });
    expect(onRequestRetry).toHaveBeenCalledWith({ jobName: "deadline-notices-tick", runId: "deadline-a" });
  });

  it("names a recorded remediation on the job's line", () => {
    render(<JobHealthPanel state="ready" onAcknowledge={vi.fn()} onRequestRetry={vi.fn()} jobs={[{
      jobName: "deadline-notices-tick", title: "Issue deadline notices", health: "failing", cadence: "5 13 * * *",
      lastRun: { runId: "deadline-a", completedAt: "2026-08-22T13:05:02.000Z", failureCode: "timeout" },
      remediations: ["acknowledge", "request_retry"], acknowledgement: { remediation: "request_retry" },
    }]} />);
    expect(screen.getByText(/Issue deadline notices/).textContent).toMatch(/ · .+: /);
  });

  it.each([
    ["en", "There are no background tasks to show right now.", "A retry request saves your request."],
    ["es", "Por ahora no hay tareas en segundo plano que mostrar.", "Si pides un reintento, solo se guarda tu solicitud."],
  ])("explains the empty list and what requesting a retry does (%s)", (lang, empty, retry) => {
    render(<LanguageProvider lang={lang}><JobHealthPanel state="empty" /></LanguageProvider>);
    expect(screen.getByText(empty)).toBeInTheDocument();
    expect(screen.getByText((text) => text.includes(retry))).toBeInTheDocument();
  });

  it("says when a task has no recorded run", () => {
    render(<JobHealthPanel
      state="ready"
      jobs={[{
        jobName: "task-maintenance-daily",
        title: "Task maintenance",
        health: "never_run",
        cadence: "17 4 * * *",
        lastRun: null,
        remediations: [],
      }]}
    />);
    expect(screen.getByText(/No run recorded yet/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Mark issue as seen/ })).not.toBeInTheDocument();
  });

  it.each(["en", "es"])("names every registered background task in %s", (lang) => {
    const organizationId = "11111111-1111-4111-8111-111111111111";
    const jobs = buildJobHealthDesk({ selectedOrganizationId: organizationId });
    render(<LanguageProvider lang={lang}><JobHealthPanel state="ready" jobs={jobs} /></LanguageProvider>);
    const rows = screen.getAllByText(/ · /);
    expect(rows).toHaveLength(jobs.length);
    expect(new Set(rows.map((row) => row.textContent.split(" · ")[0])).size).toBe(jobs.length);
    for (const row of rows) expect(row).not.toHaveTextContent(/operations\.jobHealth\.|Task name unavailable|Nombre de la tarea no disponible/);
  });

  // UX-UG-DEVELOPER-AND-MACHINE-TEXT-SHOWN-TO-PEOPLE-20261122 (A-5): the
  // audit read "2026-11-22T22:00:00.124049+00:00" beside a run and the cron
  // string "17 4 * * *" beside a job that never ran.
  it("says when a job ran in the organization's zone, and never prints a schedule's cron text", () => {
    const { container } = render(<JobHealthPanel
      state="ready"
      timeZone="America/Chicago"
      jobs={[
        { jobName: "deadline-notices-tick", title: "Issue deadline notices", health: "healthy", cadence: "5 13 * * *",
          lastRun: { runId: "deadline-a", completedAt: "2026-11-22T22:00:00.124049+00:00" }, remediations: [] },
        { jobName: "task-maintenance-daily", title: "Task maintenance", health: "never_run", cadence: "17 4 * * *",
          lastRun: null, remediations: [] },
      ]}
    />);
    const times = [...container.querySelectorAll(".xus-atime")].map((node) => node.textContent);
    expect(times).toEqual(["Nov 22, 2026, 4:00 PM CST"]);
    expect(container.textContent).not.toMatch(/\* \* \*|T22:00|\+00:00|scheduler|environment/);
  });

  it("writes the run time and the never-run line in Spanish", () => {
    const { container } = render(
      <LanguageProvider lang="es">
        <JobHealthPanel state="ready" timeZone="America/Chicago" jobs={[
          { jobName: "a", title: "Avisos", health: "healthy", lastRun: { runId: "r", completedAt: "2026-11-22T22:00:00Z" }, remediations: [] },
          { jobName: "b", title: "Mantenimiento", health: "never_run", cadence: "17 4 * * *", lastRun: null, remediations: [] },
        ]} />
      </LanguageProvider>,
    );
    expect(container.querySelector(".xus-atime").textContent).toBe("22 nov 2026, 4:00 p. m. CST");
    expect(container.textContent).toContain("Aún no hay ninguna ejecución registrada.");
    expect(container.textContent).not.toMatch(/programador|\* \* \*/);
  });
});

// BUG-UG-WEB-BACKGROUND-JOBS-PRINT-RAW-FAILURE-CODES-20261125 (#10089,
// tooling ledger 918; twin of the phone's #10032): the website printed
// "Failing · provider_rejected" and said Acknowledge. It now uses the phone's
// sentences and words. Fictional jobs only.
describe("background job health in the phone's words (#10089)", () => {
  it.each([
    ["en", {
      rejected: "The service rejected the request.", unknown: "The cause of the failure is unavailable.",
      title: "Issue deadline notices", button: "Mark issue as seen Issue deadline notices", acknowledged: "Issue acknowledged", response: "marked as seen",
      digest: "Send the weekly issue summary", reminder: "Send workload reminders",
    }],
    ["es", {
      rejected: "El servicio rechazó la solicitud.", unknown: "La causa del fallo no está disponible.",
      title: "Avisos de plazos de asuntos", button: "Marcar el problema como visto Avisos de plazos de asuntos", acknowledged: "Problema reconocido", response: "marcado como visto",
      digest: "Enviar el resumen semanal de problemas", reminder: "Enviar recordatorios de carga de trabajo",
    }],
  ])("states each failure's cause in a sentence and names the button and status like the phone (%s)", (lang, expected) => {
    const onAcknowledge = vi.fn();
    const { container } = render(<LanguageProvider lang={lang}><JobHealthPanel state="ready" onAcknowledge={onAcknowledge} onRequestRetry={vi.fn()} jobs={[{
      jobName: "deadline-notices-tick", title: "Issue deadline notices", health: "failing", cadence: "5 13 * * *",
      lastRun: { runId: "deadline-a", completedAt: "2026-08-22T13:05:02.000Z", failureCode: "provider_rejected", failureCodeStored: true },
      remediations: ["acknowledge", "request_retry"],
    }, {
      jobName: "issue-intelligence-weekly-digest", health: "failing", cadence: "0 9 * * 1",
      lastRun: { runId: "digest-a", completedAt: "2026-08-22T09:00:02.000Z", failureCode: "not_a_known_code" },
      remediations: [],
    }, {
      jobName: "workload-reminders-tick", health: "acknowledged", cadence: "*/5 * * * *",
      lastRun: { runId: "reminder-a", completedAt: "2026-08-22T09:05:02.000Z", failureCode: "timeout" },
      remediations: [], acknowledgement: { remediation: "acknowledge" },
    }]} /></LanguageProvider>);
    expect(screen.getByText((text) => text.startsWith(`${expected.title} ·`)).textContent).toContain(expected.rejected);
    expect(screen.getByText((text) => text.startsWith(`${expected.digest} ·`))).toHaveTextContent(expected.unknown);
    const reminder = screen.getByText((text) => text.startsWith(`${expected.reminder} ·`)).textContent;
    expect(reminder).toContain(expected.acknowledged);
    expect(reminder).toContain(`: ${expected.response}`);
    expect(container.textContent).not.toMatch(/provider_rejected|not_a_known_code|timeout|\bAcknowledged?\b|Reconoc/);
    fireEvent.click(screen.getByRole("button", { name: expected.button }));
    // The button writes exactly what it wrote before.
    expect(onAcknowledge).toHaveBeenCalledWith({ jobName: "deadline-notices-tick", runId: "deadline-a" });
  });

  // A code guessed from the error text is not a stated cause (#10089):
  // only a stored, recognized code gets its sentence.
  it.each([
    ["en", "The service rejected the request.", "The cause of the failure is unavailable.", "Send notifications", "Issue deadline notices"],
    ["es", "El servicio rechazó la solicitud.", "La causa del fallo no está disponible.", "Enviar notificaciones", "Avisos de plazos de asuntos"],
  ])("names a cause only for a stored code, never for one guessed from the error text (%s)", (lang, rejected, unavailable, notifications, stated) => {
    const organizationId = "11111111-1111-4111-8111-111111111111";
    const jobs = buildJobHealthDesk({
      selectedOrganizationId: organizationId,
      nowMs: Date.parse("2026-08-22T14:00:00.000Z"),
      runs: [
        { jobName: "notifications-dispatch-tick", runId: "guessed-a", status: "failed", organizationId,
          startedAt: "2026-08-22T13:55:00.000Z", completedAt: "2026-08-22T13:55:02.000Z", errorMessage: "invalid payload from the relay" },
        { jobName: "deadline-notices-tick", runId: "stored-a", status: "failed", organizationId, failureCode: "provider_rejected",
          startedAt: "2026-08-22T13:00:00.000Z", completedAt: "2026-08-22T13:00:02.000Z", errorMessage: null },
      ],
    });
    const guessed = jobs.find((job) => job.jobName === "notifications-dispatch-tick");
    // The guess itself is unchanged for every other reader of failureCode.
    expect([guessed.lastRun.failureCode, guessed.lastRun.failureCodeStored]).toEqual(["provider_rejected", false]);
    render(<LanguageProvider lang={lang}><JobHealthPanel state="ready" jobs={jobs} onAcknowledge={vi.fn()} onRequestRetry={vi.fn()} /></LanguageProvider>);
    const guessedLine = screen.getByText((text) => text.startsWith(`${notifications} ·`)).textContent;
    expect(guessedLine).toContain(unavailable);
    expect(guessedLine).not.toContain(rejected);
    expect(screen.getByText((text) => text.startsWith(`${stated} ·`))).toHaveTextContent(rejected);
  });
});

// Ledger 1208 (#12631): a scheduled run that waited out a migration's
// lock is recorded as skipped with code lock_busy. The desk names it as a
// deferral in plain words, never as a failure whose cause is unavailable, and
// offers no remediation for it.
describe("a run deferred while the database was busy with an update (ledger 1208)", () => {
  it.each([
    ["en", "Skipped", "Deferred: the database was busy with an update, so the job waits for its next scheduled run.", "The cause of the failure is unavailable."],
    ["es", "Omitido", "Aplazada: la base de datos estaba ocupada con una actualización, así que la tarea espera a su próxima ejecución programada.", "La causa del fallo no está disponible."],
  ])("says the run was deferred (%s)", (lang, skipped, deferred, unavailable) => {
    const jobs = buildJobHealthDesk({
      selectedOrganizationId: ORG_A,
      nowMs: Date.parse("2026-08-22T14:01:00.000Z"),
      runs: [{ jobName: "notifications-dispatch-tick", runId: "busy-a", status: "skipped", organizationId: ORG_A, failureCode: "lock_busy",
        startedAt: "2026-08-22T14:00:00.000Z", completedAt: "2026-08-22T14:00:03.000Z", errorMessage: null }],
    });
    const job = jobs.find((row) => row.jobName === "notifications-dispatch-tick");
    expect(job.lastRun).toMatchObject({ failureCode: null, deferralCode: "lock_busy", failureCodeStored: false });
    expect(job.health).toBe("skipped");
    expect(job.remediations).toEqual([]);
    const { container } = render(<LanguageProvider lang={lang}><JobHealthPanel state="ready" jobs={[job]} onAcknowledge={vi.fn()} onRequestRetry={vi.fn()} /></LanguageProvider>);
    const line = container.querySelector(".xus-arow .xus-atext").textContent;
    expect(line).toContain(`${skipped} · ${deferred}`);
    expect(line).not.toContain(unavailable);
    expect(container.textContent).not.toMatch(/lock_busy/);
  });

  it("keeps lock_busy a deferral only on a skipped run", () => {
    const jobs = buildJobHealthDesk({
      selectedOrganizationId: ORG_A,
      nowMs: Date.parse("2026-08-22T14:01:00.000Z"),
      runs: [{ jobName: "notifications-dispatch-tick", runId: "busy-b", status: "failed", organizationId: ORG_A, failureCode: "lock_busy",
        startedAt: "2026-08-22T14:00:00.000Z", completedAt: "2026-08-22T14:00:03.000Z", errorMessage: null }],
    });
    expect(jobs.find((row) => row.jobName === "notifications-dispatch-tick").lastRun).toMatchObject({ failureCode: "unknown", deferralCode: null });
  });
});
