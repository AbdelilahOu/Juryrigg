import { sql } from "drizzle-orm";
import { integer, real, sqliteTable, text } from "drizzle-orm/sqlite-core";

import { user } from "./auth";

export const userPolicies = sqliteTable("user_policies", {
  userId: text("user_id")
    .primaryKey()
    .references(() => user.id, { onDelete: "cascade" }),
  approvalEmail: text("approval_email"),
  emailNotificationsEnabled: integer("email_notifications_enabled", { mode: "boolean" })
    .default(true)
    .notNull(),
  patchableThreshold: real("patchable_threshold").default(0.5).notNull(),
  maxFilesPerIncident: integer("max_files_per_incident").default(8).notNull(),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
    .notNull(),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" })
    .default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
    .$onUpdate(() => /* @__PURE__ */ new Date())
    .notNull(),
});

export type UserPolicy = typeof userPolicies.$inferSelect;
export type NewUserPolicy = typeof userPolicies.$inferInsert;
