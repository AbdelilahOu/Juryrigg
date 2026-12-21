import { cleanup, fireEvent, render, screen, waitFor } from "@solidjs/testing-library";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { DiffViewer } from "./diff-viewer";
import {
  IncidentDetail,
  type IncidentDetailData,
  type IncidentDiagnosisItem,
} from "./incident-detail";
import { IncidentFeed, type IncidentListItem } from "./incident-feed";
import { WorkflowTimeline } from "./workflow-timeline";

const sampleIncidents: IncidentListItem[] = [
  {
    id: "inc-awaiting-1",
    source: "cloudflare_logpush",
    status: "awaiting_approval",
    title: "TypeError: Cannot read properties of undefined (reading 'id')",
    errorMessage: "TypeError: Cannot read properties of undefined (reading 'id') at checkout.ts:42",
    serviceName: "checkout-worker",
    githubOwner: "acme-org",
    githubRepo: "checkout-api",
    patchPrUrl: null,
    occurrenceCount: 7,
    lastSeenAt: new Date("2026-12-20T20:15:00Z"),
  },
  {
    id: "inc-patched-2",
    source: "github_webhook",
    status: "patched",
    title: "ReferenceError: formatCurrency is not defined",
    errorMessage: "ReferenceError: formatCurrency is not defined in billing handler",
    serviceName: "billing-worker",
    githubOwner: "acme-org",
    githubRepo: "billing-api",
    patchPrUrl: "https://github.com/acme-org/billing-api/pull/412",
    occurrenceCount: 1,
    lastSeenAt: new Date("2026-12-20T19:00:00Z"),
  },
  {
    id: "inc-open-3",
    source: "cloudflare_logpush",
    status: "open",
    title: "RangeError: Invalid time value",
    errorMessage: "RangeError: Invalid time value when parsing webhook timestamp",
    serviceName: "events-worker",
    githubOwner: "acme-org",
    githubRepo: "events-ingest",
    patchPrUrl: null,
    occurrenceCount: 3,
    lastSeenAt: new Date("2026-12-20T18:30:00Z"),
  },
];

const sampleDetail: IncidentDetailData = {
  id: "inc-awaiting-1",
  source: "cloudflare_logpush",
  status: "awaiting_approval",
  title: "TypeError: Cannot read properties of undefined (reading 'id')",
  errorMessage: "TypeError: Cannot read properties of undefined (reading 'id')",
  stackTrace:
    "TypeError: Cannot read properties of undefined (reading 'id')\n    at handleCheckout (src/checkout.ts:42:18)\n    at fetch (src/index.ts:19:12)",
  serviceName: "checkout-worker",
  githubOwner: "acme-org",
  githubRepo: "checkout-api",
  commitSha: "a1b2c3d4e5f67890",
  prNumber: 88,
  workflowInstanceId: "wf-checkout-001",
  patchBranch: "juryrigg/fix-inc-awaiting-1",
  patchCommitSha: "9f8e7d6c5b4a3210",
  patchPrUrl: "https://github.com/acme-org/checkout-api/pull/91",
  occurrenceCount: 7,
  firstSeenAt: new Date("2026-12-20T19:00:00Z"),
  lastSeenAt: new Date("2026-12-20T20:15:00Z"),
};

const sampleDiff = [
  "diff --git a/src/checkout.ts b/src/checkout.ts",
  "--- a/src/checkout.ts",
  "+++ b/src/checkout.ts",
  "@@ -40,5 +40,8 @@ export function handleCheckout(order?: Order) {",
  "   const currency = 'USD';",
  "-  return charge(order.id, currency);",
  "+  if (!order) {",
  "+    throw new Error('Missing order payload');",
  "+  }",
  "+  return charge(order.id, currency);",
  " }",
].join("\n");

const sampleDiagnosis: IncidentDiagnosisItem = {
  id: "diag-1",
  incidentId: "inc-awaiting-1",
  isCodeBug: true,
  confidence: "high",
  reasoning: "handleCheckout dereferences order.id without guarding against undefined payloads.",
  summary: "Guard against missing order payload before reading order.id.",
  unifiedDiff: sampleDiff,
  affectedFiles: ["src/checkout.ts", "src/index.ts"],
  filesReadCount: 3,
  model: "@cf/qwen/qwen2.5-coder-32b-instruct",
  createdAt: new Date("2026-12-20T20:16:00Z"),
};

