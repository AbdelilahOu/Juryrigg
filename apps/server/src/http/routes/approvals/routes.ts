import {
  buildApprovalNonceKey,
  consumeApprovalNonce,
  escapeHtml,
  verifyApprovalToken,
  type ApprovalAction,
  type ApprovalNonceStore,
  type ApprovalTokenPayload,
  type VerifyApprovalTokenErrorCode,
} from "@Juryrigg/api/modules/approvals/index";
import type { EvlogVariables } from "evlog/hono";
import { Hono, type Context } from "hono";
import type { ContentfulStatusCode } from "hono/utils/http-status";

const HUMAN_APPROVAL_EVENT_TYPE = "human-approval";
const MIN_KV_TTL_SECONDS = 60;
const MAX_REASON_LENGTH = 500;

export interface ApprovalKvStore {
  get(key: string): Promise<string | null>;
  put(key: string, value: string, options?: { expirationTtl?: number }): Promise<void>;
}

export interface IncidentWorkflowInstanceHandle {
  sendEvent(options: { type: string; payload?: unknown }): Promise<void>;
}

export interface IncidentWorkflowEventSender {
  get(id: string): Promise<IncidentWorkflowInstanceHandle>;
}

export interface ApprovalRoutesDeps {
  getDedupKv: () => ApprovalKvStore;
  getTokenSecret: () => string | null | undefined;
  getIncidentWorkflow: () => IncidentWorkflowEventSender | null | undefined;
  now?: () => Date;
}

function createKvApprovalNonceStore(kv: ApprovalKvStore): ApprovalNonceStore {
  return {
    async has(key: string): Promise<boolean> {
      const existing = await kv.get(key);
      return existing !== null;
    },
    async markUsed(key: string, ttlSeconds: number): Promise<void> {
      const effectiveTtl = Math.max(MIN_KV_TTL_SECONDS, Math.ceil(ttlSeconds));
      await kv.put(key, "1", { expirationTtl: effectiveTtl });
    },
  };
}

function wantsJson(c: Context<EvlogVariables>): boolean {
  const accept = c.req.header("accept") ?? "";
  return accept.toLowerCase().includes("application/json");
}

function applySecurityHeaders(c: Context<EvlogVariables>): void {
  c.header("Cache-Control", "no-store, max-age=0");
  c.header("Pragma", "no-cache");
  c.header("Referrer-Policy", "no-referrer");
  c.header("X-Frame-Options", "DENY");
  c.header("X-Content-Type-Options", "nosniff");
  c.header(
    "Content-Security-Policy",
    "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'",
  );
}

function renderPage(options: {
  title: string;
  badge: string;
  heading: string;
  bodyHtml: string;
}): string {
  return [
    "<!doctype html>",
    '<html lang="en">',
    "<head>",
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width,initial-scale=1">',
    `<title>${escapeHtml(options.title)}</title>`,
    "</head>",
    '<body style="margin:0;padding:32px 16px;background:#09090b;color:#f4f4f5;font-family:ui-monospace,SFMono-Regular,Menlo,Monaco,Consolas,Liberation Mono,Courier New,monospace;line-height:1.55;">',
    '<main style="max-width:600px;margin:0 auto;background:#111113;border:1px solid #27272a;border-radius:0;padding:28px;">',
    `<div style="font-size:11px;letter-spacing:0.08em;color:#71717a;text-transform:uppercase;margin-bottom:8px;">${escapeHtml(options.badge)}</div>`,
    `<h1 style="margin:0 0 16px;font-size:20px;line-height:1.35;color:#fafafa;font-weight:700;">${escapeHtml(options.heading)}</h1>`,
    options.bodyHtml,
    "</main>",
    "</body>",
    "</html>",
  ].join("\n");
}

