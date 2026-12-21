import * as Cloudflare from "@alchemy.run/cloudflare";
import * as Alchemy from "alchemy";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";
import "varlock/auto-load";

export interface IncidentWorkflowParams {
  incidentId: string;
}

export const db = Cloudflare.D1.Database("database", {
  migrations: "../../packages/db/src/migrations",
});

export const dedupKv = Cloudflare.KV.Namespace("dedup");

export const incidentWorkflow = Cloudflare.Workflow<IncidentWorkflowParams>("IncidentWorkflow", {
  className: "IncidentWorkflow",
});

export const email = Cloudflare.Email.SendEmail("EMAIL", {
  destinationAddress: "abdelilah4dev@gmail.com",
  allowedSenderAddresses: ["contact@ar7al.dev"],
});

export const artifacts = Cloudflare.Artifacts.Namespace("repos", {
  namespace: "juryrigg-repos",
});

export const server = Cloudflare.Worker("server", {
  main: "../../apps/server/src/index.ts",
  domain: "juryrigg-api.ar7al.dev",
  compatibility: {
    flags: ["nodejs_compat"],
  },
  env: {
    DB: db,
    DEDUP_KV: dedupKv,
    INCIDENT_WORKFLOW: incidentWorkflow,
    EMAIL: email,
    AI: Cloudflare.Workers.AI(),
    ARTIFACTS: artifacts,
    CORS_ORIGIN: Config.String("CORS_ORIGIN"),
    BETTER_AUTH_SECRET: Config.Redacted("BETTER_AUTH_SECRET"),
    BETTER_AUTH_URL: Cloudflare.Worker.URL,
    GITHUB_WEBHOOK_SECRET: Config.Redacted("GITHUB_WEBHOOK_SECRET").pipe(
      Config.withDefault(Redacted.make("")),
    ),
    GITHUB_TOKEN: Config.Redacted("GITHUB_TOKEN").pipe(Config.withDefault(Redacted.make(""))),
    CF_LOGPUSH_SECRET: Config.Redacted("CF_LOGPUSH_SECRET").pipe(
      Config.withDefault(Redacted.make("")),
    ),
    APPROVAL_TOKEN_SECRET: Config.Redacted("APPROVAL_TOKEN_SECRET").pipe(
      Config.withDefault(Redacted.make("")),
    ),
    APPROVAL_FROM_EMAIL: Config.String("APPROVAL_FROM_EMAIL").pipe(
      Config.withDefault("contact@ar7al.dev"),
    ),
    APPROVAL_TO_EMAIL: Config.String("APPROVAL_TO_EMAIL").pipe(
      Config.withDefault("abdelilah4dev@gmail.com"),
    ),
  },
  dev: {
    port: 3000,
  },
});

export type ServerEnv = Cloudflare.InferEnv<typeof server>;

export default Alchemy.Stack(
  "Juryrigg",
  {
    providers: Cloudflare.providers(),
    state: Cloudflare.state(),
  },
  Effect.gen(function* () {
    const serverWorker = yield* server;
    const webWorker = yield* Cloudflare.Website.Vite("web", {
      rootDir: "../../apps/web",
      domain: "juryrigg.ar7al.dev",
      compatibility: {
        flags: ["nodejs_compat", "global_fetch_strictly_public"],
      },
      env: {
        VITE_SERVER_URL: serverWorker.url.as<string>(),
      },
      dev: {
        port: 3001,
      },
    });

    return {
      web: webWorker.url,
      server: serverWorker.url,
    };
  }),
);
