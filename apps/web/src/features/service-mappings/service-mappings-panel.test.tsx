import { cleanup, fireEvent, render, screen, waitFor } from "@solidjs/testing-library";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import {
  ServiceMappingsPanel,
  type GitHubRepositoryItem,
  type ServiceMappingItem,
} from "./service-mappings-panel";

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

const sampleGitHubRepos: GitHubRepositoryItem[] = [
  {
    id: 1001,
    name: "api-service",
    fullName: "acme-org/api-service",
    owner: "acme-org",
    defaultBranch: "main",
    private: true,
    description: "Core API Cloudflare Worker",
    htmlUrl: "https://github.com/acme-org/api-service",
    language: "TypeScript",
    pushedAt: "2026-12-21T10:00:00Z",
  },
  {
    id: 1002,
    name: "billing-app",
    fullName: "acme-org/billing-app",
    owner: "acme-org",
    defaultBranch: "release",
    private: false,
    description: "Billing dashboard and webhooks",
    htmlUrl: "https://github.com/acme-org/billing-app",
    language: "TypeScript",
    pushedAt: "2026-12-20T12:00:00Z",
  },
];

describe("ServiceMappingsPanel", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("searches GitHub repositories and connects a selected repository in one click", async () => {
    const onCreate = vi.fn(async () => {});
    const { getAllByText, getByLabelText, getByRole, getByText, queryByText } = render(() => (
      <ServiceMappingsPanel
        mappings={[sampleMappings[0]!]}
        githubRepos={sampleGitHubRepos}
        isGitHubConfigured={true}
        onCreate={onCreate}
        onToggleEnabled={vi.fn()}
        onDelete={vi.fn()}
      />
    ));

    // Already-connected repo shows Connected badge; unconnected repo shows Connect button
    expect(getAllByText("acme-org/api-service")).toHaveLength(2);
    expect(getByText("Connected")).toBeTruthy();
    expect(getByText("acme-org/billing-app")).toBeTruthy();

    // Filter repos by typing in the search bar
    const searchInput = getByLabelText("Search GitHub repositories") as HTMLInputElement;
    await fireEvent.input(searchInput, { target: { value: "billing" } });

    await waitFor(() => {
      expect(queryByText("Core API Cloudflare Worker")).toBeNull();
      expect(getByText("acme-org/billing-app")).toBeTruthy();
    });

    // Clicking Connect links the repository directly without filling out manual fields
    const connectBtn = getByRole("button", { name: "Connect acme-org/billing-app" });
    await fireEvent.click(connectBtn);

    await waitFor(() => {
      expect(onCreate).toHaveBeenCalledWith({
        serviceName: "acme-org/billing-app",
        githubOwner: "acme-org",
        githubRepo: "billing-app",
        defaultBranch: "release",
      });
    });
  });

  it("shows a helpful setup callout when GITHUB_TOKEN is unconfigured and allows switching to manual mode", async () => {
    const { getByRole, getByText, getByLabelText } = render(() => (
      <ServiceMappingsPanel
        mappings={[]}
        githubRepos={[]}
        isGitHubConfigured={false}
        onCreate={vi.fn()}
        onToggleEnabled={vi.fn()}
        onDelete={vi.fn()}
      />
    ));

    expect(getByText("GitHub token (GITHUB_TOKEN) is not configured")).toBeTruthy();
    expect(getByRole("link", { name: "Self-Hosting Docs" }).getAttribute("href")).toBe(
      "/docs#self-hosting",
    );

    await fireEvent.click(getByRole("button", { name: "Switch to Manual / Worker" }));

    await waitFor(() => {
      expect((getByLabelText("Service Name") as HTMLInputElement).placeholder).toBe(
        "AbdelilahOu/Ar7al.dev",
      );
      expect((getByLabelText("GitHub Owner") as HTMLInputElement).placeholder).toBe("AbdelilahOu");
      expect((getByLabelText("GitHub Repo") as HTMLInputElement).placeholder).toBe("Ar7al.dev");
      expect((getByLabelText("Default Branch") as HTMLInputElement).placeholder).toBe("main");
    });
  });

  it("shows GitHub API error state and supports retrying repository fetch", async () => {
    const onRefresh = vi.fn(async () => {});
    const { getByRole } = render(() => (
      <ServiceMappingsPanel
        mappings={[]}
        githubRepos={[]}
        isGitHubConfigured={true}
        githubReposError="GitHub API returned 401: Bad credentials"
        onRefreshGitHubRepos={onRefresh}
        onCreate={vi.fn()}
        onToggleEnabled={vi.fn()}
        onDelete={vi.fn()}
      />
    ));

    expect(getByRole("alert").textContent).toContain("Bad credentials");
    await fireEvent.click(getByRole("button", { name: "Retry" }));
    expect(onRefresh).toHaveBeenCalledTimes(1);
  });

  it("renders onboarding explainer and an empty state when no projects exist", () => {
    const { getByText } = render(() => (
      <ServiceMappingsPanel
        mappings={[]}
        githubRepos={sampleGitHubRepos}
        isGitHubConfigured={true}
        onCreate={vi.fn()}
        onToggleEnabled={vi.fn()}
        onDelete={vi.fn()}
      />
    ));

    expect(getByText("Why link your projects?")).toBeTruthy();
    expect(getByText("Connected Projects")).toBeTruthy();
    expect(getByText("No connected projects yet")).toBeTruthy();
  });

  it("renders copyable GitHub and Cloudflare webhook endpoints", async () => {
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText },
      configurable: true,
    });

    const { getByRole, getByText } = render(() => (
      <ServiceMappingsPanel
        mappings={[]}
        onCreate={vi.fn()}
        onToggleEnabled={vi.fn()}
        onDelete={vi.fn()}
      />
    ));

    const githubUrlNode = getByText(/\/webhooks\/github$/);
    const cloudflareUrlNode = getByText(/\/webhooks\/cloudflare$/);
    expect(githubUrlNode.textContent).toMatch(/^https?:\/\/.+\/webhooks\/github$/);
    expect(cloudflareUrlNode.textContent).toMatch(/^https?:\/\/.+\/webhooks\/cloudflare$/);

    const copyGithubBtn = getByRole("button", { name: "Copy GitHub Webhook URL" });
    await fireEvent.click(copyGithubBtn);

    await waitFor(() => {
      expect(writeText).toHaveBeenCalledWith(githubUrlNode.textContent);
      expect(copyGithubBtn.textContent).toContain("Copied");
    });

    const copyCloudflareBtn = getByRole("button", { name: "Copy Cloudflare Webhook URL" });
    await fireEvent.click(copyCloudflareBtn);

    await waitFor(() => {
      expect(writeText).toHaveBeenCalledWith(cloudflareUrlNode.textContent);
    });
  });

  it("lists existing connected projects with repo and branch details", () => {
    const { getByText } = render(() => (
      <ServiceMappingsPanel
        mappings={sampleMappings}
        onCreate={vi.fn()}
        onToggleEnabled={vi.fn()}
        onDelete={vi.fn()}
      />
    ));

    expect(getByText("2 projects")).toBeTruthy();
    expect(getByText("api-worker")).toBeTruthy();
    expect(getByText("acme-org/api-service")).toBeTruthy();
    expect(getByText("main")).toBeTruthy();
    expect(getByText("Enabled")).toBeTruthy();

    expect(getByText("docs-pages")).toBeTruthy();
    expect(getByText("acme-org/docs-site")).toBeTruthy();
    expect(getByText("production")).toBeTruthy();
    expect(getByText("Disabled")).toBeTruthy();
  });

  it("validates required fields and submits a new project connection in Manual / Worker mode", async () => {
    const onCreate = vi.fn(async () => {});
    const { getByLabelText, getByRole } = render(() => (
      <ServiceMappingsPanel
        mappings={[]}
        onCreate={onCreate}
        onToggleEnabled={vi.fn()}
        onDelete={vi.fn()}
      />
    ));

    await fireEvent.click(getByRole("tab", { name: "Manual / Worker" }));

    const submitButton = await screen.findByRole("button", { name: "Connect Project" });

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

  it("toggles enabled state for a connected project", async () => {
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

  it("confirms deletion in an alert dialog before disconnecting a project", async () => {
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

    // Canceling leaves the project intact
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
