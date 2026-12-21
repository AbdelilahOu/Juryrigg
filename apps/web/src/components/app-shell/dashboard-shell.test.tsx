import { cleanup, fireEvent, render, screen, waitFor } from "@solidjs/testing-library";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

const { navigateMock, signOutMock, sessionState } = vi.hoisted(() => ({
  navigateMock: vi.fn(),
  signOutMock: vi.fn(),
  sessionState: {
    current: {
      isPending: false,
      data: {
        user: {
          id: "test-user-1",
          name: "Ada Operator",
          email: "ada@example.test",
        },
        session: { id: "test-session-1" },
      },
      error: null,
    } as {
      isPending: boolean;
      data: { user: { id: string; name: string; email: string }; session: { id: string } } | null;
      error: null;
    },
  },
}));

vi.mock("@solidjs/router", () => ({
  useNavigate: () => navigateMock,
}));

vi.mock("~/lib/auth-client", () => ({
  useSession: () => () => sessionState.current,
  authClient: {
    signOut: signOutMock,
  },
}));

import { DASHBOARD_NAV_ITEMS, DashboardShell } from "./dashboard-shell";

describe("DashboardShell & integrated UserMenu", () => {
  afterEach(() => {
    cleanup();
    navigateMock.mockReset();
    signOutMock.mockReset();
    sessionState.current = {
      isPending: false,
      data: {
        user: {
          id: "test-user-1",
          name: "Ada Operator",
          email: "ada@example.test",
        },
        session: { id: "test-session-1" },
      },
      error: null,
    };
  });

  it("exposes clear nav items for Incidents, Projects, and Settings", () => {
    expect(DASHBOARD_NAV_ITEMS).toEqual([
      { label: "Incidents", href: "/dashboard", exact: true },
      { label: "Projects", href: "/dashboard/services" },
      { label: "Settings", href: "/dashboard/settings" },
    ]);
  });

  it("marks the active nav item for /dashboard and nested incident routes", () => {
    const { getByRole, unmount } = render(() => (
      <DashboardShell currentPath="/dashboard" title="Incidents">
        <div>Feed body</div>
      </DashboardShell>
    ));

    expect(getByRole("link", { name: "Incidents" }).getAttribute("aria-current")).toBe("page");
    expect(getByRole("link", { name: "Projects" }).getAttribute("aria-current")).toBeNull();
    expect(getByRole("link", { name: "Settings" }).getAttribute("aria-current")).toBeNull();
    unmount();

    const { getByRole: getByRoleDetail } = render(() => (
      <DashboardShell currentPath="/dashboard/incidents/inc-42" title="Incident Detail">
        <div>Detail body</div>
      </DashboardShell>
    ));
    expect(getByRoleDetail("link", { name: "Incidents" }).getAttribute("aria-current")).toBe(
      "page",
    );
  });

  it("marks Projects and Settings active on their respective routes", () => {
    const { getByRole, unmount } = render(() => (
      <DashboardShell currentPath="/dashboard/services" title="Projects" />
    ));
    expect(getByRole("link", { name: "Projects" }).getAttribute("aria-current")).toBe("page");
    expect(getByRole("link", { name: "Incidents" }).getAttribute("aria-current")).toBeNull();
    unmount();

    const { getByRole: getByRoleSettings } = render(() => (
      <DashboardShell currentPath="/dashboard/settings" title="Settings & Policies" />
    ));
    expect(getByRoleSettings("link", { name: "Settings" }).getAttribute("aria-current")).toBe(
      "page",
    );
  });

  it("renders UserMenu inside DashboardShell with account email and Sign Out action", async () => {
    signOutMock.mockImplementation(
      async (options?: { fetchOptions?: { onSuccess?: () => void } }) => {
        options?.fetchOptions?.onSuccess?.();
      },
    );

    render(() => <DashboardShell currentPath="/dashboard" title="Incidents" />);

    const trigger = screen.getByRole("button", { name: /Ada Operator/i });
    await fireEvent.click(trigger);

    expect(await screen.findByText("ada@example.test")).toBeTruthy();
    const signOutItem = await screen.findByRole("menuitem", { name: "Sign Out" });
    await fireEvent.click(signOutItem);

    await waitFor(() => {
      expect(signOutMock).toHaveBeenCalledTimes(1);
      expect(navigateMock).toHaveBeenCalledWith("/", { replace: true });
    });
  });

  it("renders Sign In link when session is unauthenticated", () => {
    sessionState.current = {
      isPending: false,
      data: null,
      error: null,
    };

    const { getByRole } = render(() => (
      <DashboardShell currentPath="/dashboard" title="Incidents" />
    ));

    const signInLink = getByRole("link", { name: "Sign In" });
    expect(signInLink.getAttribute("href")).toBe("/login");
  });
});
