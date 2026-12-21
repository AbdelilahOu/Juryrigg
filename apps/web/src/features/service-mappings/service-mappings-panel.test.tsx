import { cleanup, fireEvent, render, screen, waitFor } from "@solidjs/testing-library";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { ServiceMappingsPanel, type ServiceMappingItem } from "./service-mappings-panel";

const sampleMappings: ServiceMappingItem[] = [
  {
    id: "test-mapping-1",
    serviceName: "api-worker",
    githubOwner: "acme-org",
    githubRepo: "api-service",
    defaultBranch: "main",
    enabled: true,
  },
  {
    id: "test-mapping-2",
    serviceName: "docs-pages",
    githubOwner: "acme-org",
    githubRepo: "docs-site",
    defaultBranch: "production",
    enabled: false,
  },
];

describe("ServiceMappingsPanel", () => {
  afterEach(() => {
    cleanup();
  });

  it("renders an empty state when no mappings exist", () => {
    const { getByText } = render(() => (
      <ServiceMappingsPanel
        mappings={[]}
        onCreate={vi.fn()}
        onToggleEnabled={vi.fn()}
        onDelete={vi.fn()}
      />
    ));

    expect(getByText("No service mappings yet")).toBeTruthy();
  });

  it("lists existing mappings with repo and branch details", () => {
    const { getByText } = render(() => (
      <ServiceMappingsPanel
        mappings={sampleMappings}
        onCreate={vi.fn()}
        onToggleEnabled={vi.fn()}
        onDelete={vi.fn()}
      />
    ));

    expect(getByText("api-worker")).toBeTruthy();
    expect(getByText("acme-org/api-service")).toBeTruthy();
    expect(getByText("main")).toBeTruthy();
    expect(getByText("Enabled")).toBeTruthy();

    expect(getByText("docs-pages")).toBeTruthy();
    expect(getByText("acme-org/docs-site")).toBeTruthy();
    expect(getByText("production")).toBeTruthy();
    expect(getByText("Disabled")).toBeTruthy();
  });

  it("validates required fields and submits a new mapping", async () => {
    const onCreate = vi.fn(async () => {});
    const { getByLabelText, getByRole } = render(() => (
      <ServiceMappingsPanel
        mappings={[]}
        onCreate={onCreate}
        onToggleEnabled={vi.fn()}
        onDelete={vi.fn()}
      />
    ));

    const submitButton = getByRole("button", { name: "Add Mapping" });

    // Empty submission triggers validation error
    await fireEvent.click(submitButton);
    expect(onCreate).not.toHaveBeenCalled();
    expect(getByRole("alert").textContent).toContain("Service name is required");

    const serviceInput = getByLabelText("Service Name") as HTMLInputElement;
    const ownerInput = getByLabelText("GitHub Owner") as HTMLInputElement;
    const repoInput = getByLabelText("GitHub Repo") as HTMLInputElement;
    const branchInput = getByLabelText("Default Branch") as HTMLInputElement;

    await fireEvent.input(serviceInput, { target: { value: "  billing-worker  " } });
    await fireEvent.input(ownerInput, { target: { value: "acme-org" } });
    await fireEvent.input(repoInput, { target: { value: "billing-api" } });
    await fireEvent.input(branchInput, { target: { value: "release" } });

    await fireEvent.click(submitButton);

    await waitFor(() => {
      expect(onCreate).toHaveBeenCalledWith({
        serviceName: "billing-worker",
        githubOwner: "acme-org",
        githubRepo: "billing-api",
        defaultBranch: "release",
      });
    });

    // Form resets after successful creation
    await waitFor(() => {
      expect(serviceInput.value).toBe("");
      expect(ownerInput.value).toBe("");
      expect(repoInput.value).toBe("");
      expect(branchInput.value).toBe("main");
    });
  });

  it("toggles enabled state for a mapping", async () => {
    const onToggleEnabled = vi.fn(async () => {});
    const { getByRole } = render(() => (
      <ServiceMappingsPanel
        mappings={sampleMappings}
        onCreate={vi.fn()}
        onToggleEnabled={onToggleEnabled}
        onDelete={vi.fn()}
      />
    ));

    const apiToggle = getByRole("switch", { name: "Toggle api-worker" });
    expect(apiToggle.getAttribute("aria-checked")).toBe("true");
    await fireEvent.click(apiToggle);

    await waitFor(() => {
      expect(onToggleEnabled).toHaveBeenCalledWith("test-mapping-1", false);
    });

    const docsToggle = getByRole("switch", { name: "Toggle docs-pages" });
    expect(docsToggle.getAttribute("aria-checked")).toBe("false");
    await fireEvent.click(docsToggle);

    await waitFor(() => {
      expect(onToggleEnabled).toHaveBeenCalledWith("test-mapping-2", true);
    });
  });

  it("confirms deletion in an alert dialog before deleting a mapping", async () => {
    const onDelete = vi.fn(async () => {});
    const { getByRole } = render(() => (
      <ServiceMappingsPanel
        mappings={sampleMappings}
        onCreate={vi.fn()}
        onToggleEnabled={vi.fn()}
        onDelete={onDelete}
      />
    ));

    const deleteButton = getByRole("button", { name: "Delete api-worker" });
    await fireEvent.click(deleteButton);

    // Canceling leaves the mapping intact
    await fireEvent.click(await screen.findByRole("button", { name: "Cancel" }));
    expect(onDelete).not.toHaveBeenCalled();
    await waitFor(() => {
      expect(screen.queryByRole("button", { name: "Confirm Delete" })).toBeNull();
    });

    // Confirming invokes onDelete
    await fireEvent.click(deleteButton);
    await fireEvent.click(await screen.findByRole("button", { name: "Confirm Delete" }));

    await waitFor(() => {
      expect(onDelete).toHaveBeenCalledWith("test-mapping-1");
    });
  });
});
