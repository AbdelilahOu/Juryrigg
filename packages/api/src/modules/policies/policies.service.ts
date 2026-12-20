import type { Database } from "@Juryrigg/db";
import { userPolicies } from "@Juryrigg/db/schema/user-policies";
import { ORPCError } from "@orpc/server";
import { eq } from "drizzle-orm";

import {
  DEFAULT_USER_POLICY,
  type UpdateUserPolicyInput,
  type UserPolicyOutput,
} from "./policies.schemas";

export async function getUserPolicy(db: Database, userId: string): Promise<UserPolicyOutput> {
  const [existing] = await db
    .select()
    .from(userPolicies)
    .where(eq(userPolicies.userId, userId))
    .limit(1);

  if (existing) {
    return existing;
  }

  return {
    userId,
    approvalEmail: DEFAULT_USER_POLICY.approvalEmail,
    emailNotificationsEnabled: DEFAULT_USER_POLICY.emailNotificationsEnabled,
    patchableThreshold: DEFAULT_USER_POLICY.patchableThreshold,
    maxFilesPerIncident: DEFAULT_USER_POLICY.maxFilesPerIncident,
    createdAt: null,
    updatedAt: null,
  };
}

export async function upsertUserPolicy(
  db: Database,
  userId: string,
  input: UpdateUserPolicyInput,
): Promise<UserPolicyOutput> {
  const [existing] = await db
    .select()
    .from(userPolicies)
    .where(eq(userPolicies.userId, userId))
    .limit(1);

  const now = new Date();
  const nextApprovalEmail =
    input.approvalEmail !== undefined
      ? input.approvalEmail
      : (existing?.approvalEmail ?? DEFAULT_USER_POLICY.approvalEmail);
  const nextEmailNotificationsEnabled =
    input.emailNotificationsEnabled ??
    existing?.emailNotificationsEnabled ??
    DEFAULT_USER_POLICY.emailNotificationsEnabled;
  const nextPatchableThreshold =
    input.patchableThreshold ??
    existing?.patchableThreshold ??
    DEFAULT_USER_POLICY.patchableThreshold;
  const nextMaxFilesPerIncident =
    input.maxFilesPerIncident ??
    existing?.maxFilesPerIncident ??
    DEFAULT_USER_POLICY.maxFilesPerIncident;

  const [saved] = await db
    .insert(userPolicies)
    .values({
      userId,
      approvalEmail: nextApprovalEmail,
      emailNotificationsEnabled: nextEmailNotificationsEnabled,
      patchableThreshold: nextPatchableThreshold,
      maxFilesPerIncident: nextMaxFilesPerIncident,
      createdAt: now,
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: userPolicies.userId,
      set: {
        approvalEmail: nextApprovalEmail,
        emailNotificationsEnabled: nextEmailNotificationsEnabled,
        patchableThreshold: nextPatchableThreshold,
        maxFilesPerIncident: nextMaxFilesPerIncident,
        updatedAt: now,
      },
    })
    .returning();

  if (!saved) {
    throw new ORPCError("INTERNAL_SERVER_ERROR", {
      message: "Failed to save user policy",
    });
  }

  return saved;
}
