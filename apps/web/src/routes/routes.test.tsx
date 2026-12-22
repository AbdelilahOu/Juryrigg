import { QueryClient, QueryClientProvider } from "@tanstack/solid-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@solidjs/testing-library";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

const { navigateMock, healthCheckFn, signInMock, signUpMock } = vi.hoisted(() => ({
  navigateMock: vi.fn(),
  healthCheckFn: vi.fn(async () => "OK"),
  signInMock: vi.fn(),
  signUpMock: vi.fn(),
}));

vi.mock("@solidjs/router", () => ({
  useNavigate: () => navigateMock,
}));

vi.mock("~/router", () => ({
  Router: () => null,
}));

vi.mock("~/lib/auth-client", () => ({
  useSession: () => () => ({
    isPending: false,
    data: null,
    error: null,
  }),
  authClient: {
    signIn: { email: signInMock },
    signUp: { email: signUpMock },
    useSession: {
      get: () => ({
        data: { user: { id: "test-user-1", email: "operator@example.test" } },
        error: null,
        refetch: vi.fn(async () => {}),
      }),
    },
  },
}));

vi.mock("~/utils/orpc", () => ({
  orpc: {
    healthCheck: {
      queryOptions: () => ({
        queryKey: ["healthCheck"],
        queryFn: healthCheckFn,
      }),
    },
  },
}));

import { isDashboardPathname } from "~/App";
import Header from "~/components/header";
import NotFound from "./[...404]";
import DashboardLayout from "./dashboard";
import DocsRoute from "./docs";
import Home from "./index";
import Login from "./login";

describe("App routing, landing, docs, login, and 404 pages", () => {
  afterEach(() => {
    cleanup();
    navigateMock.mockReset();
    healthCheckFn.mockClear();
    signInMock.mockReset();
    signUpMock.mockReset();
  });

  it("identifies /dashboard* paths to suppress the duplicate global Header", () => {
    expect(isDashboardPathname("/dashboard")).toBe(true);
    expect(isDashboardPathname("/dashboard/")).toBe(true);
    expect(isDashboardPathname("/dashboard/services")).toBe(true);
    expect(isDashboardPathname("/dashboard/settings")).toBe(true);
    expect(isDashboardPathname("/dashboard/incidents/inc-1")).toBe(true);

    expect(isDashboardPathname("/")).toBe(false);
    expect(isDashboardPathname("/docs")).toBe(false);
    expect(isDashboardPathname("/login")).toBe(false);
    expect(isDashboardPathname("/dashboard-preview")).toBe(false);
  });

  it("renders DashboardLayout as a transparent wrapper for nested /dashboard/* routes", () => {
    const { getByText } = render(() => (
      <DashboardLayout
        params={{}}
        location={{ pathname: "/dashboard", search: "", hash: "", query: {}, state: null, key: "" }}
        data={undefined}
      >
        <div>Nested Dashboard Page</div>
      </DashboardLayout>
    ));

    expect(getByText("Nested Dashboard Page")).toBeTruthy();
  });

  it("renders the Juryrigg landing page with 4-stage pipeline, live API badge, and CTAs", async () => {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });

    render(() => (
      <QueryClientProvider client={queryClient}>
        <Home />
      </QueryClientProvider>
    ));

    expect(screen.queryByText(/BETTER-T-STACK/i)).toBeNull();
    expect(screen.getByText("Monitor")).toBeTruthy();
    expect(screen.getByText("Clef 2 Triage")).toBeTruthy();
    expect(screen.getByText("Workers AI Diagnose")).toBeTruthy();
    expect(screen.getByText("Email Approval & PR")).toBeTruthy();

    expect(screen.getByRole("link", { name: "Launch Console" }).getAttribute("href")).toBe(
      "/dashboard",
    );
    expect(screen.getByRole("link", { name: "Read Docs & Self-Host" }).getAttribute("href")).toBe(
      "/docs",
    );
    expect(screen.getByRole("link", { name: "Sign In" }).getAttribute("href")).toBe("/login");

    await waitFor(() => {
      expect(screen.getByText("API · Operational")).toBeTruthy();
    });
  });

  it("renders the landing page gracefully with API · Disconnected when healthCheck fails", async () => {
    healthCheckFn.mockRejectedValueOnce(new Error("Service Unavailable"));
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });

    render(() => (
      <QueryClientProvider client={queryClient}>
        <Home />
      </QueryClientProvider>
    ));

    expect(screen.getByText("Monitor")).toBeTruthy();
    await waitFor(() => {
      expect(screen.getByText("API · Disconnected")).toBeTruthy();
    });
  });

  it("renders the /docs route and exposes Docs in the global Header", () => {
    render(() => (
      <>
        <Header />
        <DocsRoute />
      </>
    ));

    expect(screen.getByRole("link", { name: "Docs" }).getAttribute("href")).toBe("/docs");
    expect(
      screen.getByRole("heading", { name: /How Juryrigg works & how to self-host it/i }),
    ).toBeTruthy();
    expect(screen.getByText("1. Cloudflare Account")).toBeTruthy();
    expect(screen.getByText("2. GitHub Token (GITHUB_TOKEN)")).toBeTruthy();
  });

  it("renders /login with Sign In default tab, switches to Create Account, and validates input", async () => {
    render(() => <Login />);

    const signInTab = screen.getByRole("tab", { name: "Sign In" });
    const signUpTab = screen.getByRole("tab", { name: "Create Account" });
    expect(signInTab.getAttribute("aria-selected")).toBe("true");

    await fireEvent.click(signUpTab);
    await waitFor(() => {
      expect(signUpTab.getAttribute("aria-selected")).toBe("true");
      expect(screen.getByLabelText("Name")).toBeTruthy();
    });

    await fireEvent.click(signInTab);
    await waitFor(() => {
      expect(signInTab.getAttribute("aria-selected")).toBe("true");
    });

    const emailInput = screen.getByLabelText("Email") as HTMLInputElement;
    const passwordInput = screen.getByLabelText("Password") as HTMLInputElement;
    emailInput.value = "operator@example.test";
    passwordInput.value = "short";

    const form = emailInput.closest("form")!;
    await fireEvent.submit(form);

    await waitFor(() => {
      expect(screen.getByRole("alert").textContent).toContain("at least 8 characters");
    });
    expect(signInMock).not.toHaveBeenCalled();
  });

  it("renders the dark 404 page with navigation links back to Console and Home", () => {
    render(() => <NotFound />);

    expect(screen.getByText("404 · Route Not Found")).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Page not found" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Back to Console" }).getAttribute("href")).toBe(
      "/dashboard",
    );
    expect(screen.getByRole("link", { name: "Return Home" }).getAttribute("href")).toBe("/");
  });
});
