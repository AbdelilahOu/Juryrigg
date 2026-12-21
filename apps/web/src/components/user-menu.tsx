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
          class="h-8 w-28 animate-pulse rounded-none border border-[#27272a] bg-[#111113]"
        />
      </Show>

      <Show when={!session().isPending && !session().data}>
        <Button
          href="/login"
          variant="secondary"
          size="sm"
          class="rounded-none border-[#27272a] bg-[#111113] text-[#fafafa] shadow-none hover:border-[#3f3f46] hover:bg-[#18181b] focus-visible:outline-zinc-100"
        >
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
              <MenuTrigger class="inline-flex cursor-pointer items-center gap-2 rounded-none border border-[#27272a] bg-[#111113] px-2.5 py-1.5 text-xs font-medium text-[#f4f4f5] transition-colors hover:border-[#3f3f46] hover:bg-[#18181b] hover:text-[#fafafa] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-zinc-100 data-open:border-zinc-50 data-open:bg-[#18181b]">
                <span
                  aria-hidden="true"
                  class="flex h-5 w-5 shrink-0 items-center justify-center rounded-none border border-[#3f3f46] bg-[#18181b] text-[11px] font-bold text-[#fafafa]"
                >
                  {getUserInitial(user().name, user().email)}
                </span>
                <span class="max-w-36 truncate">{user().name || user().email}</span>
                <svg
                  aria-hidden="true"
                  viewBox="0 0 16 16"
                  fill="none"
                  class="h-3.5 w-3.5 shrink-0 text-[#71717a]"
                >
                  <path
                    d="m4.5 6.5 3.5 3.5 3.5-3.5"
                    stroke="currentColor"
                    stroke-width="1.5"
                    stroke-linecap="square"
                    stroke-linejoin="miter"
                  />
                </svg>
              </MenuTrigger>

              <MenuContent
                side="bottom"
                align="end"
                sideOffset={8}
                class="z-50 min-w-56 rounded-none border border-[#27272a] bg-[#111113] p-1.5 text-[#f4f4f5] shadow-none focus:outline-none"
              >
                <div class="px-2.5 py-2">
                  <p class="text-[11px] uppercase tracking-[0.08em] text-[#71717a]">
                    JURYRIGG // OPERATOR
                  </p>
                  <p class="mt-1 truncate text-xs font-bold text-[#fafafa]">
                    {user().name || "Signed in"}
                  </p>
                  <p class="mt-0.5 truncate text-[11px] text-[#a1a1aa]">{user().email}</p>
                </div>

                <MenuSeparator class="my-1 h-px bg-[#27272a]" />

                <MenuItem
                  value="sign-out"
                  class="flex w-full cursor-pointer items-center justify-between rounded-none px-2.5 py-2 text-xs font-medium text-rose-400 transition-colors focus:outline-none data-highlighted:bg-[#18181b] data-highlighted:text-rose-300 data-pending:opacity-60"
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
