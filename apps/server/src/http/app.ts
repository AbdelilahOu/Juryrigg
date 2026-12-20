import { appRouter } from "@Juryrigg/api/routers/index";
import { OpenAPIHandler } from "@orpc/openapi/fetch";
import { OpenAPIReferencePlugin } from "@orpc/openapi/plugins";
import { onError } from "@orpc/server";
import { RPCHandler } from "@orpc/server/fetch";
import { ZodToJsonSchemaConverter } from "@orpc/zod/zod4";
import { createAuthMiddleware, type BetterAuthInstance } from "evlog/better-auth";
import { evlog, type EvlogVariables } from "evlog/hono";
import { Hono } from "hono";
import { cors } from "hono/cors";

import { createContext } from "../adapters/context";
import { ENV } from "../adapters/env.server";
import { createAuth, getDb } from "../adapters/services";
import { createCsrfGuard } from "./middleware/csrf";
import { initServerLogger, logOrpcError } from "./middleware/logging";
import { createApprovalRoutes } from "./routes/approvals/routes";
import { createWebhookRoutes } from "./routes/webhooks/routes";

initServerLogger();

const identifyUser = createAuthMiddleware((await createAuth()) as BetterAuthInstance, {
  exclude: ["/api/auth/**", "/webhooks/**", "/approvals/**"],
  maskEmail: true,
});

export const app = new Hono<EvlogVariables>();

app.use(evlog());
app.use("*", async (c, next) => {
  await identifyUser(c.get("log"), c.req.raw.headers, c.req.path);
  await next();
});

app.use(
  "/*",
  cors({
    origin: ENV.CORS_ORIGIN,
    allowMethods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allowHeaders: ["Content-Type", "Authorization"],
    credentials: true,
  }),
);

app.use(
  "/*",
  createCsrfGuard({
    trustedOrigins: [ENV.CORS_ORIGIN],
  }),
);

app.on(["POST", "GET"], "/api/auth/*", async (c) => (await createAuth()).handler(c.req.raw));

app.route(
  "/webhooks",
  createWebhookRoutes({
    getDb,
    getDedupKv: () => ENV.DEDUP_KV,
    getCloudflareSecret: () => ENV.CF_LOGPUSH_SECRET,
    getGitHubSecret: () => ENV.GITHUB_WEBHOOK_SECRET,
    getIncidentWorkflow: () => ENV.INCIDENT_WORKFLOW,
  }),
);

app.route(
  "/approvals",
  createApprovalRoutes({
    getDedupKv: () => ENV.DEDUP_KV,
    getTokenSecret: () => ENV.APPROVAL_TOKEN_SECRET,
    getIncidentWorkflow: () => ENV.INCIDENT_WORKFLOW,
  }),
);

export const apiHandler = new OpenAPIHandler(appRouter, {
  plugins: [
    new OpenAPIReferencePlugin({
      schemaConverters: [new ZodToJsonSchemaConverter()],
    }),
  ],
  interceptors: [
    onError((error) => {
      logOrpcError(error, "openapi");
    }),
  ],
});

export const rpcHandler = new RPCHandler(appRouter, {
  interceptors: [
    onError((error) => {
      logOrpcError(error, "rpc");
    }),
  ],
});

app.use("/*", async (c, next) => {
  const context = await createContext({ context: c });

  const rpcResult = await rpcHandler.handle(c.req.raw, {
    prefix: "/rpc",
    context: context,
  });

  if (rpcResult.matched) {
    return c.newResponse(rpcResult.response.body, rpcResult.response);
  }

  const apiResult = await apiHandler.handle(c.req.raw, {
    prefix: "/api-reference",
    context: context,
  });

  if (apiResult.matched) {
    return c.newResponse(apiResult.response.body, apiResult.response);
  }

  await next();
});

app.get("/", (c) => {
  return c.text("OK");
});

export default app;