function renderConfirmationHtml(payload: ApprovalTokenPayload, rawToken: string): string {
  const isApprove = payload.action === "approve";
  const actionLabel = isApprove ? "Approve Fix" : "Reject";
  const actionSummary = isApprove
    ? "Confirming will notify the paused Juryrigg workflow to apply and push the proposed fix."
    : "Confirming will reject the proposed fix and close the approval request without pushing any code.";
  const buttonStyle = isApprove
    ? "background:#fafafa;color:#09090b;border:1px solid #fafafa;border-radius:0;"
    : "background:#18181b;color:#fafafa;border:1px solid #3f3f46;border-radius:0;";
  const expiresAtIso = new Date(payload.exp * 1000).toISOString();
  const formAction = `/approvals/${encodeURIComponent(rawToken)}`;

  const bodyHtml = [
    `<p style="margin:0 0 18px;font-size:13px;color:#a1a1aa;">${escapeHtml(actionSummary)}</p>`,
    '<table role="presentation" style="width:100%;border-collapse:collapse;border-top:1px solid #27272a;border-bottom:1px solid #27272a;margin-bottom:20px;">',
    `<tr><td style="padding:6px 12px 6px 0;color:#71717a;font-size:12px;">ACTION</td><td style="padding:6px 0;color:#fafafa;font-size:12px;font-weight:700;">${escapeHtml(actionLabel)}</td></tr>`,
    `<tr><td style="padding:6px 12px 6px 0;color:#71717a;font-size:12px;">INCIDENT</td><td style="padding:6px 0;color:#fafafa;font-size:12px;">${escapeHtml(payload.incidentId)}</td></tr>`,
    `<tr><td style="padding:6px 12px 6px 0;color:#71717a;font-size:12px;">DIAGNOSIS</td><td style="padding:6px 0;color:#fafafa;font-size:12px;">${escapeHtml(payload.diagnosisId)}</td></tr>`,
    `<tr><td style="padding:6px 12px 6px 0;color:#71717a;font-size:12px;">EXPIRES</td><td style="padding:6px 0;color:#fafafa;font-size:12px;">${escapeHtml(expiresAtIso)}</td></tr>`,
    "</table>",
    `<form method="POST" action="${escapeHtml(formAction)}">`,
    '<label for="reason" style="display:block;font-size:11px;letter-spacing:0.08em;color:#71717a;text-transform:uppercase;margin-bottom:6px;">Optional Note</label>',
    '<input id="reason" name="reason" type="text" maxlength="500" placeholder="Optional context for the audit log" style="width:100%;box-sizing:border-box;padding:8px 10px;margin-bottom:16px;background:#09090b;border:1px solid #27272a;border-radius:0;font-family:inherit;font-size:13px;color:#fafafa;">',
    `<button type="submit" style="display:inline-block;padding:10px 18px;font-family:inherit;font-size:13px;font-weight:700;cursor:pointer;${buttonStyle}">Confirm ${escapeHtml(actionLabel)}</button>`,
    "</form>",
    '<p style="margin:18px 0 0;font-size:11px;color:#71717a;">Opening this page does not modify any incident or repository. Nothing happens until you click the button above.</p>',
  ].join("\n");

  return renderPage({
    title: `Juryrigg — Confirm ${actionLabel}`,
    badge: "Juryrigg // Human Approval Confirmation",
    heading: `${actionLabel} for Incident ${payload.incidentId}`,
    bodyHtml,
  });
}

function renderDecisionRecordedHtml(
  payload: ApprovalTokenPayload,
  decision: "approved" | "rejected",
): string {
  const decisionLabel = decision === "approved" ? "Approved" : "Rejected";
  const detail =
    decision === "approved"
      ? "The approval event has been delivered to the paused Juryrigg workflow."
      : "The rejection event has been delivered to the paused Juryrigg workflow. No code changes will be pushed.";

  const bodyHtml = [
    `<p style="margin:0 0 18px;font-size:13px;color:#a1a1aa;">${escapeHtml(detail)}</p>`,
    '<table role="presentation" style="width:100%;border-collapse:collapse;border-top:1px solid #27272a;border-bottom:1px solid #27272a;">',
    `<tr><td style="padding:6px 12px 6px 0;color:#71717a;font-size:12px;">DECISION</td><td style="padding:6px 0;color:#fafafa;font-size:12px;font-weight:700;">${escapeHtml(decisionLabel)}</td></tr>`,
    `<tr><td style="padding:6px 12px 6px 0;color:#71717a;font-size:12px;">INCIDENT</td><td style="padding:6px 0;color:#fafafa;font-size:12px;">${escapeHtml(payload.incidentId)}</td></tr>`,
    `<tr><td style="padding:6px 12px 6px 0;color:#71717a;font-size:12px;">DIAGNOSIS</td><td style="padding:6px 0;color:#fafafa;font-size:12px;">${escapeHtml(payload.diagnosisId)}</td></tr>`,
    "</table>",
  ].join("\n");

  return renderPage({
    title: `Juryrigg — Decision Recorded (${decisionLabel})`,
    badge: "Juryrigg // Decision Recorded",
    heading: `Incident ${payload.incidentId} ${decisionLabel}`,
    bodyHtml,
  });
}

