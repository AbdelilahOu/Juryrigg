import type { JSX } from "@solidjs/web";
import { For, Show } from "solid-js";

import { Button } from "~/components/ui";
import UserMenu from "~/components/user-menu";

export interface DashboardNavItem {
  label: string;
  href: string;
  exact?: boolean;
}

export const DASHBOARD_NAV_ITEMS: readonly DashboardNavItem[] = [
  { label: "Incidents", href: "/dashboard", exact: true },
  { label: "Projects", href: "/dashboard/services" },
  { label: "Settings", href: "/dashboard/settings" },
];

export interface DashboardShellProps {
  currentPath?: string;
  title?: string;
  subtitle?: string;
  headerActions?: JSX.Element;
  children?: JSX.Element;
}

function isNavItemActive(item: DashboardNavItem, currentPath: string): boolean {
  const normalized = currentPath.replace(/\/+$/, "") || "/";
  if (item.exact) {
    return normalized === item.href || normalized.startsWith("/dashboard/incidents");
  }
  return normalized === item.href || normalized.startsWith(`${item.href}/`);
}

export function DashboardShell(props: DashboardShellProps): JSX.Element {
  const activePath = () => props.currentPath ?? "/dashboard";

  return (
    <div class="min-h-svh bg-neutral-950 text-neutral-100">
      <header class="sticky top-0 z-30 border-b border-neutral-800/80 bg-neutral-950/90 backdrop-blur-md">
        <div class="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <div class="flex items-center gap-3">
            <a
              href="/dashboard"
              class="inline-flex items-center gap-2.5 text-sm font-semibold tracking-tight text-neutral-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-400"
            >
              <span
                aria-hidden="true"
                class="flex h-7 w-7 items-center justify-center rounded-lg bg-indigo-500/20 font-mono text-xs font-bold text-indigo-300 ring-1 ring-inset ring-indigo-500/40"
              >
                JR
              </span>
              <span>Juryrigg</span>
            </a>
            <span class="hidden rounded-full border border-neutral-800 bg-neutral-900/90 px-2 py-0.5 font-mono text-[10px] font-medium uppercase tracking-wider text-neutral-400 md:inline-block">
              Console
            </span>
          </div>

          <div class="flex flex-1 items-center justify-end gap-2 sm:flex-initial sm:gap-3">
            <nav aria-label="Dashboard navigation" class="flex items-center gap-1 overflow-x-auto">
              <For each={DASHBOARD_NAV_ITEMS}>
                {(item) => {
                  const active = () => isNavItemActive(item, activePath());
                  return (
                    <Button
                      href={item.href}
                      variant="ghost"
                      size="sm"
                      aria-current={active() ? "page" : undefined}
                      class={`whitespace-nowrap text-xs sm:text-sm ${
                        active()
                          ? "bg-indigo-500/15 text-indigo-200 ring-1 ring-inset ring-indigo-500/35 hover:bg-indigo-500/20 hover:text-indigo-100"
                          : "text-neutral-400 hover:bg-neutral-900 hover:text-neutral-100"
                      }`}
                    >
                      {item.label}
                    </Button>
                  );
                }}
              </For>
            </nav>

            <div aria-hidden="true" class="hidden h-4 w-px bg-neutral-800 sm:block" />

            <UserMenu />
          </div>
        </div>
      </header>

      <main class="mx-auto max-w-6xl px-4 py-6 sm:px-6 sm:py-8">
        <Show when={props.title || props.subtitle || props.headerActions}>
          <div class="mb-6 flex flex-col gap-3 border-b border-neutral-800/70 pb-5 sm:flex-row sm:items-end sm:justify-between">
            <div class="space-y-1">
              <Show when={props.title}>
                {(title) => (
                  <h1 class="text-2xl font-semibold tracking-tight text-neutral-100">{title()}</h1>
                )}
              </Show>
              <Show when={props.subtitle}>
                {(subtitle) => <p class="text-sm text-neutral-400">{subtitle()}</p>}
              </Show>
            </div>
            <Show when={props.headerActions}>
              {(actions) => <div class="flex items-center gap-2">{actions()}</div>}
            </Show>
          </div>
        </Show>

        {props.children}
      </main>
    </div>
  );
}
