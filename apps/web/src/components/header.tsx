import type { JSX } from "@solidjs/web";

import { Button } from "~/components/ui";
import UserMenu from "./user-menu";

export default function Header(): JSX.Element {
  return (
    <header class="sticky top-0 z-30 border-b border-[#27272a] bg-[#09090b]">
      <div class="mx-auto flex h-14 max-w-6xl items-center justify-between gap-4 px-4 sm:px-6">
        <div class="flex items-center gap-3">
          <a
            href="/"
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
          <span class="hidden rounded-none border border-[#27272a] bg-[#111113] px-2 py-0.5 text-[11px] uppercase tracking-[0.08em] text-[#71717a] sm:inline-block">
            JURYRIGG // EDGE AUTO-FIX
          </span>
        </div>

        <nav aria-label="Primary navigation" class="flex items-center gap-1.5 sm:gap-2">
          <Button
            href="/"
            variant="ghost"
            size="sm"
            class="rounded-none text-[#a1a1aa] hover:bg-[#18181b] hover:text-[#fafafa] focus-visible:outline-zinc-100"
          >
            Overview
          </Button>
          <Button
            href="/docs"
            variant="ghost"
            size="sm"
            class="rounded-none text-[#a1a1aa] hover:bg-[#18181b] hover:text-[#fafafa] focus-visible:outline-zinc-100"
          >
            Docs
          </Button>
          <Button
            href="/dashboard"
            variant="ghost"
            size="sm"
            class="rounded-none text-[#a1a1aa] hover:bg-[#18181b] hover:text-[#fafafa] focus-visible:outline-zinc-100"
          >
            Console
          </Button>
          <div aria-hidden="true" class="mx-1 hidden h-4 w-px bg-[#27272a] sm:block" />
          <UserMenu />
        </nav>
      </div>
    </header>
  );
}
