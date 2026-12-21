import { cleanup, fireEvent, render, waitFor } from "@solidjs/testing-library";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { PoliciesForm, type PoliciesFormValues } from "./policies-form";

const defaultValues: PoliciesFormValues = {
  approvalEmail: "oncall@example.test",
  emailNotificationsEnabled: true,
  patchableThreshold: 0.7,
  maxFilesPerIncident: 8,
};

describe("PoliciesForm", () => {
  afterEach(() => {
    cleanup();
  });

  it("renders initial policy values with plain-English guardrails and live estimates", async () => {
    const { getByLabelText, getByText } = render(() => (
      <PoliciesForm initialValues={defaultValues} onSubmit={vi.fn()} />
    ));

    const emailInput = getByLabelText("Approval Email") as HTMLInputElement;
    const notificationsCheckbox = getByLabelText("Enable Email Notifications") as HTMLInputElement;
    const thresholdInput = getByLabelText("Clef 2 Patchable Threshold") as HTMLInputElement;
    const maxFilesInput = getByLabelText("Max Files Per Incident") as HTMLInputElement;

    expect(emailInput.value).toBe("oncall@example.test");
    expect(notificationsCheckbox.checked).toBe(true);
    expect(thresholdInput.value).toBe("0.7");
    expect(maxFilesInput.value).toBe("8");

    expect(getByText("Balanced")).toBeTruthy();
    expect(getByText("Up to ~0.08 Artifacts ops / incident")).toBeTruthy();
    expect(getByText(/never merges PRs automatically/i)).toBeTruthy();

    await fireEvent.input(thresholdInput, { target: { value: "0.9" } });
    await fireEvent.input(maxFilesInput, { target: { value: "12" } });

    expect(getByText("Strict")).toBeTruthy();
    expect(getByText("Up to ~0.12 Artifacts ops / incident")).toBeTruthy();
  });

  it("edits fields, submits updated values, and shows save feedback", async () => {
    const onSubmit = vi.fn(async () => {});
    const { getByLabelText, getByRole } = render(() => (
      <PoliciesForm initialValues={defaultValues} onSubmit={onSubmit} />
    ));

    const emailInput = getByLabelText("Approval Email") as HTMLInputElement;
    const notificationsCheckbox = getByLabelText("Enable Email Notifications") as HTMLInputElement;
    const thresholdInput = getByLabelText("Clef 2 Patchable Threshold") as HTMLInputElement;
    const maxFilesInput = getByLabelText("Max Files Per Incident") as HTMLInputElement;

    await fireEvent.input(emailInput, { target: { value: "alerts@example.test" } });
    await fireEvent.click(notificationsCheckbox);
    await fireEvent.input(thresholdInput, { target: { value: "0.85" } });
    await fireEvent.input(maxFilesInput, { target: { value: "12" } });

    await fireEvent.click(getByRole("button", { name: "Save Policies" }));

    await waitFor(() => {
      expect(onSubmit).toHaveBeenCalledWith({
        approvalEmail: "alerts@example.test",
        emailNotificationsEnabled: false,
        patchableThreshold: 0.85,
        maxFilesPerIncident: 12,
      });
    });

    expect(getByRole("status").textContent).toContain("Policies saved.");
  });

  it("validates email, patchable threshold, and max files bounds", async () => {
    const onSubmit = vi.fn(async () => {});
    const { getByLabelText, getByRole } = render(() => (
      <PoliciesForm initialValues={defaultValues} onSubmit={onSubmit} />
    ));

    const emailInput = getByLabelText("Approval Email") as HTMLInputElement;
    const thresholdInput = getByLabelText("Clef 2 Patchable Threshold") as HTMLInputElement;
    const maxFilesInput = getByLabelText("Max Files Per Incident") as HTMLInputElement;
    const saveButton = getByRole("button", { name: "Save Policies" });

    // Invalid email
    await fireEvent.input(emailInput, { target: { value: "not-an-email" } });
    await fireEvent.click(saveButton);
    expect(onSubmit).not.toHaveBeenCalled();
    expect(getByRole("alert").textContent).toContain("valid approval email");

    // Fix email, break threshold (> 0.95)
    await fireEvent.input(emailInput, { target: { value: "oncall@example.test" } });
    await fireEvent.input(thresholdInput, { target: { value: "0.99" } });
    await fireEvent.click(saveButton);
    expect(onSubmit).not.toHaveBeenCalled();
    expect(getByRole("alert").textContent).toContain("between 0.1 and 0.95");

    // Fix threshold, break maxFiles (> 20)
    await fireEvent.input(thresholdInput, { target: { value: "0.7" } });
    await fireEvent.input(maxFilesInput, { target: { value: "25" } });
    await fireEvent.click(saveButton);
    expect(onSubmit).not.toHaveBeenCalled();
    expect(getByRole("alert").textContent).toContain("between 1 and 20");
  });

  it("displays an error alert if saving fails", async () => {
    const onSubmit = vi.fn(async () => {
      throw new Error("Unable to persist policies");
    });
    const { getByRole } = render(() => (
      <PoliciesForm initialValues={defaultValues} onSubmit={onSubmit} />
    ));

    await fireEvent.click(getByRole("button", { name: "Save Policies" }));

    await waitFor(() => {
      expect(getByRole("alert").textContent).toContain("Unable to persist policies");
    });
  });
});