describe("IncidentFeed", () => {
  afterEach(() => {
    cleanup();
  });

  it("renders all incidents with status badges, occurrence counts, PR links, and detail links", () => {
    const { getByText, queryByRole } = render(() => <IncidentFeed incidents={sampleIncidents} />);

    expect(getByText("checkout-worker")).toBeTruthy();
    expect(getByText("acme-org/checkout-api")).toBeTruthy();
    expect(getByText("7 occurrences")).toBeTruthy();
    expect(getByText("1 occurrence")).toBeTruthy();

    const prLink = queryByRole("link", { name: "View PR" });
    expect(prLink?.getAttribute("href")).toBe("https://github.com/acme-org/billing-api/pull/412");

    const detailLink = getByText(
      "TypeError: Cannot read properties of undefined (reading 'id')",
    ).closest("a");
    expect(detailLink?.getAttribute("href")).toBe("/dashboard/incidents/inc-awaiting-1");
  });

  it("filters incidents by status tab", async () => {
    const { getByRole, queryByText } = render(() => <IncidentFeed incidents={sampleIncidents} />);

    // Initially all 3 are visible
    expect(queryByText("checkout-worker")).toBeTruthy();
    expect(queryByText("billing-worker")).toBeTruthy();
    expect(queryByText("events-worker")).toBeTruthy();

    // Filter to Patched
    await fireEvent.click(getByRole("tab", { name: /Patched/ }));
    expect(queryByText("billing-worker")).toBeTruthy();
    expect(queryByText("checkout-worker")).toBeNull();
    expect(queryByText("events-worker")).toBeNull();

    // Filter to Dismissed (0 matches -> empty state)
    await fireEvent.click(getByRole("tab", { name: /Dismissed/ }));
    expect(queryByText("No incidents match this filter")).toBeTruthy();

    // Filter back to Awaiting Approval
    await fireEvent.click(getByRole("tab", { name: /Awaiting Approval/ }));
    expect(queryByText("checkout-worker")).toBeTruthy();
    expect(queryByText("billing-worker")).toBeNull();
  });

  it("renders KPI summary strip with accurate status counts", () => {
    const incidentsWithClosed: IncidentListItem[] = [
      ...sampleIncidents,
      {
        id: "inc-dismissed-4",
        source: "cloudflare_logpush",
        status: "dismissed",
        title: "Transient upstream timeout",
        errorMessage: "Error: 502 Bad Gateway from upstream",
        serviceName: "edge-proxy",
        githubOwner: "acme-org",
        githubRepo: "edge-proxy",
        patchPrUrl: null,
        occurrenceCount: 2,
        lastSeenAt: new Date("2026-12-20T17:00:00Z"),
      },
      {
        id: "inc-rejected-5",
        source: "github_webhook",
        status: "rejected",
        title: "Rejected patch proposal",
        errorMessage: "AssertionError: expected 200 to equal 201",
        serviceName: "api-worker",
        githubOwner: "acme-org",
        githubRepo: "api-service",
        patchPrUrl: null,
        occurrenceCount: 1,
        lastSeenAt: new Date("2026-12-20T16:30:00Z"),
      },
    ];

    const { container } = render(() => <IncidentFeed incidents={incidentsWithClosed} />);

    expect(container.querySelector('[data-kpi="total"]')?.textContent).toContain("5");
    expect(container.querySelector('[data-kpi="awaiting_approval"]')?.textContent).toContain("1");
    expect(container.querySelector('[data-kpi="patched"]')?.textContent).toContain("1");
    expect(container.querySelector('[data-kpi="dismissed_triaged"]')?.textContent).toContain("2");
  });

  it("renders empty state with a direct link to connect a project when no incidents exist", () => {
    const { getByRole, getByText } = render(() => <IncidentFeed incidents={[]} />);
    expect(getByText("No incidents recorded yet")).toBeTruthy();

    const connectLink = getByRole("link", { name: "Connect your first project" });
    expect(connectLink.getAttribute("href")).toBe("/dashboard/services");
  });

  it("allows resetting filter from filtered empty state", async () => {
    const { getByRole, queryByText } = render(() => <IncidentFeed incidents={sampleIncidents} />);

    await fireEvent.click(getByRole("tab", { name: /Dismissed/ }));
    expect(queryByText("No incidents match this filter")).toBeTruthy();

    await fireEvent.click(getByRole("button", { name: "Show all incidents" }));
    expect(queryByText("checkout-worker")).toBeTruthy();
    expect(queryByText("billing-worker")).toBeTruthy();
  });
});

