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

function getThresholdLabel(threshold: number): { text: string; badgeClass: string } {
  if (threshold < 0.4) {
    return {
      text: "Broad",
      badgeClass: "border-amber-500/40 bg-amber-500/10 text-amber-300",
    };
  }
  if (threshold <= 0.75) {
    return {
      text: "Balanced",
      badgeClass: "border-sky-500/40 bg-sky-500/10 text-sky-300",
    };
  }
  return {
    text: "Strict",
    badgeClass: "border-emerald-500/40 bg-emerald-500/10 text-emerald-300",
  };
}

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

  const estimatedMaxOps = () => {
    const parsed = Number(maxFilesPerIncident());
    const clamped = Number.isFinite(parsed) ? Math.min(20, Math.max(1, Math.round(parsed))) : 1;
    return (clamped * 0.01).toFixed(2);
  };

  const sensitivityMeta = () => getThresholdLabel(numericThreshold());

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
    <form onSubmit={handleSubmit} novalidate class="space-y-6 font-mono">
      <Card
        title="Approval Notifications"
        description="Juryrigg pauses its workflow after proposing a fix and waits for explicit human approval before pushing any branch or opening a PR."
      >
        <div class="space-y-4">
          <div class="flex items-start justify-between gap-4 rounded-none border border-zinc-800 bg-zinc-950 p-4">
            <div class="space-y-1">
              <label
                for="email-notifications-enabled"
                class="block text-[11px] font-semibold uppercase tracking-[0.08em] text-zinc-100"
              >
                Enable Email Notifications
              </label>
              <p class="text-xs leading-relaxed text-zinc-400">
                Email the root-cause diagnosis, unified diff, and one-time Approve / Reject links as
                soon as a fix is ready for review.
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
              class="mt-0.5 h-4 w-4 cursor-pointer rounded-none border border-zinc-700 bg-zinc-950 accent-zinc-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-zinc-300"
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
              Where Juryrigg sends human-in-the-loop patch approval emails. No branch is created or
              pushed until someone clicks Approve, and Juryrigg never merges PRs automatically.
            </FieldDescription>
          </Field>
        </div>
      </Card>

      <Card
        title="Diagnosis & Artifacts Guardrails"
        description="Control how selective Clef 2 is before inspecting your code, and cap read-only Cloudflare Artifacts usage per incident."
      >
        <div class="space-y-6">
          <Field name="patchableThreshold" class="space-y-2.5">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <FieldLabel>Clef 2 Patchable Threshold</FieldLabel>
              <div class="flex items-center gap-2">
                <span
                  class={`rounded-none border px-2 py-0.5 font-mono text-[11px] font-semibold uppercase tracking-[0.06em] ${sensitivityMeta().badgeClass}`}
                >
                  {sensitivityMeta().text}
                </span>
                <span class="rounded-none border border-zinc-800 bg-zinc-950 px-2 py-0.5 font-mono text-xs tabular-nums text-zinc-50">
                  {numericThreshold().toFixed(2)}
                </span>
              </div>
            </div>
            <div class="grid gap-3 sm:grid-cols-[1fr_7rem] sm:items-center">
              <div class="space-y-1">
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
                  class="w-full cursor-pointer accent-zinc-50"
                />
                <div class="flex items-center justify-between font-mono text-[10px] uppercase tracking-[0.06em] text-zinc-500">
                  <span>0.10 · Catch more</span>
                  <span>0.50 · Balanced</span>
                  <span>0.95 · Strict</span>
                </div>
              </div>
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
                class="py-1.5 font-mono tabular-nums"
              />
            </div>
            <FieldDescription>
              Clef 2 scores each incoming alert (0.10–0.95) to filter out transient network blips
              and infra noise before reading your repository. Lower values investigate more alerts;
              higher values only trigger diagnosis when Clef 2 is highly confident it is a fixable
              code bug.
            </FieldDescription>
          </Field>

          <Field name="maxFilesPerIncident">
            <FieldLabel>Max Files Per Incident</FieldLabel>
            <div class="flex flex-wrap items-center gap-3">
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
                class="max-w-36 font-mono tabular-nums"
              />
              <span class="rounded-none border border-sky-500/40 bg-sky-500/10 px-2.5 py-1 font-mono text-[11px] tabular-nums text-sky-300">
                Up to ~{estimatedMaxOps()} Artifacts ops / incident
              </span>
            </div>
            <FieldDescription>
              Caps how many source files (1–20) Juryrigg may read via read-only Cloudflare Artifacts
              (0.01 ops per file) during diagnosis. Keeps latency low and protects your free-tier
              quota while leaving enough context for multi-file bugs.
            </FieldDescription>
          </Field>
        </div>
      </Card>

      <Show when={validationError()}>
        {(message) => (
          <p
            role="alert"
            class="rounded-none border border-rose-500/40 bg-rose-500/10 px-3 py-2 font-mono text-xs text-rose-300"
          >
            {message()}
          </p>
        )}
      </Show>

      <Show when={saveSuccess()}>
        {(message) => (
          <p
            role="status"
            class="rounded-none border border-emerald-500/40 bg-emerald-500/10 px-3 py-2 font-mono text-xs text-emerald-300"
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
