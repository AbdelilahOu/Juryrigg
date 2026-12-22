import { cleanup, fireEvent, render, screen, waitFor } from "@solidjs/testing-library";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { LandingPage } from "./landing-page";

describe("LandingPage", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("renders marketing hero, interactive pipeline simulator, SVG architecture visuals, and self-hosting CTA", async () => {
    const { getByRole, getByText } = render(() => (
      <LandingPage isSignedIn={false} isHealthPending={false} isConnected={true} />
    ));

    expect(getByText("API · Operational")).toBeTruthy();
    expect(getByRole("link", { name: "Launch Console" }).getAttribute("href")).toBe("/dashboard");
    expect(getByRole("link", { name: "Read Docs & Self-Host" }).getAttribute("href")).toBe("/docs");
    expect(getByRole("link", { name: "Sign In" }).getAttribute("href")).toBe("/login");

    // Verifies custom code-generated SVG visuals render (zero PNGs)
    expect(
      getByRole("img", {
        name: /Juryrigg Cloudflare edge architecture diagram/i,
      }),
    ).toBeTruthy();
    expect(document.querySelectorAll("img[src$='.png']").length).toBe(0);

    // Interactive pipeline simulator switches stages on click
    const ingestTab = getByRole("tab", { name: /01.*Ingest/i });
    await fireEvent.click(ingestTab);
    await waitFor(() => {
      expect(ingestTab.getAttribute("aria-selected")).toBe("true");
      expect(screen.getByText(/check_run\.completed/i)).toBeTruthy();
    });

    const approveTab = getByRole("tab", { name: /04.*Approve/i });
    await fireEvent.click(approveTab);
    await waitFor(() => {
      expect(approveTab.getAttribute("aria-selected")).toBe("true");
      expect(screen.getAllByText(/PR #142 opened/i).length).toBeGreaterThanOrEqual(1);
    });

    // Self-hosting section links directly to #self-hosting
    expect(getByRole("link", { name: /Self-Hosting Guide/i }).getAttribute("href")).toBe(
      "/docs#self-hosting",
    );
  });

  it("copies the Alchemy quickstart deploy command", async () => {
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText },
      configurable: true,
    });

    const { getByRole } = render(() => (
      <LandingPage isSignedIn={true} isHealthPending={false} isConnected={true} />
    ));

    expect(getByRole("link", { name: "Open Console" }).getAttribute("href")).toBe("/dashboard");
    expect(getByRole("link", { name: "Manage Projects" }).getAttribute("href")).toBe(
      "/dashboard/services",
    );

    const copyButton = getByRole("button", { name: "Copy" });
    await fireEvent.click(copyButton);

    await waitFor(() => {
      expect(writeText).toHaveBeenCalledWith(expect.stringContaining("packages/infra deploy"));
      expect(copyButton.textContent).toContain("Copied");
    });
  });
});