describe("DiffViewer", () => {
  afterEach(() => {
    cleanup();
  });

  it("renders file headers, hunk markers, added (+) lines, removed (-) lines, and context lines", () => {
    const { container, getByText } = render(() => <DiffViewer diff={sampleDiff} />);

    const headerRows = container.querySelectorAll('tr[data-line-type="header"]');
    const hunkRows = container.querySelectorAll('tr[data-line-type="hunk"]');
    const addRows = container.querySelectorAll('tr[data-line-type="add"]');
    const removeRows = container.querySelectorAll('tr[data-line-type="remove"]');
    const contextRows = container.querySelectorAll('tr[data-line-type="context"]');

    expect(headerRows.length).toBe(3);
    expect(hunkRows.length).toBe(1);
    expect(addRows.length).toBe(4);
    expect(removeRows.length).toBe(1);
    expect(contextRows.length).toBe(2);

    expect(getByText("+4")).toBeTruthy();
    expect(getByText("-1")).toBeTruthy();
    expect(
      getByText("@@ -40,5 +40,8 @@ export function handleCheckout(order?: Order) {"),
    ).toBeTruthy();
  });

  it("renders potentially malicious HTML/script payloads as inert text without executing or injecting DOM nodes", () => {
    const xssDiff = [
      "--- a/src/template.ts",
      "+++ b/src/template.ts",
      "@@ -1,2 +1,2 @@",
      '-const oldHtml = "<img src=x onerror=alert(1)>";',
      '+const safeHtml = "<script>window.__xss = true</script>";',
    ].join("\n");

    const { container } = render(() => <DiffViewer diff={xssDiff} />);

    expect(container.querySelector("script")).toBeNull();
    expect(container.querySelector("img")).toBeNull();
    expect(container.textContent).toContain("<img src=x onerror=alert(1)>");
    expect(container.textContent).toContain("<script>window.__xss = true</script>");
  });

  it("renders a fallback when diff is empty", () => {
    const { getByText } = render(() => <DiffViewer diff={null} />);
    expect(getByText("No unified diff available.")).toBeTruthy();
  });
});

describe("WorkflowTimeline", () => {
  afterEach(() => {
    cleanup();
  });

  it("shows Clef 2 Triage as current when incident is open", () => {
    const { container } = render(() => <WorkflowTimeline status="open" />);

    expect(container.querySelector('[data-stage="ingested"]')?.getAttribute("data-state")).toBe(
      "completed",
    );
    expect(container.querySelector('[data-stage="triage"]')?.getAttribute("data-state")).toBe(
      "current",
    );
    expect(container.querySelector('[data-stage="patch_pr"]')?.getAttribute("data-state")).toBe(
      "pending",
    );
  });

  it("shows Email Approval as current and Artifacts file read count when awaiting_approval", () => {
    const { container, getByText } = render(() => (
      <WorkflowTimeline status="awaiting_approval" diagnoses={[sampleDiagnosis]} />
    ));

    expect(container.querySelector('[data-stage="artifacts"]')?.getAttribute("data-state")).toBe(
      "completed",
    );
    expect(container.querySelector('[data-stage="diagnosis"]')?.getAttribute("data-state")).toBe(
      "completed",
    );
    expect(container.querySelector('[data-stage="approval"]')?.getAttribute("data-state")).toBe(
      "current",
    );
    expect(getByText("3 files read")).toBeTruthy();
  });

  it("marks all 6 stages completed when patched", () => {
    const { container } = render(() => (
      <WorkflowTimeline
        status="patched"
        diagnoses={[sampleDiagnosis]}
        patchPrUrl="https://github.com/acme-org/checkout-api/pull/91"
      />
    ));

    const stages = container.querySelectorAll("li[data-stage]");
    expect(stages.length).toBe(6);
    for (const stage of stages) {
      expect(stage.getAttribute("data-state")).toBe("completed");
    }
  });

  it("marks Email Approval failed and Patch PR skipped when rejected", () => {
    const { container } = render(() => (
      <WorkflowTimeline status="rejected" diagnoses={[sampleDiagnosis]} />
    ));

    expect(container.querySelector('[data-stage="approval"]')?.getAttribute("data-state")).toBe(
      "failed",
    );
    expect(container.querySelector('[data-stage="patch_pr"]')?.getAttribute("data-state")).toBe(
      "skipped",
    );
  });
});

