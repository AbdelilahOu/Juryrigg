import type { JSX } from "@solidjs/web";
import { createEffect, createSignal, Show } from "solid-js";
import { z } from "zod";

import { Button, Card, Field, FieldDescription, FieldLabel, Input } from "~/components/ui";

export interface PoliciesFormValues {
  approvalEmail: string;
  emailNotificationsEnabled: boolean;
  patchableThreshold: number;
  maxFilesPerIncident: number;
}

export interface PoliciesFormProps {
  initialValues: PoliciesFormValues;
  isSaving?: boolean;
  onSubmit: (values: PoliciesFormValues) => Promise<void> | void;
}

const policiesSchema = z
  .object({
    approvalEmail: z.string().trim(),
    emailNotificationsEnabled: z.boolean(),
    patchableThreshold: z
      .number({ message: "Patchable threshold must be a number" })
      .min(0.1, "Patchable threshold must be between 0.1 and 0.95")
      .max(0.95, "Patchable threshold must be between 0.1 and 0.95"),
    maxFilesPerIncident: z
      .number({ message: "Max files per incident must be a number" })
      .int("Max files per incident must be a whole number")
      .min(1, "Max files per incident must be between 1 and 20")
      .max(20, "Max files per incident must be between 1 and 20"),
  })
  .superRefine((data, ctx) => {
    if (data.emailNotificationsEnabled && data.approvalEmail.length === 0) {
      ctx.addIssue({
        code: "custom",
        path: ["approvalEmail"],
        message: "Approval email is required when email notifications are enabled",
      });
      return;
    }

    if (data.approvalEmail.length > 0) {
      const emailCheck = z
        .email("Enter a valid approval email address")
        .safeParse(data.approvalEmail);
      if (!emailCheck.success) {
        ctx.addIssue({
          code: "custom",
          path: ["approvalEmail"],
          message: emailCheck.error.issues[0]?.message ?? "Enter a valid approval email address",
        });
      }
    }
  });

