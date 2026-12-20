import type { JSX } from "@solidjs/web";
import { createEffect, createSignal, Show } from "solid-js";
import { z } from "zod";

import { Card } from "~/components/ui";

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

          <div class="space-y-1.5">
            <label for="approval-email" class="block text-sm font-medium text-neutral-200">
              Approval Email
            </label>
            <input
              id="approval-email"
              name="approvalEmail"
              type="email"
              placeholder="oncall@example.test"
              value={approvalEmail()}
              onInput={(event) => {
                clearFeedback();
                setApprovalEmail(event.currentTarget.value);
              }}
              class="w-full rounded-lg border border-neutral-700 bg-neutral-950 px-3 py-2 text-sm text-neutral-100 placeholder:text-neutral-500 focus:border-indigo-500 focus:outline-none focus:ring-1 focus:ring-indigo-500"
            />
            <p class="text-xs text-neutral-400">
              Every repository mutation still requires explicit human approval.
            </p>
          </div>
        </div>
      </Card>

      <Card
        title="Diagnosis & Artifacts Guardrails"
        description="Tune Clef 2 triage confidence and cap how many repository files Juryrigg reads per incident."
      >
        <div class="space-y-5">
          <div class="space-y-2">
            <div class="flex items-center justify-between gap-2">
              <label for="patchable-threshold" class="text-sm font-medium text-neutral-200">
                Clef 2 Patchable Threshold
              </label>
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
              <input
                id="patchable-threshold"
                name="patchableThreshold"
                type="number"
                min="0.1"
                max="0.95"
                step="0.05"
                value={patchableThreshold()}
                onInput={(event) => {
                  clearFeedback();
                  setPatchableThreshold(event.currentTarget.value);
                }}
                class="w-full rounded-lg border border-neutral-700 bg-neutral-950 px-3 py-1.5 font-mono text-sm text-neutral-100 focus:border-indigo-500 focus:outline-none focus:ring-1 focus:ring-indigo-500"
              />
            </div>
            <p class="text-xs text-neutral-400">
              Minimum Clef 2 confidence (0.10–0.95) required before proceeding to patch generation.
            </p>
          </div>

          <div class="space-y-1.5">
            <label for="max-files-per-incident" class="block text-sm font-medium text-neutral-200">
              Max Files Per Incident
            </label>
            <input
              id="max-files-per-incident"
              name="maxFilesPerIncident"
              type="number"
              min="1"
              max="20"
              step="1"
              value={maxFilesPerIncident()}
              onInput={(event) => {
                clearFeedback();
                setMaxFilesPerIncident(event.currentTarget.value);
              }}
              class="w-full max-w-36 rounded-lg border border-neutral-700 bg-neutral-950 px-3 py-2 font-mono text-sm text-neutral-100 focus:border-indigo-500 focus:outline-none focus:ring-1 focus:ring-indigo-500"
            />
            <p class="text-xs text-neutral-400">
              Upper limit (1–20) on Cloudflare Artifacts file reads during diagnosis.
            </p>
          </div>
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
        <button
          type="submit"
          disabled={isBusy()}
          class="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-indigo-500 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-400 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {isBusy() ? "Saving..." : "Save Policies"}
        </button>
      </div>
    </form>
  );
}