describe("IncidentDetail", () => {
  afterEach(() => {
    cleanup();
  });

  it("renders workflow timeline, stack trace, diagnosis card, Artifacts ops, diff viewer, PR link, and dismiss action", async () => {
    const onDismiss = vi.fn(async () => {});
    const { getByRole, getByText } = render(() => (
      <IncidentDetail incident={sampleDetail} diagnoses={[sampleDiagnosis]} onDismiss={onDismiss} />
    ));

    expect(getByText("Workflow Progress")).toBeTruthy();
    expect(getByText("INCIDENT")).toBeTruthy();
    expect(getByText("SERVICE")).toBeTruthy();
    expect(getByText("REPO")).toBeTruthy();
    expect(getByText("REF")).toBeTruthy();
    expect(getByText(/at handleCheckout \(src\/checkout\.ts:42:18\)/)).toBeTruthy();
    expect(getByText("Code Bug Verified")).toBeTruthy();
    expect(getByText("high confidence")).toBeTruthy();
    expect(getByText("3 files read (~0.03 Artifacts ops)")).toBeTruthy();
    expect(getByText("Guard against missing order payload before reading order.id.")).toBeTruthy();
    expect(getByText("Proposed Patch Diff")).toBeTruthy();

    const prLink = getByRole("link", { name: "Open Patch PR" });
    expect(prLink.getAttribute("href")).toBe("https://github.com/acme-org/checkout-api/pull/91");

    const dismissButton = getByRole("button", { name: "Dismiss Incident" });
    await fireEvent.click(dismissButton);

    const confirmButton = await screen.findByRole("button", { name: "Confirm Dismiss" });
    await fireEvent.click(confirmButton);

    await waitFor(() => {
      expect(onDismiss).toHaveBeenCalledTimes(1);
    });
  });

  it("cancels dismissing an incident when the confirmation dialog is canceled", async () => {
    const onDismiss = vi.fn(async () => {});
    const { getByRole } = render(() => (
      <IncidentDetail incident={sampleDetail} diagnoses={[sampleDiagnosis]} onDismiss={onDismiss} />
    ));

    await fireEvent.click(getByRole("button", { name: "Dismiss Incident" }));
    await fireEvent.click(await screen.findByRole("button", { name: "Cancel" }));

    expect(onDismiss).not.toHaveBeenCalled();
    await waitFor(() => {
      expect(screen.queryByRole("button", { name: "Confirm Dismiss" })).toBeNull();
    });
  });

  it("toggles the collapsible stack trace section", async () => {
    const { getByRole, queryByText } = render(() => (
      <IncidentDetail incident={sampleDetail} diagnoses={[sampleDiagnosis]} />
    ));

    const trigger = getByRole("button", { name: "Stack Trace" });
    expect(trigger.getAttribute("aria-expanded")).toBe("true");
    expect(queryByText(/at handleCheckout \(src\/checkout\.ts:42:18\)/)).toBeTruthy();

    await fireEvent.click(trigger);
    await waitFor(() => {
      expect(trigger.getAttribute("aria-expanded")).toBe("false");
    });
  });

  it("disables the dismiss button when incident is already dismissed", () => {
    const { getByRole } = render(() => (
      <IncidentDetail
        incident={{ ...sampleDetail, status: "dismissed" }}
        diagnoses={[]}
        onDismiss={vi.fn()}
      />
    ));

    const dismissButton = getByRole("button", { name: "Dismiss Incident" }) as HTMLButtonElement;
    expect(dismissButton.disabled).toBe(true);
  });
});
