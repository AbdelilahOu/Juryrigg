import { cleanup, fireEvent, render, waitFor } from "@solidjs/testing-library";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { DocsPage } from "./docs-page";

describe("DocsPage", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("renders how-it-works pipeline, Cloudflare + GitHub token self-hosting guide, SVG diagrams, and env reference", () => {
    const { getAllByText, getByRole, getByText } = render(() => <DocsPage />);

    expect(
      getByRole("heading", { name: /How Juryrigg works & how to self-host it/i }),
    ).toBeTruthy();
    expect(
      getByRole("heading", { name: /Seven-stage edge pipeline from error to PR/i }),
    ).toBeTruthy();
    expect(
      getByRole("heading", { name: /Self-host Juryrigg on your Cloudflare account/i }),
    ).toBeTruthy();

    // Prerequisites call out Cloudflare account and GitHub token explicitly
    expect(getByText("1. Cloudflare Account")).toBeTruthy();
    expect(getByText("2. GitHub Token (GITHUB_TOKEN)")).toBeTruthy();

    // Code-generated SVG diagrams render
    expect(getByRole("img", { name: /Self-hosting topology/i })).toBeTruthy();
    expect(getByRole("img", { name: /Approval gate flow/i })).toBeTruthy();

    // Environment table includes key self-hosting secrets
    expect(getAllByText("CLOUDFLARE_ACCOUNT_ID").length).toBeGreaterThanOrEqual(1);
    expect(getAllByText("GITHUB_TOKEN").length).toBeGreaterThanOrEqual(1);
    expect(getAllByText("APPROVAL_TOKEN_SECRET").length).toBeGreaterThanOrEqual(1);
  });

  it("copies configuration snippets via CodeBlock copy buttons", async () => {
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText },
      configurable: true,
    });

    const { getByRole } = render(() => <DocsPage />);

    const copyEnvBtn = getByRole("button", { name: "Copy apps/server/.env" });
    await fireEvent.click(copyEnvBtn);

    await waitFor(() => {
      expect(writeText).toHaveBeenCalledWith(expect.stringContaining("GITHUB_TOKEN="));
      expect(copyEnvBtn.textContent).toContain("Copied");
    });
  });
});
