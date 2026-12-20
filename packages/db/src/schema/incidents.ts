import { sql } from "drizzle-orm";
import { index, integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

import { user } from "./auth";
import { serviceMappings } from "./service-mappings";

export const incidentSources = ["cloudflare_logpush", "github_webhook"] as const;
export type IncidentSource = (typeof incidentSources)[number];

export const incidentStatuses = [
  "open",
  "diagnosing",
  "awaiting_approval",
  "approved",
  "rejected",
  "patched",
  "dismissed",
] as const;
export type IncidentStatus = (typeof incidentStatuses)[number];

export const incidents = sqliteTable(
  "incidents",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    serviceMappingId: text("service_mapping_id").references(() => serviceMappings.id, {
      onDelete: "set null",
    }),
    source: text("source", { enum: incidentSources }).notNull(),
    fingerprint: text("fingerprint").notNull(),
    status: text("status", { enum: incidentStatuses }).default("open").notNull(),
    title: text("title").notNull(),
    errorMessage: text("error_message").notNull(),
    stackTrace: text("stack_trace"),
    serviceName: text("service_name"),
    githubOwner: text("github_owner"),
    githubRepo: text("github_repo"),
    commitSha: text("commit_sha"),
    prNumber: integer("pr_number"),
    workflowInstanceId: text("workflow_instance_id"),
    patchBranch: text("patch_branch"),
    patchCommitSha: text("patch_commit_sha"),
    patchPrUrl: text("patch_pr_url"),
    occurrenceCount: integer("occurrence_count").default(1).notNull(),
    firstSeenAt: integer("first_seen_at", { mode: "timestamp_ms" })
      .default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
      .notNull(),
    lastSeenAt: integer("last_seen_at", { mode: "timestamp_ms" })
      .default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
      .notNull(),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
      .notNull(),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" })
      .default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
      .$onUpdate(() => /* @__PURE__ */ new Date())
      .notNull(),
  },
  (table) => [
    index("incidents_fingerprint_status_idx").on(table.fingerprint, table.status),
    index("incidents_userId_idx").on(table.userId),
    index("incidents_lastSeenAt_idx").on(table.lastSeenAt),
  ],
);

export type Incident = typeof incidents.$inferSelect;
export type NewIncident = typeof incidents.$inferInsert;