function renderErrorHtml(heading: string, message: string): string {
  return renderPage({
    title: `Juryrigg — ${heading}`,
    badge: "Juryrigg // Approval Link",
    heading,
    bodyHtml: `<p style="margin:0;font-size:13px;color:#a1a1aa;">${escapeHtml(message)}</p>`,
  });
}

function mapVerifyError(code: VerifyApprovalTokenErrorCode): {
  status: ContentfulStatusCode;
  heading: string;
  message: string;
  error: string;
} {
  switch (code) {
    case "EXPIRED_TOKEN":
      return {
        status: 410,
        heading: "Approval Link Expired",
        message: "This approval link has expired and can no longer be used.",
        error: "Gone",
      };
    case "INVALID_SIGNATURE":
      return {
        status: 401,
        heading: "Invalid Approval Link",
        message: "This approval link signature is invalid.",
        error: "Unauthorized",
      };
    case "INVALID_SECRET":
      return {
        status: 503,
        heading: "Approvals Unavailable",
        message: "Approval token verification is not configured on this server.",
        error: "Service Unavailable",
      };
    case "MALFORMED_TOKEN":
    case "INVALID_PAYLOAD":
      return {
        status: 400,
        heading: "Invalid Approval Link",
        message: "This approval link is malformed or invalid.",
        error: "Bad Request",
      };
  }
}

function respondError(
  c: Context<EvlogVariables>,
  options: {
    status: ContentfulStatusCode;
    heading: string;
    message: string;
    error: string;
    code: string;
  },
) {
  applySecurityHeaders(c);
  if (wantsJson(c)) {
    return c.json(
      {
        error: options.error,
        code: options.code,
        message: options.message,
      },
      options.status,
    );
  }
  return c.html(renderErrorHtml(options.heading, options.message), options.status);
}

async function parseOptionalReason(c: Context<EvlogVariables>): Promise<string | undefined> {
  const contentType = (c.req.header("content-type") ?? "").toLowerCase();

  let rawReason: unknown;
  try {
    if (contentType.includes("application/json")) {
      const body = (await c.req.json()) as { reason?: unknown };
      rawReason = body?.reason;
    } else if (
      contentType.includes("application/x-www-form-urlencoded") ||
      contentType.includes("multipart/form-data")
    ) {
      const form = await c.req.parseBody();
      rawReason = form.reason;
    }
  } catch {
    return undefined;
  }

  if (typeof rawReason !== "string") {
    return undefined;
  }

  const trimmed = rawReason.trim();
  if (trimmed.length === 0) {
    return undefined;
  }

  return trimmed.slice(0, MAX_REASON_LENGTH);
}

function toWorkflowDecision(action: ApprovalAction): "approved" | "rejected" {
  return action === "approve" ? "approved" : "rejected";
}

