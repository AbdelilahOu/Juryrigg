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
    <div class="min-h-svh bg-[#09090b] text-[#f4f4f5]">
      <header class="sticky top-0 z-30 border-b border-[#27272a] bg-[#09090b]">
        <div class="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <div class="flex items-center gap-3">
            <a
              href="/dashboard"
              class="inline-flex items-center gap-2.5 text-sm font-bold tracking-tight text-[#fafafa] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-zinc-100"
            >
              <span
                aria-hidden="true"
                class="flex h-7 w-7 items-center justify-center rounded-none bg-zinc-50 text-xs font-bold text-zinc-950"
              >
                JR
              </span>
              <span>Juryrigg</span>
            </a>
            <span class="hidden rounded-none border border-[#27272a] bg-[#111113] px-2 py-0.5 text-[11px] uppercase tracking-[0.08em] text-[#71717a] md:inline-block">
              JURYRIGG // CONSOLE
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
                      class={`whitespace-nowrap rounded-none text-xs focus-visible:outline-zinc-100 sm:text-sm ${
                        active()
                          ? "border-zinc-50 bg-zinc-50 font-bold text-zinc-950 hover:bg-zinc-200 hover:text-zinc-950"
                          : "border-transparent text-[#a1a1aa] hover:border-[#27272a] hover:bg-[#111113] hover:text-[#fafafa]"
                      }`}
                    >
                      {item.label}
                    </Button>
                  );
                }}
              </For>
            </nav>

            <div aria-hidden="true" class="hidden h-4 w-px bg-[#27272a] sm:block" />

            <UserMenu />
          </div>
        </div>
      </header>

      <main class="mx-auto max-w-6xl px-4 py-6 sm:px-6 sm:py-8">
        <Show when={props.title || props.subtitle || props.headerActions}>
          <div class="mb-6 flex flex-col gap-3 border-b border-[#27272a] pb-5 sm:flex-row sm:items-end sm:justify-between">
            <div class="space-y-1.5">
              <p class="text-[11px] uppercase tracking-[0.08em] text-[#71717a]">
                JURYRIGG // CONSOLE
              </p>
              <Show when={props.title}>
                {(title) => (
                  <h1 class="text-2xl font-bold tracking-tight text-[#fafafa]">{title()}</h1>
                )}
              </Show>
              <Show when={props.subtitle}>
                {(subtitle) => <p class="text-xs text-[#a1a1aa] sm:text-sm">{subtitle()}</p>}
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
