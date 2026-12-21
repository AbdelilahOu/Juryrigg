import { useNavigate } from "@solidjs/router";
import type { JSX } from "@solidjs/web";
import { Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger } from "@ui-sdk/solid/menu";
import { Show } from "solid-js";

import { Button } from "~/components/ui";
import { authClient, useSession } from "~/lib/auth-client";

function getUserInitial(name?: string | null, email?: string | null): string {
  const source = (name?.trim() || email?.trim() || "U").toUpperCase();
  return source.slice(0, 1);
}

export default function UserMenu(): JSX.Element {
  const navigate = useNavigate();
  const session = useSession();

  const handleSignOut = async () => {
    await authClient.signOut({
      fetchOptions: {
        onSuccess: () => {
          navigate("/", { replace: true });
        },
      },
    });
  };

  return (
    <div class="relative inline-flex items-center">
      <Show when={session().isPending}>
        <div
          aria-hidden="true"
          class="h-8 w-28 animate-pulse rounded-lg border border-neutral-800 bg-neutral-900/80"
        />
      </Show>

      <Show when={!session().isPending && !session().data}>
        <Button href="/login" variant="secondary" size="sm">
          Sign In
        </Button>
      </Show>

      <Show when={!session().isPending && session().data}>
        {(data) => {
          const user = () => data().user;

          return (
            <Menu
              onAction={(value) => {
                if (value === "sign-out") {
                  return handleSignOut();
                }
              }}
            >
              <MenuTrigger class="inline-flex items-center gap-2 rounded-lg border border-neutral-800 bg-neutral-900/80 px-2.5 py-1.5 text-xs font-medium text-neutral-200 transition-colors hover:border-neutral-700 hover:bg-neutral-900 hover:text-neutral-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-400 data-open:border-indigo-500/40 data-open:bg-neutral-900">
                <span
                  aria-hidden="true"
                  class="flex h-5 w-5 shrink-0 items-center justify-center rounded-md bg-indigo-500/20 font-mono text-[11px] font-semibold text-indigo-300 ring-1 ring-inset ring-indigo-500/35"
                >
                  {getUserInitial(user().name, user().email)}
                </span>
                <span class="max-w-36 truncate">{user().name || user().email}</span>
                <svg
                  aria-hidden="true"
                  viewBox="0 0 16 16"
                  fill="none"
                  class="h-3.5 w-3.5 shrink-0 text-neutral-500"
                >
                  <path
                    d="m4.5 6.5 3.5 3.5 3.5-3.5"
                    stroke="currentColor"
                    stroke-width="1.5"
                    stroke-linecap="round"
                    stroke-linejoin="round"
                  />
                </svg>
              </MenuTrigger>

              <MenuContent
                side="bottom"
                align="end"
                sideOffset={8}
                class="z-50 min-w-56 rounded-xl border border-neutral-800 bg-neutral-950/95 p-1.5 text-neutral-100 shadow-2xl shadow-black/70 backdrop-blur-md focus:outline-none"
              >
                <div class="px-2.5 py-2">
                  <p class="truncate text-xs font-medium text-neutral-100">
                    {user().name || "Signed in"}
                  </p>
                  <p class="mt-0.5 truncate font-mono text-[11px] text-neutral-400">
                    {user().email}
                  </p>
                </div>

                <MenuSeparator class="my-1 h-px bg-neutral-800" />

                <MenuItem
                  value="sign-out"
                  class="flex w-full cursor-pointer items-center justify-between rounded-lg px-2.5 py-2 text-xs font-medium text-rose-300 transition-colors focus:outline-none data-highlighted:bg-rose-500/15 data-highlighted:text-rose-200 data-pending:opacity-60"
                >
                  <span>Sign Out</span>
                </MenuItem>
              </MenuContent>
            </Menu>
          );
        }}
      </Show>
    </div>
  );
}
