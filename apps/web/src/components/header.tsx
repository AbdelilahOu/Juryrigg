import type { JSX } from "@solidjs/web";

import { Button } from "~/components/ui";
import UserMenu from "./user-menu";

export default function Header(): JSX.Element {
  return (
    <header class="sticky top-0 z-30 border-b border-neutral-800/80 bg-neutral-950/85 backdrop-blur-md">
      <div class="mx-auto flex h-14 max-w-6xl items-center justify-between gap-4 px-4 sm:px-6">
        <div class="flex items-center gap-3">
          <a
            href="/"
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
          <span class="hidden rounded-full border border-neutral-800 bg-neutral-900/90 px-2 py-0.5 font-mono text-[10px] font-medium uppercase tracking-wider text-neutral-400 sm:inline-block">
            Edge Auto-Fix
          </span>
        </div>

        <nav aria-label="Primary navigation" class="flex items-center gap-1.5 sm:gap-2">
          <Button href="/" variant="ghost" size="sm">
            Overview
          </Button>
          <Button href="/dashboard" variant="ghost" size="sm">
            Console
          </Button>
          <div aria-hidden="true" class="mx-1 hidden h-4 w-px bg-neutral-800 sm:block" />
          <UserMenu />
        </nav>
      </div>
    </header>
  );
}