export function PoliciesForm(props: PoliciesFormProps): JSX.Element {
  const [approvalEmail, setApprovalEmail] = createSignal(props.initialValues.approvalEmail);
  const [emailNotificationsEnabled, setEmailNotificationsEnabled] = createSignal(
    props.initialValues.emailNotificationsEnabled,
  );
  const [patchableThreshold, setPatchableThreshold] = createSignal(
    String(props.initialValues.patchableThreshold),
  );
  const [maxFilesPerIncident, setMaxFilesPerIncident] = createSignal(
    String(props.initialValues.maxFilesPerIncident),
  );

  const [validationError, setValidationError] = createSignal<string | null>(null);
  const [saveSuccess, setSaveSuccess] = createSignal<string | null>(null);
  const [isSubmitting, setIsSubmitting] = createSignal(false);

  createEffect(
    () =>
      [
        props.initialValues.approvalEmail,
        props.initialValues.emailNotificationsEnabled,
        props.initialValues.patchableThreshold,
        props.initialValues.maxFilesPerIncident,
      ] as const,
    ([email, enabled, threshold, maxFiles]) => {
      setApprovalEmail(email);
      setEmailNotificationsEnabled(enabled);
      setPatchableThreshold(String(threshold));
      setMaxFilesPerIncident(String(maxFiles));
    },
  );

  const clearFeedback = () => {
    setValidationError(null);
    setSaveSuccess(null);
  };

  const numericThreshold = () => {
    const parsed = Number(patchableThreshold());
    if (!Number.isFinite(parsed)) {
      return 0.5;
    }
    return Math.min(0.95, Math.max(0.1, parsed));
  };

  const isBusy = () => Boolean(props.isSaving) || isSubmitting();

  const handleSubmit = async (event: SubmitEvent & { currentTarget: HTMLFormElement }) => {
    event.preventDefault();
    clearFeedback();

    const parsedThreshold = Number(patchableThreshold());
    const parsedMaxFiles = Number(maxFilesPerIncident());

    const result = policiesSchema.safeParse({
      approvalEmail: approvalEmail(),
      emailNotificationsEnabled: emailNotificationsEnabled(),
      patchableThreshold: parsedThreshold,
      maxFilesPerIncident: parsedMaxFiles,
    });

    if (!result.success) {
      setValidationError(result.error.issues[0]?.message ?? "Please review your policy settings.");
      return;
    }

    setIsSubmitting(true);
    try {
      await props.onSubmit(result.data);
      setSaveSuccess("Policies saved.");
    } catch (error) {
      setValidationError(error instanceof Error ? error.message : "Failed to save policies.");
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <form onSubmit={handleSubmit} novalidate class="space-y-6">
      <Card
        title="Approval Notifications"
        description="Configure where Juryrigg sends human-in-the-loop diagnosis and patch approval requests."
      >
        <div class="space-y-4">
          <div class="flex items-start justify-between gap-4 rounded-lg border border-neutral-800 bg-neutral-950/60 p-4">
            <div class="space-y-0.5">
              <label
                for="email-notifications-enabled"
                class="block text-sm font-medium text-neutral-100"
              >
                Enable Email Notifications
              </label>
              <p class="text-xs text-neutral-400">
                Send an email with proposed diffs and Approve / Reject links for each incident.
              </p>
            </div>
            <input
              id="email-notifications-enabled"
              name="emailNotificationsEnabled"
              type="checkbox"
              checked={emailNotificationsEnabled()}
              onChange={(event) => {
                clearFeedback();
                setEmailNotificationsEnabled(event.currentTarget.checked);
              }}
              class="mt-0.5 h-4 w-4 rounded border-neutral-600 bg-neutral-900 text-indigo-500 focus:ring-indigo-500"
            />
          </div>

          <Field name="approvalEmail">
            <FieldLabel>Approval Email</FieldLabel>
            <Input
              id="approval-email"
              type="email"
              placeholder="oncall@example.test"
              value={approvalEmail()}
              onValueChange={(next) => {
                clearFeedback();
                setApprovalEmail(next);
              }}
            />
            <FieldDescription>
              Every repository mutation still requires explicit human approval.
            </FieldDescription>
          </Field>
        </div>
      </Card>

      <Card
        title="Diagnosis & Artifacts Guardrails"
        description="Tune Clef 2 triage confidence and cap how many repository files Juryrigg reads per incident."
      >
        <div class="space-y-5">
          <Field name="patchableThreshold" class="space-y-2">
            <div class="flex items-center justify-between gap-2">
              <FieldLabel>Clef 2 Patchable Threshold</FieldLabel>
              <span class="rounded border border-neutral-800 bg-neutral-950 px-2 py-0.5 font-mono text-xs text-indigo-300">
                {numericThreshold().toFixed(2)}
              </span>
            </div>
            <div class="grid gap-3 sm:grid-cols-[1fr_7rem] sm:items-center">
              <input
                aria-label="Clef 2 Patchable Threshold Slider"
                type="range"
                min="0.1"
                max="0.95"
                step="0.05"
                value={numericThreshold()}
                onInput={(event) => {
                  clearFeedback();
                  setPatchableThreshold(event.currentTarget.value);
                }}
                class="w-full accent-indigo-500"
              />
              <Input
                id="patchable-threshold"
                type="number"
                min="0.1"
                max="0.95"
                step="0.05"
                value={patchableThreshold()}
                onValueChange={(next) => {
                  clearFeedback();
                  setPatchableThreshold(next);
                }}
                class="py-1.5 font-mono"
              />
            </div>
            <FieldDescription>
              Minimum Clef 2 confidence (0.10–0.95) required before proceeding to patch generation.
            </FieldDescription>
          </Field>

          <Field name="maxFilesPerIncident">
            <FieldLabel>Max Files Per Incident</FieldLabel>
            <Input
              id="max-files-per-incident"
              type="number"
              min="1"
              max="20"
              step="1"
              value={maxFilesPerIncident()}
              onValueChange={(next) => {
                clearFeedback();
                setMaxFilesPerIncident(next);
              }}
              class="max-w-36 font-mono"
            />
            <FieldDescription>
              Upper limit (1–20) on Cloudflare Artifacts file reads during diagnosis.
            </FieldDescription>
          </Field>
        </div>
      </Card>

      <Show when={validationError()}>
        {(message) => (
          <p
            role="alert"
            class="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-sm text-rose-300"
          >
            {message()}
          </p>
        )}
      </Show>

      <Show when={saveSuccess()}>
        {(message) => (
          <p
            role="status"
            class="rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-sm text-emerald-300"
          >
            {message()}
          </p>
        )}
      </Show>

      <div class="flex justify-end">
        <Button type="submit" variant="primary" disabled={isBusy()}>
          {isBusy() ? "Saving..." : "Save Policies"}
        </Button>
      </div>
    </form>
  );
}