export function createApprovalRoutes(deps: ApprovalRoutesDeps): Hono<EvlogVariables> {
  const routes = new Hono<EvlogVariables>();
  const now = deps.now ?? (() => new Date());

  routes.get("/:token", async (c) => {
    const token = c.req.param("token");
    const secret = deps.getTokenSecret() ?? "";
    const verification = await verifyApprovalToken(token, secret, now().getTime());

    if (!verification.ok) {
      const mapped = mapVerifyError(verification.code);
      c.get("log")?.set({
        approval: {
          method: "GET",
          outcome: "rejected",
          reason: verification.code,
        },
      });
      return respondError(c, { ...mapped, code: verification.code });
    }

    const { payload } = verification;
    const nonceStore = createKvApprovalNonceStore(deps.getDedupKv());
    const alreadyUsed = await nonceStore.has(buildApprovalNonceKey(payload.nonce));

    if (alreadyUsed) {
      c.get("log")?.set({
        approval: {
          method: "GET",
          outcome: "already_used",
          incidentId: payload.incidentId,
          diagnosisId: payload.diagnosisId,
          workflowInstanceId: payload.workflowInstanceId,
          action: payload.action,
        },
      });
      return respondError(c, {
        status: 409,
        heading: "Approval Link Already Used",
        message: "This approval link has already been confirmed and cannot be reused.",
        error: "Conflict",
        code: "NONCE_ALREADY_USED",
      });
    }

    c.get("log")?.set({
      approval: {
        method: "GET",
        outcome: "confirmation_rendered",
        incidentId: payload.incidentId,
        diagnosisId: payload.diagnosisId,
        workflowInstanceId: payload.workflowInstanceId,
        action: payload.action,
      },
    });

    applySecurityHeaders(c);
    return c.html(renderConfirmationHtml(payload, token), 200);
  });

  routes.post("/:token", async (c) => {
    const token = c.req.param("token");
    const secret = deps.getTokenSecret() ?? "";
    const nowMs = now().getTime();
    const verification = await verifyApprovalToken(token, secret, nowMs);

    if (!verification.ok) {
      const mapped = mapVerifyError(verification.code);
      c.get("log")?.set({
        approval: {
          method: "POST",
          outcome: "rejected",
          reason: verification.code,
        },
      });
      return respondError(c, { ...mapped, code: verification.code });
    }

    const { payload } = verification;
    const workflowBinding = deps.getIncidentWorkflow();
    if (!workflowBinding) {
      c.get("log")?.set({
        approval: {
          method: "POST",
          outcome: "workflow_unavailable",
          incidentId: payload.incidentId,
          diagnosisId: payload.diagnosisId,
          workflowInstanceId: payload.workflowInstanceId,
          action: payload.action,
        },
      });
      return respondError(c, {
        status: 503,
        heading: "Workflow Unavailable",
        message: "Incident workflow binding is not configured on this server.",
        error: "Service Unavailable",
        code: "WORKFLOW_UNAVAILABLE",
      });
    }

    const nonceStore = createKvApprovalNonceStore(deps.getDedupKv());
    const remainingTtlSeconds = Math.max(1, payload.exp - Math.floor(nowMs / 1000));
    const consumed = await consumeApprovalNonce(payload.nonce, remainingTtlSeconds, nonceStore);

    if (!consumed) {
      c.get("log")?.set({
        approval: {
          method: "POST",
          outcome: "replayed",
          incidentId: payload.incidentId,
          diagnosisId: payload.diagnosisId,
          workflowInstanceId: payload.workflowInstanceId,
          action: payload.action,
        },
      });
      return respondError(c, {
        status: 409,
        heading: "Approval Link Already Used",
        message: "This approval link has already been used. Duplicate submissions are ignored.",
        error: "Conflict",
        code: "NONCE_ALREADY_USED",
      });
    }

    const reason = await parseOptionalReason(c);
    const decision = toWorkflowDecision(payload.action);
    const instance = await workflowBinding.get(payload.workflowInstanceId);

    await instance.sendEvent({
      type: HUMAN_APPROVAL_EVENT_TYPE,
      payload: {
        decision,
        actor: "email-approval",
        ...(reason ? { reason } : {}),
      },
    });

    c.get("log")?.set({
      approval: {
        method: "POST",
        outcome: "event_sent",
        incidentId: payload.incidentId,
        diagnosisId: payload.diagnosisId,
        workflowInstanceId: payload.workflowInstanceId,
        action: payload.action,
        decision,
        hasReason: reason !== undefined,
      },
    });

    applySecurityHeaders(c);
    if (wantsJson(c)) {
      return c.json(
        {
          ok: true,
          incidentId: payload.incidentId,
          diagnosisId: payload.diagnosisId,
          workflowInstanceId: payload.workflowInstanceId,
          decision,
        },
        200,
      );
    }

    return c.html(renderDecisionRecordedHtml(payload, decision), 200);
  });

  return routes;
}
