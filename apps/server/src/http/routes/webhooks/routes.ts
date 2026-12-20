import {
  ingestCloudflareWebhook,
  ingestGitHubWebhook,
  type DedupKvStore,
} from "@Juryrigg/api/modules/ingestion/index";
import type { Database } from "@Juryrigg/db";
import type { IncidentWorkflowParams } from "@Juryrigg/infra/alchemy.run";
import type { EvlogVariables } from "evlog/hono";
import { Hono } from "hono";
import { ZodError } from "zod";

import {
  GITHUB_SIGNATURE_HEADER,
  verifyCloudflareWebhookSignature,
  verifyGitHubSignature,
} from "./verify";

export interface IncidentWorkflowTrigger {
  create(options: { id: string; params: IncidentWorkflowParams }): Promise<{ id: string }>;
}

export interface WebhookRoutesDeps {
  getDb: () => Database;
  getDedupKv: () => DedupKvStore;
  getCloudflareSecret: () => string | null | undefined;
  getGitHubSecret: () => string | null | undefined;
  getIncidentWorkflow?: () => IncidentWorkflowTrigger | null | undefined;
}

async function triggerIncidentWorkflowIfNew(
  result: { accepted: boolean; deduplicated: boolean; incidentId: string | null },
  getIncidentWorkflow?: () => IncidentWorkflowTrigger | null | undefined,
): Promise<boolean> {
  if (!result.accepted || result.deduplicated || !result.incidentId) {
    return false;
  }

  const workflow = getIncidentWorkflow?.();
  if (!workflow) {
    return false;
  }

  await workflow.create({
    id: result.incidentId,
    params: { incidentId: result.incidentId },
  });
  return true;
}

export function createWebhookRoutes(deps: WebhookRoutesDeps): Hono<EvlogVariables> {
  const routes = new Hono<EvlogVariables>();

  routes.post("/cloudflare", async (c) => {
    const rawBody = await c.req.text();
    const isValid = await verifyCloudflareWebhookSignature(
      rawBody,
      c.req.raw.headers,
      deps.getCloudflareSecret(),
    );

    if (!isValid) {
      c.get("log")?.set({
        webhook: {
          provider: "cloudflare",
          accepted: false,
          reason: "invalid_signature",
        },
      });
      return c.json({ error: "Unauthorized", message: "Invalid webhook signature" }, 401);
    }

    let payload: unknown;
    try {
      payload = JSON.parse(rawBody);
    } catch {
      c.get("log")?.set({
        webhook: {
          provider: "cloudflare",
          accepted: false,
          reason: "invalid_json",
        },
      });
      return c.json({ error: "Bad Request", message: "Invalid JSON payload" }, 400);
    }

    try {
      const result = await ingestCloudflareWebhook(payload, {
        db: deps.getDb(),
        kv: deps.getDedupKv(),
      });

      const workflowTriggered = await triggerIncidentWorkflowIfNew(
        result,
        deps.getIncidentWorkflow,
      );

      c.get("log")?.set({
        webhook: {
          provider: "cloudflare",
          accepted: result.accepted,
          deduplicated: result.deduplicated,
          reason: result.reason,
          incidentId: result.incidentId,
          serviceName: result.serviceName,
          serviceMappingId: result.serviceMappingId,
          fingerprint: result.fingerprint,
          occurrenceCount: result.occurrenceCount,
          workflowTriggered,
        },
      });

      return c.json(
        {
          accepted: result.accepted,
          deduplicated: result.deduplicated,
          incidentId: result.incidentId,
        },
        200,
      );
    } catch (error) {
      if (error instanceof ZodError) {
        c.get("log")?.set({
          webhook: {
            provider: "cloudflare",
            accepted: false,
            reason: "invalid_payload",
            issueCount: error.issues.length,
          },
        });
        return c.json({ error: "Bad Request", message: "Invalid webhook payload" }, 400);
      }
      throw error;
    }
  });

  routes.post("/github", async (c) => {
    const rawBody = await c.req.text();
    const eventName = c.req.header("x-github-event") ?? "";
    const deliveryId = c.req.header("x-github-delivery") ?? undefined;
    const isValid = await verifyGitHubSignature(
      rawBody,
      c.req.header(GITHUB_SIGNATURE_HEADER),
      deps.getGitHubSecret(),
    );

    if (!isValid) {
      c.get("log")?.set({
        webhook: {
          provider: "github",
          eventType: eventName || "unknown",
          deliveryId,
          accepted: false,
          reason: "invalid_signature",
        },
      });
      return c.json({ error: "Unauthorized", message: "Invalid webhook signature" }, 401);
    }

    let payload: unknown;
    try {
      payload = JSON.parse(rawBody);
    } catch {
      c.get("log")?.set({
        webhook: {
          provider: "github",
          eventType: eventName || "unknown",
          deliveryId,
          accepted: false,
          reason: "invalid_json",
        },
      });
      return c.json({ error: "Bad Request", message: "Invalid JSON payload" }, 400);
    }

    try {
      const result = await ingestGitHubWebhook(eventName, payload, {
        db: deps.getDb(),
        kv: deps.getDedupKv(),
      });

      const workflowTriggered = await triggerIncidentWorkflowIfNew(
        result,
        deps.getIncidentWorkflow,
      );

      c.get("log")?.set({
        webhook: {
          provider: "github",
          eventType: eventName || "unknown",
          deliveryId,
          accepted: result.accepted,
          deduplicated: result.deduplicated,
          reason: result.reason,
          incidentId: result.incidentId,
          serviceName: result.serviceName,
          serviceMappingId: result.serviceMappingId,
          fingerprint: result.fingerprint,
          occurrenceCount: result.occurrenceCount,
          workflowTriggered,
        },
      });

      return c.json(
        {
          accepted: result.accepted,
          deduplicated: result.deduplicated,
          incidentId: result.incidentId,
        },
        200,
      );
    } catch (error) {
      if (error instanceof ZodError) {
        c.get("log")?.set({
          webhook: {
            provider: "github",
            eventType: eventName || "unknown",
            deliveryId,
            accepted: false,
            reason: "invalid_payload",
            issueCount: error.issues.length,
          },
        });
        return c.json({ error: "Bad Request", message: "Invalid webhook payload" }, 400);
      }
      throw error;
    }
  });

  return routes;
}
